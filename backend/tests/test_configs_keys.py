"""Routers de configs/keys/keys-pairs — CRUD e convenções do contrato."""

from __future__ import annotations

from typing import Any

import pytest
from cenario import Cenario
from fastapi.testclient import TestClient
from passos import em_cada_passo

from altool.api.app import create_app
from altool.engine.data_store import DuckDBStore
from altool.metadata.store import MetadataStore
from altool.services.configs import ConfigNotFound
from altool.services.keys import KeyInUse


def _client():  # type: ignore[no-untyped-def]
    store = MetadataStore(":memory:")
    store.bootstrap()
    return TestClient(create_app(store=store, data=DuckDBStore(None)))


def _mk_pair(client):  # type: ignore[no-untyped-def]
    ck = client.post("/api/keys", json={"nome": "ck", "base_tipo": "CONTABIL",
                                        "base_subtipo": "x", "columns": ["nota"]}).json()
    fk = client.post("/api/keys", json={"nome": "fk", "base_tipo": "FISCAL",
                                        "base_subtipo": "x", "columns": ["nf"]}).json()
    pair = client.post("/api/keys-pairs", json={"nome": "p", "contabil_key_id": ck["id"],
                                                "fiscal_key_id": fk["id"]}).json()
    return ck, fk, pair


# ------------------------------------------------------------------ keys
def test_keys_crud_envelope_e_delete_bloqueante() -> None:
    client = _client()
    r = client.post("/api/keys", json={"nome": "k", "base_tipo": "CONTABIL",
                                       "base_subtipo": "x", "columns": ["a", "b"]})
    assert r.status_code == 201
    kid = r.json()["id"]
    assert r.json()["columns"] == ["a", "b"]

    # list = envelope {data, meta}
    lst = client.get("/api/keys").json()
    assert lst["meta"]["total"] == 1 and len(lst["data"]) == 1

    # update
    up = client.put(f"/api/keys/{kid}", json={"columns": ["a"]}).json()
    assert up["columns"] == ["a"]

    # delete → 204
    assert client.delete(f"/api/keys/{kid}").status_code == 204
    assert client.get(f"/api/keys/{kid}").status_code == 404


def test_key_em_uso_nao_deleta() -> None:
    client = _client()
    ck, _fk, _pair = _mk_pair(client)
    # ck está em uso pelo par → 409
    assert client.delete(f"/api/keys/{ck['id']}").status_code == 409


# ------------------------------------------------------------------ keys-pairs
def test_keys_pairs_crud_expandido() -> None:
    client = _client()
    _ck, _fk, pair = _mk_pair(client)
    assert pair["contabil_key"]["columns"] == ["nota"]
    assert pair["fiscal_key"]["columns"] == ["nf"]

    lst = client.get("/api/keys-pairs").json()
    assert lst["meta"]["total"] == 1
    assert client.delete(f"/api/keys-pairs/{pair['id']}").status_code == 204


# ------------------------------------------------------------------ configs conciliação
def test_config_conciliacao_resolve_keys() -> None:
    client = _client()
    _ck, _fk, pair = _mk_pair(client)
    body = {
        "nome": "cfg", "base_contabil_id": 1, "base_fiscal_id": 2,
        "keys": [{"key_identifier": "CHAVE_1", "keys_pair_id": pair["id"]}],
        "coluna_conciliacao_contabil": "valor", "coluna_conciliacao_fiscal": "valor",
        "inverter_sinal_fiscal": True, "limite_diferenca_imaterial": 0.5,
    }
    r = client.post("/api/configs/conciliacao", json=body)
    assert r.status_code == 201
    cfg = r.json()
    # chaves denormalizadas resolvidas a partir do par
    assert cfg["chaves_contabil"] == {"CHAVE_1": ["nota"]}
    assert cfg["chaves_fiscal"] == {"CHAVE_1": ["nf"]}
    assert cfg["inverter_sinal_fiscal"] is True
    # keys expandidas
    assert cfg["keys"][0]["keys_pair"]["id"] == pair["id"]

    # GET lista = ARRAY puro (sem envelope)
    lst = client.get("/api/configs/conciliacao").json()
    assert isinstance(lst, list) and len(lst) == 1

    # DELETE = 204 sem corpo
    resp = client.delete(f"/api/configs/conciliacao/{cfg['id']}")
    assert resp.status_code == 204 and resp.content == b""
    assert client.get(f"/api/configs/conciliacao/{cfg['id']}").status_code == 404


def test_config_conciliacao_key_sem_par_400() -> None:
    client = _client()
    body = {"nome": "x", "keys": [{"key_identifier": "CHAVE_1"}],
            "coluna_conciliacao_contabil": "v", "coluna_conciliacao_fiscal": "v"}
    assert client.post("/api/configs/conciliacao", json=body).status_code == 400


# ------------------------------------------------------------------ estorno / cancelamento / mapeamento
def test_estorno_array_e_204() -> None:
    client = _client()
    r = client.post("/api/configs/estorno", json={"nome": "e", "coluna_a": "a",
                                                  "coluna_b": "b", "coluna_soma": "s"})
    assert r.status_code == 201
    eid = r.json()["id"]
    assert isinstance(client.get("/api/configs/estorno").json(), list)
    assert client.delete(f"/api/configs/estorno/{eid}").status_code == 204


def test_cancelamento_crud() -> None:
    client = _client()
    r = client.post("/api/configs/cancelamento", json={"nome": "c", "coluna_indicador": "ind",
                                                       "valor_cancelado": "S", "valor_nao_cancelado": "N"})
    assert r.status_code == 201
    cid = r.json()["id"]
    assert client.get(f"/api/configs/cancelamento/{cid}").json()["valor_cancelado"] == "S"
    assert client.delete(f"/api/configs/cancelamento/{cid}").status_code == 204


def test_mapeamento_parse() -> None:
    client = _client()
    maps = [{"coluna_contabil": "a", "coluna_fiscal": "x"}]
    r = client.post("/api/configs/mapeamento", json={"nome": "m", "base_contabil_id": 1,
                                                     "base_fiscal_id": 2, "mapeamentos": maps})
    assert r.status_code == 201
    assert r.json()["mapeamentos"] == maps
    assert client.get("/api/configs/mapeamento/99999").status_code == 404


# ------------------------------------------------------------------ onde é usado
def _atribuicao(client, pair_id: int, status: str = "CREATED", nome: str | None = "atr") -> int:  # type: ignore[no-untyped-def]
    store = client.app.state.store
    with store.tx() as con:
        ids = [con.execute("INSERT INTO bases (tipo, nome) VALUES (?, ?)", (t, t)).lastrowid
               for t in ("CONTABIL", "FISCAL")]
    r = client.post("/api/atribuicoes/runs", json={
        "nome": nome, "baseOrigemId": ids[0], "baseDestinoId": ids[1],
        "keysPairs": [{"keysPairId": pair_id}]})
    assert r.status_code == 201, r.text
    with store.tx() as con:
        con.execute("UPDATE atribuicao_runs SET status=? WHERE id=?", (status, r.json()["id"]))
    return int(r.json()["id"])


def _regra(client, chaves: list[dict[str, Any]], nome: str = "cfg") -> int:  # type: ignore[no-untyped-def]
    r = client.post("/api/configs/conciliacao", json={
        "nome": nome, "keys": chaves,
        "coluna_conciliacao_contabil": "v", "coluna_conciliacao_fiscal": "v"})
    assert r.status_code == 201, r.text
    return int(r.json()["id"])


def _pares(client) -> dict[int, dict[str, Any]]:  # type: ignore[no-untyped-def]
    return {p["id"]: p for p in client.get("/api/keys-pairs").json()["data"]}


def _existe(client, chave: dict[str, Any]) -> bool:  # type: ignore[no-untyped-def]
    return client.get(f"/api/keys/{chave['id']}").status_code == 200


def test_par_diz_quem_o_usa() -> None:
    client = _client()
    _ck, _fk, pair = _mk_pair(client)
    assert _pares(client)[pair["id"]]["usos"] == []

    chaves = [{"keys_pair_id": pair["id"]}, {"keys_pair_id": pair["id"]}]
    cfg = _regra(client, chaves, "Regra do mês")
    run = _atribuicao(client, pair["id"], nome="Levar conta")
    _atribuicao(client, pair["id"], "DONE")

    assert _pares(client)[pair["id"]]["usos"] == [
        {"tipo": "conciliacao", "id": cfg, "nome": "Regra do mês"},
        {"tipo": "atribuicao", "id": run, "nome": "Levar conta"},
    ]


# FAILED conta: o app deixa iniciar de novo.
@pytest.mark.parametrize("status", ["CREATED", "PENDING", "RUNNING", "FAILED"])
def test_par_de_atribuicao_nao_concluida_nao_exclui(status: str) -> None:
    client = _client()
    ck, fk, pair = _mk_pair(client)
    run = _atribuicao(client, pair["id"], status, nome="Levar conta")

    r = client.delete(f"/api/keys-pairs/{pair['id']}")
    assert r.status_code == 409
    assert r.json() == {
        "error": 'Não dá para excluir: em uso por atribuição "Levar conta".',
        "usos": [{"tipo": "atribuicao", "id": run, "nome": "Levar conta"}],
    }
    assert pair["id"] in _pares(client) and _existe(client, ck) and _existe(client, fk)


def test_atribuicao_sem_nome_tem_o_nome_da_lista() -> None:
    client = _client()
    _ck, _fk, pair = _mk_pair(client)
    run = _atribuicao(client, pair["id"], nome=None)
    assert _pares(client)[pair["id"]]["usos"][0]["nome"] == f"Atribuição #{run}"


def test_excluir_par_de_atribuicao_concluida_apaga_as_chaves() -> None:
    client = _client()
    ck, fk, pair = _mk_pair(client)
    _atribuicao(client, pair["id"], "DONE")

    assert client.delete(f"/api/keys-pairs/{pair['id']}").status_code == 204
    assert _pares(client) == {}
    assert not _existe(client, ck) and not _existe(client, fk)


def _outro_par(client, contabil: int) -> tuple[dict[str, Any], dict[str, Any]]:  # type: ignore[no-untyped-def]
    fk = client.post("/api/keys", json={"nome": "fk2", "base_tipo": "FISCAL",
                                        "base_subtipo": "x", "columns": ["nf2"]}).json()
    par = client.post("/api/keys-pairs", json={"nome": "p2", "contabil_key_id": contabil,
                                               "fiscal_key_id": fk["id"]}).json()
    return fk, par


def test_chave_dividida_com_outro_par_fica() -> None:
    client = _client()
    ck, fk, pair = _mk_pair(client)
    fk2, par2 = _outro_par(client, ck["id"])

    assert client.delete(f"/api/keys-pairs/{pair['id']}").status_code == 204
    assert _existe(client, ck) and not _existe(client, fk)
    assert _existe(client, fk2) and list(_pares(client)) == [par2["id"]]


def test_chave_citada_direto_por_regra_antiga_fica() -> None:
    client = _client()
    ck, fk, pair = _mk_pair(client)
    fk2, par2 = _outro_par(client, ck["id"])
    _regra(client, [{"contabil_key_id": ck["id"], "fiscal_key_id": fk["id"]}])
    assert client.delete(f"/api/keys-pairs/{par2['id']}").status_code == 204

    # Citar a chave direto não é usar o par.
    assert client.delete(f"/api/keys-pairs/{pair['id']}").status_code == 204
    assert _existe(client, ck) and _existe(client, fk) and not _existe(client, fk2)


def test_excluir_par_sem_um_lado_ou_que_nao_existe() -> None:
    client = _client()
    ck, fk, pair = _mk_pair(client)
    with client.app.state.store.tx() as con:  # type: ignore[attr-defined]
        con.execute("DELETE FROM keys_definitions WHERE id=?", (fk["id"],))

    assert client.delete(f"/api/keys-pairs/{pair['id']}").status_code == 204
    assert not _existe(client, ck)
    assert client.delete(f"/api/keys-pairs/{pair['id']}").status_code == 204
    assert client.delete("/api/keys-pairs/999").status_code == 204


def test_excluir_chave_de_atribuicao_nao_concluida_diz_qual() -> None:
    client = _client()
    ck, fk, pair = _mk_pair(client)
    cfg = _regra(client, [{"keys_pair_id": pair["id"]}])
    run = _atribuicao(client, pair["id"], "FAILED")

    for chave in (ck, fk):
        r = client.delete(f"/api/keys/{chave['id']}")
        assert r.status_code == 409
        assert r.json() == {
            "error": 'Não dá para excluir: em uso por par "p", configuração "cfg", atribuição "atr".',
            "usos": [{"tipo": "conciliacao", "id": cfg, "nome": "cfg"},
                     {"tipo": "atribuicao", "id": run, "nome": "atr"}],
        }


def test_regra_conta_as_conciliacoes_que_a_usam() -> None:
    client = _client()
    store = client.app.state.store  # type: ignore[attr-defined]
    _ck, _fk, pair = _mk_pair(client)
    urls = {
        "conciliacao": {"nome": "c", "keys": [{"keys_pair_id": pair["id"]}],
                        "coluna_conciliacao_contabil": "v", "coluna_conciliacao_fiscal": "v"},
        "estorno": {"nome": "e"}, "cancelamento": {"nome": "c"}, "mapeamento": {"nome": "m"},
    }
    ids = {tipo: [client.post(f"/api/configs/{tipo}", json=corpo).json()["id"] for _ in range(2)]
           for tipo, corpo in urls.items()}
    colunas = ", ".join(f"config_{t}_id" for t in urls)

    def job(status: str, etapas: str | None) -> None:
        with store.tx() as con:
            con.execute(f"INSERT INTO jobs_conciliacao (status, etapas, {colunas}) "
                        "VALUES (?,?,?,?,?,?)", (status, etapas, *(ids[t][0] for t in urls)))

    for status in ("PENDING", "RUNNING", "DONE", "FAILED"):
        job(status, '["estorno", "cancelamento", "conciliacao"]')
    job("DONE", None)  # de antes de "etapas": conciliação e as regras escolhidas
    job("DONE", '["estorno"]')  # a etapa que ficou de fora não usou a regra

    def usos(tipo: str) -> list[int]:
        do_tipo = {x["id"]: x["usos"] for x in client.get(f"/api/configs/{tipo}").json()}
        return [do_tipo[i] for i in ids[tipo]]

    assert usos("estorno") == [6, 0]
    assert usos("conciliacao") == usos("cancelamento") == usos("mapeamento") == [5, 0]

    # Feitas antes de o app guardar a cópia das regras: as que perdem algo se a regra for excluída.
    with store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET fotografia='{}' WHERE id=3")
    for tipo in ("conciliacao", "mapeamento"):
        do_tipo = {x["id"]: x["usos_sem_copia"] for x in client.get(f"/api/configs/{tipo}").json()}
        assert [do_tipo[i] for i in ids[tipo]] == [1, 0]

    with store.tx() as con:  # excluída da lista, deixa de contar
        con.execute("DELETE FROM jobs_conciliacao")
    assert usos("estorno") == [0, 0]


def _consultas(client, url: str, tabela: str, monkeypatch) -> int:  # type: ignore[no-untyped-def]
    store = client.app.state.store
    feitas: list[str] = []
    with monkeypatch.context() as m:
        for nome in ("query_one", "query_all"):
            def contar(sql, params=(), original=getattr(store, nome)):  # type: ignore[no-untyped-def]
                feitas.append(sql)
                return original(sql, params)

            m.setattr(store, nome, contar)
        assert client.get(url).status_code == 200
    return sum(tabela in sql for sql in feitas)


def test_contar_os_usos_e_uma_consulta_so(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    client = _client()
    _ck, _fk, pair = _mk_pair(client)
    corpos = {
        "/api/keys-pairs": ({"contabil_key_id": pair["contabil_key_id"],
                             "fiscal_key_id": pair["fiscal_key_id"]}, "atribuicao_runs"),
        "/api/configs/conciliacao": ({"keys": [{"keys_pair_id": pair["id"]}]}, "jobs_conciliacao"),
        **{f"/api/configs/{t}": ({"nome": t}, "jobs_conciliacao")
           for t in ("estorno", "cancelamento", "mapeamento")},
    }
    for url, (corpo, tabela) in corpos.items():
        if url != "/api/keys-pairs":
            client.post(url, json=corpo)
        assert _consultas(client, url, tabela, monkeypatch) == 1, url
        for _ in range(49):
            assert client.post(url, json=corpo).status_code == 201
        assert _consultas(client, url, tabela, monkeypatch) == 1, url


def test_o_que_ja_foi_feito_continua_abrindo(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    client = TestClient(create_app(store=c.store, data=c.data))
    a = c.base("CONTABIL", [["nota", "valor", "conta"], ["1", 10, "A"], ["2", 5, "B"]])
    b = c.base("FISCAL", [["nf", "valor"], ["1", 10], ["3", 7]])
    ck, fk, pair = _mk_pair(client)
    cfg = client.post("/api/configs/conciliacao", json={
        "nome": "cfg", "base_contabil_id": a, "base_fiscal_id": b,
        "keys": [{"keys_pair_id": pair["id"]}],
        "coluna_conciliacao_contabil": "valor", "coluna_conciliacao_fiscal": "valor"}).json()["id"]
    job = c.rodar({"configConciliacaoId": cfg, "nome": "job"})
    atrib = client.app.state.atribuicoes  # type: ignore[attr-defined]
    run = atrib.create_run({"baseOrigemId": a, "baseDestinoId": b, "selectedColumns": ["conta"],
                            "keysPairs": [{"keysPairId": pair["id"]}]})["id"]
    atrib.start_run(run)
    c._rodar("atribuicao_runs", atrib.process)
    with c.store.tx() as con:  # o que o JobWorker faria
        con.execute("UPDATE jobs_conciliacao SET status='DONE' WHERE id=?", (job,))
        con.execute("UPDATE atribuicao_runs SET status='DONE' WHERE id=?", (run,))

    atrib.export(run)
    c._rodar("atribuicao_export_jobs", atrib.process_export)
    c.exportar(job)

    def abrir() -> dict[str, Any]:
        urls = [f"/api/conciliacoes/{job}/resultado", f"/api/conciliacoes/{job}/resultado?search=1",
                f"/api/atribuicoes/runs/{run}", f"/api/atribuicoes/runs/{run}/results?search=1",
                "/api/atribuicoes/runs"]
        out = {}
        for url in urls:
            r = client.get(url)
            assert r.status_code == 200, url
            out[url] = r.json()
        detalhe = client.get(f"/api/conciliacoes/{job}").json()
        for contagens in (detalhe["metrics"]["byStatus"], detalhe["metrics"]["byGroup"]):
            contagens.sort(key=str)  # no empate o banco não fixa a ordem
        # O nome da regra some porque ela foi excluída, não por causa do par.
        out["detalhe"] = {**detalhe, "job": {**detalhe["job"], "config_conciliacao_nome": None,
                                             "updated_at": None}}  # exportar de novo o muda
        out["export"] = c.exportar(job)
        assert atrib.export(run)[1]["status"] == "ready"
        assert client.get(f"/api/atribuicoes/runs/{run}/download-xlsx").status_code == 200
        return out

    antes = abrir()
    assert antes[f"/api/conciliacoes/{job}/resultado"]["keys"] == ["CHAVE_1"]
    assert antes[f"/api/conciliacoes/{job}/resultado?search=1"]["total"] == 2
    assert client.delete(f"/api/configs/conciliacao/{cfg}").status_code == 204
    assert client.delete(f"/api/keys-pairs/{pair['id']}").status_code == 204
    assert not _existe(client, ck) and not _existe(client, fk)
    assert abrir() == antes


# ------------------------------------------------------------------ duas janelas
def test_excluido_no_meio_da_listagem_fica_de_fora(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    client = _client()
    _ck, _fk, pair = _mk_pair(client)
    _regra(client, [{"keys_pair_id": pair["id"]}])
    state = client.app.state  # type: ignore[attr-defined]
    monkeypatch.setattr(state.keys, "get_pair", lambda _id: None)
    monkeypatch.setattr(state.configs, "get_conciliacao", lambda _id: None)
    assert client.get("/api/keys-pairs").json()["data"] == []
    assert client.get("/api/configs/conciliacao").json() == []


def _criar_e_excluir(criar: str, excluir_na_frente: bool):  # type: ignore[no-untyped-def]
    """Uma janela cria ou edita a regra (ou cria a atribuição) enquanto a outra exclui o par dela."""
    def montar(pasta):  # type: ignore[no-untyped-def]
        c = Cenario(pasta)
        client = TestClient(create_app(store=c.store, data=c.data))
        _ck, _fk, pair = _mk_pair(client)
        with c.store.tx() as con:
            ids = [con.execute("INSERT INTO bases (tipo, nome) VALUES (?, ?)", (t, t)).lastrowid
                   for t in ("CONTABIL", "FISCAL")]
        state = client.app.state  # type: ignore[attr-defined]
        antiga = state.configs.create_conciliacao(
            nome="antiga", base_contabil_id=ids[0], base_fiscal_id=ids[1], chaves_contabil={},
            chaves_fiscal={}, coluna_conciliacao_contabil="v", coluna_conciliacao_fiscal="v")["id"]

        def regra() -> None:
            chave = ({"contabil_key_id": _ck["id"], "fiscal_key_id": _fk["id"]}
                     if "separadas" in criar else {"keys_pair_id": pair["id"]})
            corpo = {"nome": "r", "keys": [chave]}
            if criar == "atribuicao":
                state.atribuicoes.create_run({"baseOrigemId": ids[0], "baseDestinoId": ids[1],
                                              "keysPairs": [{"keysPairId": pair["id"]}]})
            elif criar.startswith("edicao"):
                state.configs.update_conciliacao(antiga, corpo)
            else:
                state.configs.create_conciliacao_from_body(corpo)

        def excluir() -> None:
            state.keys.delete_pair(pair["id"])

        def tentar() -> None:
            try:
                (regra if excluir_na_frente else excluir)()
            except (ValueError, KeyInUse):
                pass  # quem chegou depois é recusado

        def conferir(_saida: Any) -> None:
            citado = c.store.query_one(
                "SELECT 1 FROM configs_conciliacao_keys WHERE keys_pair_id IS NOT NULL "
                "UNION ALL SELECT 1 FROM atribuicao_run_keys")
            assert not citado or state.keys.get_pair(pair["id"]), "ficou citando um par excluído"
            for r in c.store.query_all("SELECT contabil_key_id a, fiscal_key_id b "
                                       "FROM configs_conciliacao_keys WHERE contabil_key_id"):
                assert state.keys.get_key(r["a"]) and state.keys.get_key(r["b"]), "cita chave excluída"

        def principal() -> None:
            try:
                (excluir if excluir_na_frente else regra)()
            except (ValueError, KeyInUse):
                pass

        return c, principal, tentar, conferir

    return montar


@pytest.mark.parametrize("excluir_na_frente", [False, True])
@pytest.mark.parametrize("criar", [
    "conciliacao", "edicao", "atribuicao", "conciliacao separadas", "edicao separadas"])
def test_criar_enquanto_o_par_e_excluido(  # type: ignore[no-untyped-def]
    tmp_path, monkeypatch, criar: str, excluir_na_frente: bool
) -> None:
    em_cada_passo(tmp_path, monkeypatch, _criar_e_excluir(criar, excluir_na_frente))


# ------------------------------------------------------------------ o par tem os dois lados
_NAO_EXISTE = {"error": "Uma das chaves escolhidas não existe mais."}


@pytest.mark.parametrize("lado", ["contabil_key_id", "fiscal_key_id"])
def test_par_nao_grava_chave_que_nao_existe(lado: str) -> None:
    client = _client()
    ck, fk, pair = _mk_pair(client)
    antes = _pares(client)
    corpo = {"nome": "novo", "contabil_key_id": ck["id"], "fiscal_key_id": fk["id"], lado: 999}

    for r in (client.post("/api/keys-pairs", json=corpo),
              client.put(f"/api/keys-pairs/{pair['id']}", json=corpo)):
        assert (r.status_code, r.json()) == (400, _NAO_EXISTE)
        assert _pares(client) == antes


def test_par_nao_grava_chave_no_lado_errado() -> None:
    client = _client()
    ck, fk, pair = _mk_pair(client)
    antes = _pares(client)
    for corpo, lado in (({"contabil_key_id": fk["id"], "fiscal_key_id": fk["id"]}, "contábil"),
                        ({"contabil_key_id": ck["id"], "fiscal_key_id": ck["id"]}, "fiscal")):
        erro = {"error": f"A chave escolhida no lado {lado} não é uma chave {lado}."}
        for r in (client.post("/api/keys-pairs", json=corpo),
                  client.put(f"/api/keys-pairs/{pair['id']}", json=corpo)):
            assert (r.status_code, r.json()) == (400, erro)
            assert _pares(client) == antes


def test_par_que_ja_perdeu_um_lado_ainda_muda_de_nome() -> None:
    client = _client()
    ck, fk, pair = _mk_pair(client)
    with client.app.state.store.tx() as con:  # type: ignore[attr-defined]
        con.execute("DELETE FROM keys_definitions WHERE id=?", (fk["id"],))
    url = f"/api/keys-pairs/{pair['id']}"

    r = client.put(url, json={"nome": "outro", "descricao": "d"})
    assert r.status_code == 200
    assert (r.json()["nome"], r.json()["descricao"]) == ("outro", "d")
    # A tela atual manda o par inteiro de volta: o que não mudou não é conferido.
    r = client.put(url, json={"nome": "mais um", "contabil_key_id": ck["id"],
                              "fiscal_key_id": fk["id"]})
    assert r.status_code == 200 and r.json()["nome"] == "mais um"


def test_editar_par_que_nao_existe_da_404() -> None:
    client = _client()
    assert client.put("/api/keys-pairs/999", json={"nome": "x"}).status_code == 404


def test_duas_edicoes_ao_mesmo_tempo_nao_se_desfazem(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    def montar(pasta):  # type: ignore[no-untyped-def]
        c = Cenario(pasta)
        client = TestClient(create_app(store=c.store, data=c.data))
        _ck, _fk, pair = _mk_pair(client)
        keys = client.app.state.keys  # type: ignore[attr-defined]

        def conferir(_saida: Any) -> None:
            par = keys.get_pair(pair["id"])
            assert (par["nome"], par["descricao"]) == ("novo", "d")

        return (c, lambda: keys.update_pair(pair["id"], {"nome": "novo"}),
                lambda: keys.update_pair(pair["id"], {"descricao": "d"}), conferir)

    em_cada_passo(tmp_path, monkeypatch, montar)


@pytest.mark.parametrize("excluir_na_frente", [False, True])
@pytest.mark.parametrize("gravar", ["criar", "editar", "editar o excluído"])
def test_gravar_par_enquanto_outro_e_excluido(  # type: ignore[no-untyped-def]
    tmp_path, monkeypatch, gravar: str, excluir_na_frente: bool
) -> None:
    def montar(pasta):  # type: ignore[no-untyped-def]
        c = Cenario(pasta)
        client = TestClient(create_app(store=c.store, data=c.data))
        ck, _fk, pair = _mk_pair(client)
        fk2, outro = _outro_par(client, ck["id"])
        keys = client.app.state.keys  # type: ignore[attr-defined]
        # O outro par começa com chave contábil própria e passa a dividir a do que será excluído.
        ck2 = keys.create_key(nome="ck2", base_tipo="CONTABIL", base_subtipo="x", columns=["n"])
        keys.update_pair(outro["id"], {"contabil_key_id": ck2["id"]})

        def salvar() -> None:
            try:
                if gravar == "criar":
                    keys.create_pair(nome="p3", contabil_key_id=ck["id"], fiscal_key_id=fk2["id"])
                elif gravar == "editar":
                    keys.update_pair(outro["id"], {"contabil_key_id": ck["id"]})
                else:
                    keys.update_pair(pair["id"], {"nome": "novo"})
            except ValueError as e:
                assert str(e) == _NAO_EXISTE["error"]

        def excluir() -> None:
            keys.delete_pair(pair["id"])

        def conferir(saida: Any) -> None:
            assert not isinstance(saida, Exception), repr(saida)
            assert keys.get_pair(pair["id"]) is None, "o par excluído voltou"
            for r in c.store.query_all("SELECT id FROM keys_pairs"):
                par = keys.get_pair(r["id"])
                assert par["contabil_key"] and par["fiscal_key"], f"par {par['nome']} sem um lado"

        principal, meio = (excluir, salvar) if excluir_na_frente else (salvar, excluir)
        return c, principal, meio, conferir

    em_cada_passo(tmp_path, monkeypatch, montar)


# ------------------------------------------------------------- a regra e as chaves que ela cita
def _corpo(*chaves: dict[str, Any], **k: Any) -> dict[str, Any]:
    return {"nome": "r", "coluna_conciliacao_contabil": "v", "coluna_conciliacao_fiscal": "v",
            "keys": [{"key_identifier": f"CHAVE_{i}", **c} for i, c in enumerate(chaves, 1)], **k}


def _separadas(ck: dict[str, Any], fk: dict[str, Any]) -> dict[str, Any]:
    return {"contabil_key_id": ck["id"], "fiscal_key_id": fk["id"]}


def _regras(client) -> list[dict[str, Any]]:  # type: ignore[no-untyped-def]
    return client.get("/api/configs/conciliacao").json()


@pytest.mark.parametrize("lado, trocado, erro", [
    ("contabil_key_id", None, _NAO_EXISTE["error"]),
    ("fiscal_key_id", None, _NAO_EXISTE["error"]),
    ("contabil_key_id", "fk", "A chave escolhida no lado contábil não é uma chave contábil."),
    ("fiscal_key_id", "ck", "A chave escolhida no lado fiscal não é uma chave fiscal."),
])
def test_regra_nao_grava_chave_separada_que_nao_serve(lado, trocado, erro) -> None:  # type: ignore[no-untyped-def]
    client = _client()
    ck, fk, pair = _mk_pair(client)
    boa = _regra(client, [{"keys_pair_id": pair["id"]}])
    antes = _regras(client)
    chave = {**_separadas(ck, fk), lado: {"ck": ck["id"], "fk": fk["id"], None: 999}[trocado]}

    for r in (client.post("/api/configs/conciliacao", json=_corpo(chave)),
              client.put(f"/api/configs/conciliacao/{boa}", json=_corpo(chave))):
        assert (r.status_code, r.json()) == (400, {"error": erro})
        assert _regras(client) == antes


def test_regra_antiga_que_perdeu_chaves_ainda_pode_ser_editada() -> None:
    client = _client()
    ck, fk, pair = _mk_pair(client)
    fk2, par2 = _outro_par(client, ck["id"])
    chaves = ({"keys_pair_id": par2["id"]}, _separadas(ck, fk))
    cfg = client.post("/api/configs/conciliacao", json=_corpo(*chaves)).json()["id"]
    # Como uma versão anterior deixava: o par e as chaves excluídos com a regra citando.
    with client.app.state.store.tx() as con:  # type: ignore[attr-defined]
        con.execute("DELETE FROM keys_pairs WHERE id=?", (par2["id"],))
        con.execute("DELETE FROM keys_definitions WHERE id IN (?,?)", (ck["id"], fk["id"]))
    url = f"/api/configs/conciliacao/{cfg}"

    for nome in ("outro", "mais um"):
        r = client.put(url, json=_corpo(*chaves, nome=nome))
        assert r.status_code == 200, r.text
        # As colunas gravadas são tudo o que sobrou dessas chaves: editar não as apaga.
        assert r.json()["chaves_contabil"] == {"CHAVE_1": ["nota"], "CHAVE_2": ["nota"]}
        assert r.json()["chaves_fiscal"] == {"CHAVE_1": ["nf2"], "CHAVE_2": ["nf"]}
    # Outra chave que entra é conferida, e um par que a regra não citava também.
    for nova, erro in (({"keys_pair_id": 999}, _NAO_EXISTE),
                       ({**chaves[1], "fiscal_key_id": 999}, _NAO_EXISTE)):
        r = client.put(url, json=_corpo(*chaves, nova))
        assert (r.status_code, r.json()) == (400, erro)
    r = client.put(url, json=_corpo(*chaves, {"keys_pair_id": pair["id"]}))
    assert r.status_code == 200, r.text


def test_par_que_ja_saiu_tem_a_mesma_frase_em_todo_caminho() -> None:
    client = _client()
    r = client.post("/api/configs/conciliacao", json=_corpo({"keys_pair_id": 5}))
    assert (r.status_code, r.json()) == (400, _NAO_EXISTE)
    with pytest.raises(ValueError, match=_NAO_EXISTE["error"]):
        client.app.state.keys.pair_columns(5)  # type: ignore[attr-defined]
    with client.app.state.store.tx() as con:  # type: ignore[attr-defined]
        ids = [con.execute("INSERT INTO bases (tipo) VALUES (?)", (t,)).lastrowid
               for t in ("CONTABIL", "FISCAL")]
    r = client.post("/api/atribuicoes/runs", json={
        "baseOrigemId": ids[0], "baseDestinoId": ids[1], "keysPairs": [{"keysPairId": 5}]})
    assert (r.status_code, r.json()) == (400, _NAO_EXISTE)


@pytest.mark.parametrize("uso", ["par", "regra"])
def test_chave_em_uso_nao_muda_de_tipo(uso: str) -> None:
    client = _client()
    ck, fk, pair = _mk_pair(client)
    if uso == "regra":
        _regra(client, [_separadas(ck, fk)])
        assert client.delete(f"/api/keys-pairs/{pair['id']}").status_code == 204
    antes = client.get(f"/api/keys/{ck['id']}").json()

    for tipo in ("FISCAL", None):
        r = client.put(f"/api/keys/{ck['id']}", json={"base_tipo": tipo, "nome": "outra"})
        assert (r.status_code, r.json()) == (400, {"error": (
            "Não dá para mudar o tipo de base desta chave, porque um par ou uma regra a usa. "
            "Crie outra chave para o outro tipo.")})
        assert client.get(f"/api/keys/{ck['id']}").json() == antes
    # O resto ainda muda, também com a tela mandando o tipo de volta.
    r = client.put(f"/api/keys/{ck['id']}", json={"nome": "novo", "base_tipo": "CONTABIL"})
    assert r.status_code == 200 and r.json()["nome"] == "novo"


def test_chave_sem_uso_muda_de_tipo() -> None:
    client = _client()
    ck, _fk, pair = _mk_pair(client)
    livre = client.post("/api/keys", json={"nome": "l", "base_tipo": "CONTABIL",
                                           "columns": ["a"]}).json()
    r = client.put(f"/api/keys/{livre['id']}", json={"base_tipo": "FISCAL"})
    assert r.status_code == 200 and r.json()["base_tipo"] == "FISCAL"
    assert client.put("/api/keys/999", json={"base_tipo": "FISCAL"}).status_code == 404


# ------------------------------------------------------------- regra excluída e a ordem
def test_editar_enquanto_a_regra_e_excluida_nao_deixa_sobra(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    def montar(pasta):  # type: ignore[no-untyped-def]
        c = Cenario(pasta)
        client = TestClient(create_app(store=c.store, data=c.data))
        _ck, _fk, pair = _mk_pair(client)
        cfg = _regra(client, [{"keys_pair_id": pair["id"]}])
        configs = client.app.state.configs  # type: ignore[attr-defined]
        saida: list[Any] = []

        def editar() -> None:
            try:
                saida.append(configs.update_conciliacao(cfg, _corpo({"keys_pair_id": pair["id"]})))
            except ConfigNotFound:
                saida.append("não existe")

        def conferir(_saida: Any) -> None:
            assert not c.store.query_all("SELECT 1 FROM configs_conciliacao_keys")
            [veio] = saida
            assert veio == "não existe" or veio["id"] == cfg, veio

        return c, editar, lambda: configs.delete_conciliacao(cfg), conferir

    em_cada_passo(tmp_path, monkeypatch, montar)


def test_sobra_de_regra_excluida_nao_segura_chave_nem_par() -> None:
    client = _client()
    ck, fk, pair = _mk_pair(client)
    with client.app.state.store.tx() as con:  # type: ignore[attr-defined]
        con.execute("INSERT INTO configs_conciliacao_keys (config_conciliacao_id, keys_pair_id, "
                    "contabil_key_id, fiscal_key_id) VALUES (999, ?, ?, ?)",
                    (pair["id"], ck["id"], fk["id"]))
    assert _pares(client)[pair["id"]]["usos"] == []
    livre = client.post("/api/keys", json={"nome": "l", "base_tipo": "CONTABIL",
                                           "columns": ["a"]}).json()
    with client.app.state.store.tx() as con:  # type: ignore[attr-defined]
        con.execute("UPDATE configs_conciliacao_keys SET contabil_key_id=?", (livre["id"],))
    assert client.put(f"/api/keys/{livre['id']}", json={"base_tipo": "FISCAL"}).status_code == 200
    assert client.delete(f"/api/keys/{livre['id']}").status_code == 204
    with client.app.state.store.tx() as con:  # type: ignore[attr-defined]
        con.execute("UPDATE configs_conciliacao_keys SET contabil_key_id=?", (ck["id"],))

    assert client.delete(f"/api/keys-pairs/{pair['id']}").status_code == 204
    assert not _existe(client, ck) and not _existe(client, fk)


@pytest.mark.parametrize("ordens", [(1.5, 1.2), ("2", "1"), (None, 0)])
def test_a_ordem_enviada_e_a_que_vale(ordens: tuple[Any, Any]) -> None:
    client = _client()
    _ck, _fk, pair = _mk_pair(client)
    _fk2, par2 = _outro_par(client, pair["contabil_key_id"])
    chaves = [{"keys_pair_id": p["id"], "ordem": o} for p, o in zip((pair, par2), ordens)]
    r = client.post("/api/configs/conciliacao", json=_corpo(*chaves))
    assert r.status_code == 201, r.text
    primeiro = 1 if ordens[0] is not None else 0
    assert [k["keys_pair_id"] for k in r.json()["keys"]] == [
        (pair, par2)[i]["id"] for i in (primeiro, 1 - primeiro)]


@pytest.mark.parametrize("ordem", ["", "abc", [1], "nan"])
def test_ordem_que_nao_e_numero(ordem: Any) -> None:
    client = _client()
    _ck, _fk, pair = _mk_pair(client)
    r = client.post("/api/configs/conciliacao",
                    json=_corpo({"keys_pair_id": pair["id"], "ordem": ordem}))
    assert (r.status_code, r.json()) == (400, {"error": "A ordem de uma chave precisa ser um número."})
    assert _regras(client) == []


def test_transacao_dentro_de_outra_so_grava_com_a_de_fora() -> None:
    store = MetadataStore(":memory:")
    store.bootstrap()
    with pytest.raises(RuntimeError), store.tx() as con:
        con.execute("INSERT INTO base_subtypes (name) VALUES ('a')")
        with store.tx():
            pass
        raise RuntimeError
    assert store.query_all("SELECT 1 FROM base_subtypes") == []


@pytest.mark.parametrize("tipo,corpo", [
    ("estorno", {"nome": "e", "coluna_a": "a", "coluna_b": "b", "coluna_soma": "v"}),
    ("cancelamento", {"nome": "c", "coluna_indicador": "ind", "valor_cancelado": "S"})])
def test_editar_sem_uma_coluna_e_recusado_e_nada_muda(tipo: str, corpo: dict) -> None:
    client = _client()
    antes = client.post(f"/api/configs/{tipo}", json=corpo).json()
    url = f"/api/configs/{tipo}/{antes['id']}"
    for coluna in (c for c in corpo if c.startswith("coluna_")):
        for sem_ela in ({k: v for k, v in corpo.items() if k != coluna}, {**corpo, coluna: None}):
            r = client.put(url, json={**sem_ela, "nome": "outro"})
            assert (r.status_code, r.json()) == (400, {"error": f"{coluna} é obrigatória"})
    assert client.get(url).json() == antes
    assert client.put(f"/api/configs/{tipo}/999", json={}).status_code == 404
