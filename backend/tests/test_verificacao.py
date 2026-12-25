"""Erros de configuração aparecem antes de rodar, e o motor usa o que a tela mostra."""

from __future__ import annotations

import json
from typing import Any

import pytest
from cenario import Cenario
from fastapi.testclient import TestClient
from passos import em_cada_passo

from altool.api.app import create_app
from altool.services.jobs import process_pending_once
from altool.services.verificacao import ColunasAusentes, aviso_mapeamento, verificar_colunas

CAB = ["Nota", "Valor", "Serie"]


@pytest.fixture
def c(tmp_path, monkeypatch) -> Cenario:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("EXPORT_DIR", str(tmp_path / "exports"))
    return Cenario(tmp_path)


def _codigos(c: Cenario, job: int) -> dict[str, dict[str, Any]]:
    return {a["codigo"]: a for a in c.avisos(job)}


# ------------------------------------------------------------- colunas ausentes
def test_coluna_ausente() -> None:
    foto = {
        "base_a": {"nome": "Razão"}, "base_b": {"nome": "Livro 11/2025"},
        "chaves": [{"id": "CHAVE_1", "a": ["nota"], "b": ["nota_fiscal_aa"]},
                   {"id": "CHAVE_2", "a": ["nota", "x"], "b": ["nota_fiscal_aa"]}],
        "valor_a": "valor", "valor_b": "icms",
        "estorno": {"col_a": "est", "col_b": "nota", "col_soma": "valor"},
        "cancelamento": {"coluna": "canc", "valor_cancelado": "S", "valor_nao_cancelado": "N"},
    }
    assert verificar_colunas(foto, {"nota", "valor"}, set()) == [
        'A coluna "x" (Chave_02) não existe na base "Razão".',
        'A coluna "est" (estorno) não existe na base "Razão".',
        'A coluna "nota_fiscal_aa" (Chave_01, Chave_02) não existe na base "Livro 11/2025".',
        'A coluna "icms" (valor) não existe na base "Livro 11/2025".',
        'A coluna "canc" (cancelamento) não existe na base "Livro 11/2025".',
    ]


def test_o_aviso_do_mapeamento_diz_os_dois_motivos() -> None:
    [aviso] = aviso_mapeamento([("historico", "obs")], [("valor", "col_2")])
    assert aviso.quantidade == 2
    assert ("porque falta a coluna em uma delas ou, sem título, não dá para saber qual é. "
            in aviso.mensagem)
    [aviso] = aviso_mapeamento([], [("valor", "col_2")])
    assert "porque a coluna não tem título, e não dá para saber qual é. " in aviso.mensagem


def _config(c: Cenario, a: int, b: int, **k: Any) -> dict[str, Any]:
    return c.configs.create_conciliacao(**{
        "nome": "cfg", "base_contabil_id": a, "base_fiscal_id": b,
        "chaves_contabil": {"CHAVE_1": ["nota"]}, "chaves_fiscal": {"CHAVE_1": ["nota"]},
        "coluna_conciliacao_contabil": "valor", "coluna_conciliacao_fiscal": "valor", **k})


def test_api_recusa_antes_de_criar_o_job(c: Cenario) -> None:
    a = c.base("CONTABIL", [CAB, [1, 10, "x"]])
    b = c.base("FISCAL", [CAB, [1, 10, "x"]])
    outra = c.base("FISCAL", [["NF", "Valor"], [1, 10]])
    cfg = _config(c, a, b)
    cliente = TestClient(create_app(store=c.store, data=c.data))
    r = cliente.post("/api/conciliacoes", json={"configConciliacaoId": cfg["id"], "baseFiscalId": outra})
    assert r.status_code == 400
    assert r.json()["faltas"] == [{
        "lado": "b", "coluna": "Nota", "base": "FISCAL 3", "baseId": outra, "regras": ["conciliacao"],
        "mensagem": 'A coluna "Nota" (Chave_01) não existe na base "FISCAL 3".'}]
    assert c.concil.list_jobs()["total"] == 0


def test_faltas_dos_dois_lados_dizem_a_base_pelo_periodo(c: Cenario) -> None:
    """Bases de meses diferentes costumam ter o mesmo nome: só o período diz qual é a que falta."""
    a, b = c.base("CONTABIL", [CAB, [1, 10, "x"]]), c.base("FISCAL", [CAB, [1, 10, "x"]])
    boa, ruim = (c.base("CONTABIL", [cab, [1, 10, "x"]], nome="Razão", periodo=periodo)
                 for cab, periodo in ((CAB, "10/2025"), (["NF", "Valor", "Serie"], "11/2025")))
    outra = c.base("FISCAL", [["Nota", "Total"], [1, 10]], nome="Livro")
    with pytest.raises(ColunasAusentes) as e:
        c.concil.create_job({"configConciliacaoId": _config(c, a, b)["id"],
                             "basesContabeis": [boa, ruim], "basesFiscais": [outra]})
    assert [(f["lado"], f["coluna"], f["base"]) for f in e.value.faltas] == [
        ("a", "Nota", "Razão, 11/2025"), ("b", "Valor", "Livro")]
    assert str(e.value) == (
        'A coluna "Nota" (Chave_01) não existe na base "Razão, 11/2025".\n'
        'A coluna "Valor" (valor) não existe na base "Livro".')


def test_falta_diz_quais_regras_pedem_a_coluna_e_de_qual_base(c: Cenario) -> None:
    """A tela leva à regra a corrigir e marca a base certa, mesmo com duas de mesmo nome e período."""
    cab = ["Nota", "Valor", "Status"]
    a, b = c.base("CONTABIL", [cab, [1, 10, "x"]]), c.base("FISCAL", [cab, [1, 10, "x"]])
    boa, ruim = (c.base("CONTABIL", [x, [1, 10, "x"]], nome="Razão", periodo="11/2025")
                 for x in (cab, ["NF", "Total", "Status"]))
    outra = c.base("FISCAL", [["Nota", "Valor"], [1, 10]])
    est = c.configs.create_estorno(
        nome="e", base_id=a, coluna_a="nota", coluna_b="nota", coluna_soma="valor")["id"]
    can = c.configs.create_cancelamento(
        nome="c", base_id=b, coluna_indicador="status", valor_cancelado="x", valor_nao_cancelado="y")["id"]
    cfg = _config(c, a, b, chaves_fiscal={"CHAVE_1": ["nota", "status"]},
                  chaves_contabil={"CHAVE_1": ["nota", "nota"]})["id"]

    def faltas(etapas: list[str], **corpo: Any) -> list[tuple[Any, ...]]:
        with pytest.raises(ColunasAusentes) as e:
            c.concil.create_job({"etapas": etapas, "configConciliacaoId": cfg, "configEstornoId": est,
                                 "configCancelamentoId": can, **corpo})
        return [(f["baseId"], f["coluna"], f["regras"]) for f in e.value.faltas]

    todas = ["estorno", "cancelamento", "conciliacao"]
    assert faltas(todas, basesContabeis=[boa, ruim], basesFiscais=[outra]) == [
        (ruim, "Nota", ["conciliacao", "estorno"]), (ruim, "Valor", ["conciliacao", "estorno"]),
        (outra, "Status", ["conciliacao", "cancelamento"])]
    # Sem comparar as bases, o valor é o da regra de estorno.
    assert faltas(["estorno"], basesContabeis=[ruim]) == [
        (ruim, "Valor", ["estorno"]), (ruim, "Nota", ["estorno"])]
    assert faltas(["cancelamento"], basesFiscais=[outra]) == [(outra, "Status", ["cancelamento"])]


def test_titulo_da_coluna_vem_da_base_da_regra(c: Cenario) -> None:
    """É o que a pessoa via ao criar a regra; sem essa base, sobra o nome interno."""
    doc = ["Documento", "Estorno c/", "Valor"]
    da_regra, sem = c.base("CONTABIL", [doc, ["1", "", 5]]), c.base("CONTABIL", [CAB, [1, 10, "x"]])
    regra = c.configs.create_estorno(
        nome="e", base_id=da_regra, coluna_a="estorno_c_", coluna_b="documento", coluna_soma="valor")
    corpo = {"etapas": ["estorno"], "configEstornoId": regra["id"], "basesContabeis": [sem]}

    def colunas() -> list[str]:
        with pytest.raises(ColunasAusentes) as e:
            c.concil.create_job(corpo)
        return [f["coluna"] for f in e.value.faltas]

    assert colunas() == ["Estorno c/", "Documento"]
    c.bases.delete_base(da_regra)
    assert colunas() == ["estorno_c_", "documento"]


def test_job_confere_de_novo_ao_iniciar(c: Cenario) -> None:
    a, b = c.base("CONTABIL", [CAB, [1, 10, "x"]]), c.base("FISCAL", [CAB, [1, 10, "x"]])
    cfg = _config(c, a, b)
    c.concil.create_job({"configConciliacaoId": cfg["id"]})
    with c.store.tx() as con:
        con.execute("UPDATE bases SET arquivo_caminho=? WHERE id=?", (str(c.arquivo([["NF", "Valor"], [1, 1]])), b))
    c.ingerir(b)
    with pytest.raises(AssertionError, match=r'A coluna "nota" \(Chave_01\) não existe'):
        c._rodar("jobs_conciliacao", c.concil.process)


def test_coluna_abs_que_o_app_ainda_vai_criar_nao_e_ausente(c: Cenario) -> None:
    """Configuração feita com a ABS de janeiro, rodada com a base de março recém-importada."""
    a, b = c.base("CONTABIL", [CAB, [1, 10, "x"]]), c.base("FISCAL", [CAB, [1, -10, "x"]])
    c.bases.definir_coluna_valor(a, "valor")
    c.bases.definir_coluna_valor(b, "valor")
    marco = c.base("FISCAL", [CAB, [1, -10, "x"]])
    cfg = _config(c, a, b, coluna_conciliacao_contabil="abs_valor", coluna_conciliacao_fiscal="abs_valor")
    job = c.rodar({"configConciliacaoId": cfg["id"], "baseFiscalId": marco})
    assert c.situacao(job)["B"][0][0] == "01_Conciliado"


def test_regra_excluida_nao_e_ignorada(c: Cenario) -> None:
    a, b = c.base("CONTABIL", [CAB, [1, 10, "x"]]), c.base("FISCAL", [CAB, [1, 10, "x"]])
    corpo = {"configConciliacaoId": _config(c, a, b)["id"], "configEstornoId": 99}
    with pytest.raises(ValueError, match="configuração de estorno"):
        c.concil.create_job(corpo)


# ----------------------------------------------------------------- mapeamento
def test_mapeamento_com_base_trocada(c: Cenario) -> None:
    a = c.base("CONTABIL", [["Nota", "Valor", "Texto"], [1, 10, "x"]])
    b = c.base("FISCAL", [["Nota", "Valor", "Obs"], [1, 10, "jan"]])
    marco = c.base("FISCAL", [["Nota", "Valor", "Obs"], [1, 10, "mar"]])
    sem_obs = c.base("FISCAL", [["Nota", "Valor"], [1, 10]])
    chave, mapa = [(["nota"], ["nota"])], [{"coluna_contabil": "texto", "coluna_fiscal": "obs"}]
    job = c.conciliar(a, b, chaves=chave, valor=("valor", "valor"), mapeamento=mapa, baseFiscalId=marco)
    comp = c.exportar(job)["Base_Comparativo.xlsx"]
    assert comp[2][comp[0].index("Texto")] == "mar"
    assert "MAPEAMENTO_PARCIAL" not in _codigos(c, job)
    job = c.conciliar(a, b, chaves=chave, valor=("valor", "valor"), mapeamento=mapa, baseFiscalId=sem_obs)
    aviso = _codigos(c, job)["MAPEAMENTO_PARCIAL"]
    assert (aviso["severidade"], aviso["quantidade"]) == ("alerta", 1)
    assert aviso["exemplos"] == [{"Base A": "texto", "Base B": "obs"}]


# ---------------------------------------------------------------------- sinal
def _sinal(c: Cenario, a: list, b: list, **k: Any) -> dict[str, dict[str, Any]]:
    ia = c.base("CONTABIL", [["Nota", "Valor"], *a])
    ib = c.base("FISCAL", [["Nota", "Valor"], *b])
    return _codigos(c, c.conciliar(ia, ib, chaves=[(["nota"], ["nota"])],
                                   **{"valor": ("valor", "valor"), **k}))


@pytest.mark.parametrize("inverter,b,texto", [(False, -100, "ligado"), (True, 100, "desligado")])
def test_aviso_sinal_trocado(c: Cenario, inverter: bool, b: float, texto: str) -> None:
    aviso = _sinal(c, [[1, 100], [2, 0], [3, 0], [4, 5]], [[1, b], [2, 0], [3, 0]], inverter=inverter)["SINAL_SUSPEITO"]
    assert aviso["severidade"] == "alerta"
    assert aviso["mensagem"] == f"A maioria dos pares zeraria com Inverter Sinal {texto}. Confira a configuração."


def test_sinal_certo_nao_avisa(c: Cenario) -> None:
    assert "SINAL_SUSPEITO" not in _sinal(c, [[1, 100], [2, 5]], [[1, 100], [2, -5]])  # metade
    assert "SINAL_SUSPEITO" not in _sinal(c, [[1, 0]], [[1, 0]])


def test_aviso_inversao_dupla(c: Cenario) -> None:
    a, b = c.base("CONTABIL", [CAB, [1, 10, "x"]]), c.base("FISCAL", [CAB, [1, 10, "x"]])
    c.bases.definir_coluna_valor(b, "valor")
    k: dict[str, Any] = {"chaves": [(["nota"], ["nota"])], "valor": ("valor", "inverter_valor")}
    assert _codigos(c, c.conciliar(a, b, **k, inverter=True))["INVERSAO_DUPLA"]["severidade"] == "alerta"
    assert "INVERSAO_DUPLA" not in _codigos(c, c.conciliar(a, b, **k))


# --------------------------------------------------------------- chaves atuais
def _com_par(c: Cenario) -> tuple[int, int, dict[str, Any], dict[str, Any], dict[str, Any]]:
    a = c.base("CONTABIL", [CAB, [1, 10, "x"]])
    b = c.base("FISCAL", [CAB, [1, 10, "y"]])
    ka = c.configs._keys.create_key(nome="nota A", base_tipo="CONTABIL", base_subtipo="x", columns=["nota"])
    kb = c.configs._keys.create_key(nome="nota B", base_tipo="FISCAL", base_subtipo="x", columns=["nota"])
    par = c.configs._keys.create_pair(nome="por nota", contabil_key_id=ka["id"], fiscal_key_id=kb["id"])
    cfg = c.configs.create_conciliacao_from_body({
        "nome": "Entradas", "base_contabil_id": a, "base_fiscal_id": b,
        "keys": [{"key_identifier": "CHAVE_1", "keys_pair_id": par["id"]}],
        "coluna_conciliacao_contabil": "valor", "coluna_conciliacao_fiscal": "valor"})
    return a, b, ka, kb, cfg


def _perder(c: Cenario, cfg: int, *lados: str) -> None:
    """Como uma versão anterior deixava: a chave excluída, e nada gravado no lugar das colunas."""
    with c.store.tx() as con:
        for lado in lados:
            con.execute(f"UPDATE configs_conciliacao SET chaves_{lado}='{{}}' WHERE id=?", (cfg,))
            con.execute("DELETE FROM keys_definitions WHERE base_tipo=?", (lado.upper(),))


@pytest.mark.parametrize("lados", [("contabil",), ("fiscal",), ("contabil", "fiscal")])
def test_nunca_roda_deixando_uma_chave_de_fora(c: Cenario, lados: tuple[str, ...]) -> None:
    *_x, cfg = _com_par(c)
    cliente = TestClient(create_app(store=c.store, data=c.data))
    ja_na_fila = c.concil.create_job({"configConciliacaoId": cfg["id"]})["id"]
    _perder(c, cfg["id"], *lados)
    frase = "A Chave_01 da regra está sem colunas. Abra a regra e escolha essa chave de novo."

    r = cliente.post("/api/conciliacoes", json={"configConciliacaoId": cfg["id"]})
    assert (r.status_code, r.json()) == (400, {"error": frase})
    process_pending_once(c.store, "jobs_conciliacao", c.concil.process)
    job = c.concil.get_with_metrics(ja_na_fila)["job"]  # type: ignore[index]
    assert (job["status"], job["erro"]) == ("FAILED", frase)


def test_chave_excluida_com_colunas_gravadas_ainda_roda(c: Cenario) -> None:
    *_x, cfg = _com_par(c)
    with c.store.tx() as con:
        con.execute("DELETE FROM keys_definitions")
    job = c.rodar({"configConciliacaoId": cfg["id"]})
    assert c.situacao(job)["A"] == [("01_Conciliado", "Conciliado")]


def test_frase_diz_todas_as_chaves_sem_colunas(c: Cenario) -> None:
    a, b = c.base("CONTABIL", [CAB, [1, 10, "x"]]), c.base("FISCAL", [CAB, [1, 10, "x"]])
    # De antes das chaves cadastradas: uma só com o lado contábil, outra só com o fiscal.
    cfg = _config(c, a, b, chaves_contabil={"CHAVE_1": ["nota"], "CHAVE_2": ["serie"]},
                  chaves_fiscal={"CHAVE_1": ["nota"], "CHAVE_3": ["serie"]})
    with pytest.raises(ValueError) as e:
        c.concil.create_job({"configConciliacaoId": cfg["id"]})
    assert str(e.value) == ("Chave_02, Chave_03 da regra estão sem colunas. "
                            "Abra a regra e escolha essas chaves de novo.")


# --------------------------------------------------------- identificador repetido
_COLUNAS = {"nota": ["nota"], "serie": ["serie"], "valor": ["valor"]}


def _par(c: Cenario, coluna: str) -> int:
    keys = c.configs._keys
    ids = [keys.create_key(nome=coluna, base_tipo=t, base_subtipo="x", columns=[coluna])["id"]
           for t in ("CONTABIL", "FISCAL")]
    return int(keys.create_pair(nome=coluna, contabil_key_id=ids[0], fiscal_key_id=ids[1])["id"])


def _gravada(c: Cenario, *chaves: tuple[str, str]) -> tuple[int, int, int]:
    """(A, B, regra) como o app gravava: cada chave é (identificador, coluna), e as colunas
    gravadas ficam por identificador, a última por cima. Só a nota casa a 1ª linha, só a série a 2ª."""
    a = c.base("CONTABIL", [CAB, [1, 10, "x"], [2, 5, "y"]])
    b = c.base("FISCAL", [CAB, [1, 10, "z"], [9, 5, "y"]])
    cfg = c.configs.create_conciliacao_from_body({
        "nome": "antiga", "base_contabil_id": a, "base_fiscal_id": b,
        "keys": [{"key_identifier": f"K{i}", "keys_pair_id": _par(c, col)}
                 for i, (_, col) in enumerate(chaves)],
        "coluna_conciliacao_contabil": "valor", "coluna_conciliacao_fiscal": "valor"})["id"]
    gravadas = json.dumps({ident: _COLUNAS[col] for ident, col in chaves})
    with c.store.tx() as con:
        for i, (ident, _) in enumerate(chaves):
            con.execute("UPDATE configs_conciliacao_keys SET key_identifier=? "
                        "WHERE config_conciliacao_id=? AND key_identifier=?", (ident, cfg, f"K{i}"))
        con.execute("UPDATE configs_conciliacao SET chaves_contabil=?, chaves_fiscal=? WHERE id=?",
                    (gravadas, gravadas, cfg))
    return a, b, cfg


def _no_banco(c: Cenario, cfg: int) -> tuple[list[str], str, str]:
    ids = [r["key_identifier"] for r in c.store.query_all(
        "SELECT key_identifier FROM configs_conciliacao_keys WHERE config_conciliacao_id=? "
        "ORDER BY ordem, id", (cfg,))]
    r = c.store.query_one("SELECT chaves_contabil a, chaves_fiscal b FROM configs_conciliacao "
                          "WHERE id=?", (cfg,))
    return ids, r["a"], r["b"]


def _lidas(c: Cenario, cfg: int) -> list[tuple[str, list[str]]]:
    regra = c.configs.get_conciliacao(cfg)
    assert regra
    assert [k["key_identifier"] for k in regra["keys"]] == list(regra["chaves_contabil"])
    return list(regra["chaves_contabil"].items())


def test_identificador_repetido_nao_tira_chave_da_conciliacao(c: Cenario) -> None:
    *_x, cfg = _gravada(c, ("CHAVE_3", "nota"), ("CHAVE_3", "serie"))
    assert _lidas(c, cfg) == [("CHAVE_1", ["nota"]), ("CHAVE_2", ["serie"])]

    job = c.rodar({"configConciliacaoId": cfg})
    assert [(x["status"], x["key_id"]) for x in c.linhas(job) if x["origem"] == "A"] == [
        ("01_Conciliado", "CHAVE_1"), ("01_Conciliado", "CHAVE_2")]
    assert c.concil.resultado(job)["keys"] == ["CHAVE_1", "CHAVE_2"]  # type: ignore[index]


def test_tres_chaves_com_repeticao_ficam_na_ordem_gravada(c: Cenario) -> None:
    *_x, cfg = _gravada(c, ("CHAVE_2", "serie"), ("CHAVE_3", "valor"), ("CHAVE_3", "nota"))
    assert _lidas(c, cfg) == [
        ("CHAVE_1", ["serie"]), ("CHAVE_2", ["valor"]), ("CHAVE_3", ["nota"])]


def test_sem_repeticao_nada_muda(c: Cenario) -> None:
    *_x, cfg = _gravada(c, ("CHAVE_5", "nota"), ("CHAVE_2", "serie"))
    antes = _no_banco(c, cfg)
    assert _lidas(c, cfg) == [("CHAVE_5", ["nota"]), ("CHAVE_2", ["serie"])]
    regra = c.configs.get_conciliacao(cfg)
    assert regra
    c.configs.update_conciliacao(cfg, {**regra, "nome": "outro"})
    assert _no_banco(c, cfg) == antes


def test_com_repeticao_as_colunas_de_outra_chave_nao_servem(c: Cenario) -> None:
    *_x, cfg = _gravada(c, ("CHAVE_3", "nota"), ("CHAVE_3", "serie"))
    primeiro = c.configs.get_conciliacao(cfg)["keys"][0]["keys_pair"]  # type: ignore[index]
    with c.store.tx() as con:  # a 1ª chave some; as colunas gravadas em CHAVE_3 são as da 2ª
        con.execute("DELETE FROM keys_definitions WHERE id IN (?,?)",
                    (primeiro["contabil_key_id"], primeiro["fiscal_key_id"]))
    frase = "A Chave_01 da regra está sem colunas. Abra a regra e escolha essa chave de novo."

    for _ in range(2):  # também depois de salvar de novo
        with pytest.raises(ValueError) as e:
            c.concil.create_job({"configConciliacaoId": cfg})
        assert str(e.value) == frase
        regra = c.configs.get_conciliacao(cfg)
        assert regra
        c.configs.update_conciliacao(cfg, {**regra, "nome": "salva"})


@pytest.mark.parametrize("enviados", [
    ("CHAVE_3", "CHAVE_3"),  # como a tela de hoje manda
    ("", "CHAVE_1"),         # o vazio tomaria o nome da outra
    (None, None),
])
def test_gravar_da_um_nome_a_cada_chave(c: Cenario, enviados: tuple[str | None, ...]) -> None:
    *_x, cfg = _gravada(c, ("CHAVE_3", "nota"), ("CHAVE_3", "serie"))
    regra = c.configs.get_conciliacao(cfg)
    assert regra
    pares = [k["keys_pair_id"] for k in regra["keys"]]
    # A ordem é a de "ordem", não a da lista.
    corpo = {**regra, "keys": [
        {"key_identifier": nome, "keys_pair_id": par, "ordem": ordem}
        for nome, par, ordem in zip(enviados, reversed(pares), (2, 1))]}

    c.configs.update_conciliacao(cfg, corpo)
    nova = c.configs.create_conciliacao_from_body(corpo)["id"]

    for i in (cfg, nova):
        ids, a, b = _no_banco(c, i)
        assert ids == ["CHAVE_1", "CHAVE_2"]
        assert json.loads(a) == json.loads(b) == {"CHAVE_1": ["nota"], "CHAVE_2": ["serie"]}
        assert _lidas(c, i) == [("CHAVE_1", ["nota"]), ("CHAVE_2", ["serie"])]


def test_exportacao_antiga_sem_fotografia_nao_muda(c: Cenario) -> None:
    """O resultado foi feito pelo app antigo, que só via a última das chaves repetidas."""
    a, b, cfg = _gravada(c, ("CHAVE_3", "serie"))
    job = c.rodar({"configConciliacaoId": cfg})
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET fotografia=NULL")
    antes = c.exportar(job)
    with c.store.tx() as con:  # o que a regra tinha a mais, e o app antigo não via
        con.execute("INSERT INTO configs_conciliacao_keys (config_conciliacao_id, key_identifier, "
                    "keys_pair_id, ordem) VALUES (?, 'CHAVE_3', ?, -1)", (cfg, _par(c, "nota")))
    assert c.exportar(job) == antes


# ------------------------------------------------- exportação antiga e a regra de hoje
def _feita_antes_da_fotografia(c: Cenario, repetida: bool) -> tuple[int, int]:
    """(conciliação sem fotografia, a regra dela). Com `repetida`, o app antigo só viu a série."""
    chaves = [("CHAVE_3", "serie")] if repetida else [("CHAVE_1", "nota"), ("CHAVE_2", "serie")]
    *_x, cfg = _gravada(c, *chaves)
    job = c.rodar({"configConciliacaoId": cfg})
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET fotografia=NULL")
        if repetida:
            con.execute(
                "INSERT INTO configs_conciliacao_keys (config_conciliacao_id, key_identifier, "
                "keys_pair_id, ordem) VALUES (?, 'CHAVE_3', ?, -1)", (cfg, _par(c, "nota")))
    return job, cfg


def _mexer(c: Cenario, cfg: int, mexida: str) -> None:
    regra = c.configs.get_conciliacao(cfg)
    assert regra
    chaves = regra["keys"]
    novas = {
        "renomear": chaves,
        "acrescentar": [*chaves, {"key_identifier": "CHAVE_9", "ordem": 9,
                                  "keys_pair_id": _par(c, "valor")}],
        "tirar": chaves[:1],
        "reordenar": [{**k, "ordem": -i} for i, k in enumerate(chaves)],
        "repetir": [{**k, "key_identifier": "CHAVE_7"} for k in [*chaves, chaves[0]]],
    }
    if mexida == "perder":  # como uma versão anterior excluía, sem nada gravado no lugar
        with c.store.tx() as con:
            con.execute("DELETE FROM keys_definitions")
            con.execute("UPDATE configs_conciliacao SET chaves_contabil='{}', chaves_fiscal='{}'")
        return
    c.configs.update_conciliacao(cfg, {**regra, "nome": "outro", "keys": novas[mexida]})


@pytest.mark.parametrize("repetida", [False, True])
@pytest.mark.parametrize(
    "mexida", ["renomear", "acrescentar", "tirar", "reordenar", "repetir", "perder"])
def test_exportacao_antiga_nao_muda_quando_a_regra_muda(
    c: Cenario, mexida: str, repetida: bool
) -> None:
    job, cfg = _feita_antes_da_fotografia(c, repetida)
    antes = c.exportar(job)
    _mexer(c, cfg, mexida)
    assert c.exportar(job) == antes


def test_exportacao_antiga_nao_ganha_coluna_de_chave_que_o_app_nao_viu(c: Cenario) -> None:
    """O Comparativo põe B sob A pelas chaves: a que o app antigo não via continua de fora."""
    a = c.base("CONTABIL", [["Nota", "Valor", "Serie"], [1, 10, "x"]])
    b = c.base("FISCAL", [["Nota", "Valor", "Ramo"], [1, 10, "x"]])
    nota = _par(c, "nota")
    serie, ramo = (c.configs._keys.create_key(
        nome=col, base_tipo=t, base_subtipo="x", columns=[col])["id"]
        for t, col in (("CONTABIL", "serie"), ("FISCAL", "ramo")))
    cfg = c.configs.create_conciliacao_from_body({
        "nome": "antiga", "base_contabil_id": a, "base_fiscal_id": b,
        "keys": [{"key_identifier": "CHAVE_3", "keys_pair_id": nota}],
        "coluna_conciliacao_contabil": "valor", "coluna_conciliacao_fiscal": "valor"})["id"]
    job = c.rodar({"configConciliacaoId": cfg})
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET fotografia=NULL")
    antes = c.exportar(job)
    with c.store.tx() as con:
        con.execute(
            "INSERT INTO configs_conciliacao_keys (config_conciliacao_id, key_identifier, "
            "contabil_key_id, fiscal_key_id, ordem) VALUES (?, 'CHAVE_3', ?, ?, -1)",
            (cfg, serie, ramo))
    assert c.exportar(job) == antes


# ------------------------------------------------------ uma leitura, uma versão da regra
def _com_chave_perdida(pasta: Any) -> tuple[Cenario, int, dict[str, Any], dict[str, Any]]:
    """(cenário, regra, o que a janela A salva: só o nome, o que a B salva: mais uma chave).

    A regra tem a CHAVE_2 na nota e a CHAVE_3 excluída por uma versão anterior, com a série
    gravada. A chave nova repete o identificador, como a tela em uso faz, e todos são refeitos.
    """
    c = Cenario(pasta)
    *_x, cfg = _gravada(c, ("CHAVE_2", "nota"), ("CHAVE_3", "serie"))
    perdida = c.configs.get_conciliacao(cfg)["keys"][1]["keys_pair"]  # type: ignore[index]
    with c.store.tx() as con:
        con.execute("DELETE FROM keys_definitions WHERE id IN (?,?)",
                    (perdida["contabil_key_id"], perdida["fiscal_key_id"]))
    regra = c.configs.get_conciliacao(cfg)
    assert regra
    nova = {"key_identifier": "CHAVE_3", "keys_pair_id": _par(c, "valor"), "ordem": 9}
    return (c, cfg, {**regra, "nome": "A"},
            {**regra, "nome": "B", "keys": [*regra["keys"], nova],
             "limite_diferenca_imaterial": 1.0})


V1 = ([("CHAVE_2", ["nota"]), ("CHAVE_3", ["serie"])], 0.0)
V2 = ([("CHAVE_1", ["nota"]), ("CHAVE_2", ["serie"]), ("CHAVE_3", ["valor"])], 1.0)


def _colunas_gravadas(c: Cenario, cfg: int) -> list[list[str]]:
    """Na ordem de prioridade, as colunas gravadas de cada chave."""
    ids, a, b = _no_banco(c, cfg)
    assert json.loads(a) == json.loads(b)
    return [json.loads(a)[i] for i in ids]


def test_duas_edicoes_nao_trocam_as_colunas_de_uma_chave(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    def montar(pasta):  # type: ignore[no-untyped-def]
        c, cfg, a, b = _com_chave_perdida(pasta)

        def conferir(saida: Any) -> None:
            assert not isinstance(saida, Exception), repr(saida)
            gravadas = _colunas_gravadas(c, cfg)
            # A chave perdida fica com a série dela ou sem nada: nunca com a coluna de outra.
            assert gravadas[0] == ["nota"] and gravadas[1] in ([], ["serie"]), gravadas
            assert gravadas[2:] in ([], [["valor"]]), gravadas

        return (c, lambda: c.configs.update_conciliacao(cfg, a),
                lambda: c.configs.update_conciliacao(cfg, b), conferir)

    em_cada_passo(tmp_path, monkeypatch, montar)


def test_quem_abre_a_regra_ve_uma_versao_so(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    def montar(pasta):  # type: ignore[no-untyped-def]
        c, cfg, _a, b = _com_chave_perdida(pasta)
        vista: dict[str, Any] = {}

        def abrir() -> None:
            vista.update(c.configs.get_conciliacao(cfg))  # type: ignore[arg-type]

        def conferir(_saida: Any) -> None:
            chaves = list(vista["chaves_contabil"].items())
            assert (chaves, vista["limite_diferenca_imaterial"]) in (V1, V2)
            assert [k["key_identifier"] for k in vista["keys"]] == [i for i, _ in chaves]

        return c, abrir, lambda: c.configs.update_conciliacao(cfg, b), conferir

    em_cada_passo(tmp_path, monkeypatch, montar)


def test_editar_enquanto_a_rodada_comeca(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    def montar(pasta):  # type: ignore[no-untyped-def]
        c, cfg, _a, b = _com_chave_perdida(pasta)
        job = c.concil.create_job({"configConciliacaoId": cfg})["id"]

        def rodar() -> None:
            assert process_pending_once(c.store, "jobs_conciliacao", c.concil.process)

        def conferir(saida: Any) -> None:
            assert not isinstance(saida, Exception), repr(saida)
            r = c.store.query_one("SELECT status, erro, fotografia FROM jobs_conciliacao "
                                  "WHERE id=?", (job,))
            assert r["status"] != "FAILED", r["erro"]
            foto = json.loads(r["fotografia"])
            assert ([(k["id"], k["a"]) for k in foto["chaves"]], foto["limite"]) in (V1, V2)

        return c, rodar, lambda: c.configs.update_conciliacao(cfg, b), conferir

    em_cada_passo(tmp_path, monkeypatch, montar, ler_com_trava=True)


def test_identificador_que_so_muda_a_caixa_e_repetido(c: Cenario) -> None:
    *_x, cfg = _gravada(c, ("CHAVE_1", "nota"), ("chave_1", "serie"))
    assert _lidas(c, cfg) == [("CHAVE_1", ["nota"]), ("CHAVE_2", ["serie"])]


def test_editar_chave_muda_proxima_conciliacao_e_nao_o_job_antigo(c: Cenario) -> None:
    _a, _b, ka, kb, cfg = _com_par(c)
    antigo = c.rodar({"configConciliacaoId": cfg["id"], "nome": "antigo"})
    antes = c.exportar(antigo)
    for k in (ka, kb):
        c.configs._keys.update_key(k["id"], {"columns": ["nota", "serie"]})
    novo = c.rodar({"configConciliacaoId": cfg["id"], "nome": "novo"})
    assert c.situacao(novo)["A"][0][0] == "03_Não Encontrado"
    assert c.linhas(novo)[0]["CHAVE_1"] == "1_X"
    assert c.exportar(antigo) == antes
    assert c.configs.get_conciliacao(cfg["id"])["chaves_contabil"] == {"CHAVE_1": ["nota", "serie"]}  # type: ignore[index]


def test_ordem_da_tela_e_a_do_motor(c: Cenario) -> None:
    *_x, ka, kb, _cfg = _com_par(c)
    chave = {"contabil_key_id": ka["id"], "fiscal_key_id": kb["id"]}
    cfg = c.configs.create_conciliacao_from_body({"nome": "o", "keys": [
        {"key_identifier": "CHAVE_1", "ordem": 2, **chave}, {"key_identifier": "CHAVE_2", "ordem": 1, **chave}]})
    assert list(cfg["chaves_contabil"]) == ["CHAVE_2", "CHAVE_1"]


def test_excluir_chave_em_uso_e_recusado(c: Cenario) -> None:
    _a, _b, ka, _kb, cfg = _com_par(c)
    cliente = TestClient(create_app(store=c.store, data=c.data))
    par = cfg["keys"][0]["keys_pair_id"]
    for url in (f"/api/keys/{ka['id']}", f"/api/keys-pairs/{par}"):
        r = cliente.delete(url)
        assert r.status_code == 409
        assert 'configuração "Entradas"' in r.json()["error"]
    c.configs.delete_conciliacao(cfg["id"])
    assert cliente.delete(f"/api/keys-pairs/{par}").status_code == 204
