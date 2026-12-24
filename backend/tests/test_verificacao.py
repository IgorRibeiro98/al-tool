"""Erros de configuração aparecem antes de rodar, e o motor usa o que a tela mostra."""

from __future__ import annotations

from typing import Any

import pytest
from cenario import Cenario
from fastapi.testclient import TestClient

from altool.api.app import create_app
from altool.services.jobs import process_pending_once
from altool.services.verificacao import ColunasAusentes, verificar_colunas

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
