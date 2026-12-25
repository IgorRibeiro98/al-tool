"""A conciliação usa em cada base o nome que a coluna da regra tem nela."""

from __future__ import annotations

import json
from typing import Any

import pytest
from meses import LINHAS_A, LINHAS_B, Meses

from altool.services import colunas_valor
from altool.services.nomes_de_coluna import esquecer
from altool.services.verificacao import ColunasAusentes


@pytest.fixture
def m(tmp_path) -> Meses:  # type: ignore[no-untyped-def]
    return _confirmado(Meses(tmp_path))


def _confirmado(m: Meses) -> Meses:
    m.confirmar(m.a2, m.b2, m.a2, Meses.CERTAS_A)
    m.confirmar(m.a2, m.b2, m.b2, Meses.CERTAS_B)
    return m


def _foto(m: Meses, job: int) -> dict[str, Any]:
    return json.loads(m.store.query_one(  # type: ignore[index]
        "SELECT fotografia FROM jobs_conciliacao WHERE id=?", (job,))["fotografia"])


def _valores(m: Meses, tabela: str, coluna: str) -> list[float | None]:
    with m.data.use() as con:
        return [r[0] and float(r[0]) for r in con.execute(
            f'SELECT "{coluna}" FROM "{tabela}" ORDER BY rowid').fetchall()]


def _colunas(m: Meses, base: int) -> dict[str, dict[str, Any]]:
    return {c["sqlite_name"]: c for c in m.bases.get_columns(base)}


def _base(m: Meses, base: int) -> dict[str, Any]:
    return dict(m.store.query_one(  # type: ignore[arg-type]
        "SELECT versao, tabela_sqlite, coluna_valor FROM bases WHERE id=?", (base,)))


def _resultado(m: Meses, job: int) -> list[dict[str, Any]]:
    """As linhas; dos dados de cada uma, só os valores, na ordem: os nomes das colunas mudam."""
    return [{**linha, **{k: list(json.loads(linha[k] or "{}").values())
                         for k in ("a_values", "b_values")}} for linha in m.linhas(job)]


# ----------------------------------------------------------------------- os nomes da base
def test_reconhecida_sem_confirmar_e_coluna_que_falta(tmp_path) -> None:  # type: ignore[no-untyped-def]
    m = Meses(tmp_path)  # nada confirmado
    with pytest.raises(ColunasAusentes) as e:
        m.concil.create_job(m.corpo(m.a1, m.b2))
    assert {f["coluna"] for f in e.value.faltas} == {"NumeroNF", "Periodo", "VL_ICMS_ST", "SIT_NF"}


def test_a_fotografia_sai_com_os_nomes_da_base(m: Meses) -> None:
    job = m.rodar(m.corpo(m.a2, m.b2))
    foto = _foto(m, job)
    assert (foto["chaves"][0]["a"], foto["chaves"][0]["b"]) == (
        ["n_mero_nf", "per_odo"], ["n_mero_nf", "per_odo"])
    assert (foto["valor_a"], foto["valor_b"]) == ("valor", "valor_do_icms_st")
    assert foto["estorno"] == {"col_a": "estorno_c_", "col_b": "n_mero_nf", "col_soma": "valor"}
    assert foto["cancelamento"]["coluna"] == "indicador"
    assert foto["mapeamentos"] == [["hist_rico", "obs_"]]  # reconhecido, sem perguntar
    assert {"lado": "b", "coluna": "vl_icms_st", "titulo": "VL_ICMS_ST", "usada": "valor_do_icms_st",
            "tituloUsada": "Valor do ICMS ST"} in foto["nomes"]
    assert [(n["lado"], n["coluna"], n["usada"]) for n in foto["nomes"]] == [
        ("a", "numeronf", "n_mero_nf"), ("a", "periodo", "per_odo"),
        ("a", "historico", "hist_rico"),
        ("b", "numeronf", "n_mero_nf"), ("b", "periodo", "per_odo"),
        ("b", "vl_icms_st", "valor_do_icms_st"), ("b", "sit_nf", "indicador"),
        ("b", "obs", "obs_")]
    assert m.concil.get_with_metrics(job)["job"]["nomes"] == foto["nomes"]  # type: ignore[index]


def test_o_resultado_e_o_do_mes_da_regra(m: Meses) -> None:
    jan, fev = m.rodar(m.corpo(m.a1, m.b1)), m.rodar(m.corpo(m.a2, m.b2))
    assert _resultado(m, fev) == _resultado(m, jan)
    assert m.situacao(fev)["B"][0][0] == "01_Conciliado"


def test_sem_nome_trocado_nada_muda(tmp_path) -> None:  # type: ignore[no-untyped-def]
    m = Meses(tmp_path)
    job = m.rodar(m.corpo(m.a1, m.b1))
    foto = _foto(m, job)
    assert foto["nomes"] == [] == m.concil.get_with_metrics(job)["job"]["nomes"]  # type: ignore[index]
    # Só o que `garantir` sempre criou, numa versão só.
    assert set(_colunas(m, m.a1)) == {
        "numeronf", "periodo", "valor", "estorno_c_", "historico", "abs_valor", "inverter_a_valor"}
    bases = _base(m, m.a1), _base(m, m.b1)
    de_novo = m.rodar(m.corpo(m.a1, m.b1))
    assert (_foto(m, de_novo), (_base(m, m.a1), _base(m, m.b1))) == (foto, bases)


def test_fotografia_de_antes_nao_tem_nomes(m: Meses) -> None:
    job = m.rodar(m.corpo(m.a2, m.b2))
    antiga = {k: v for k, v in _foto(m, job).items() if k != "nomes"}
    for gravada in (json.dumps(antiga), None, "{"):
        with m.store.tx() as tx:
            tx.execute("UPDATE jobs_conciliacao SET fotografia=? WHERE id=?", (gravada, job))
        assert m.concil.get_with_metrics(job)["job"]["nomes"] == []  # type: ignore[index]


def test_a_b_sem_colunas_na_chave_usa_as_da_a_com_os_nomes_dela(m: Meses) -> None:
    regra = m.configs.create_conciliacao(
        nome="antiga", base_contabil_id=m.a1, base_fiscal_id=m.b1,
        chaves_contabil={"CHAVE_1": ["numeronf"]}, chaves_fiscal={},
        coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="vl_icms_st")["id"]
    so_ela: dict[str, Any] = {"configConciliacaoId": regra, "etapas": ["conciliacao"]}
    # Hoje a regra assim é recusada antes; a fotografia não pode depender disso.
    job = {**m.concil.ler_pedido(m.corpo(m.a1, m.b2, **so_ela)), "id": 0}
    bases = m.concil._fotos.bases(job)
    m.concil.nomes.confirmar(job, bases, [
        {"baseId": m.b2, "coluna": "numeronf", "usar": "n_mero_nf"}])
    nomes = m.concil.nomes.traduzir(job, bases).nomes
    foto = m.concil._fotos.montar(job, bases, nomes=nomes)
    assert (foto["chaves"][0]["a"], foto["chaves"][0]["b"]) == (["numeronf"], ["n_mero_nf"])


def test_o_segundo_mes_e_igual_ao_primeiro(tmp_path) -> None:  # type: ignore[no-untyped-def]
    """A coluna da chave era dinheiro na regra: compara como número também depois de "Ler de novo"."""
    m = Meses(tmp_path)
    linhas_a = [["1", "jan", "100,50", "", "venda"]]
    a = m.mes("CONTABIL", Meses.A1, "02/2030", linhas_a)
    b = m.mes("FISCAL", Meses.B2, "02/2030", [LINHAS_B[0]])
    m.marcar_monetaria(m.a1, "valor")
    m.marcar_monetaria(m.b1, "vl_icms_st")
    regra = m.configs.create_conciliacao(
        nome="pelo valor", base_contabil_id=m.a1, base_fiscal_id=m.b1,
        chaves_contabil={"CHAVE_1": ["valor"]}, chaves_fiscal={"CHAVE_1": ["vl_icms_st"]},
        coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="vl_icms_st")["id"]
    so_ela: dict[str, Any] = {"configConciliacaoId": regra, "etapas": ["conciliacao"]}
    m.confirmar(a, b, b, {"vl_icms_st": "valor_do_icms_st"}, **so_ela)
    marco = m.mes("FISCAL", Meses.B2, "03/2030", [LINHAS_B[0]])
    # Com outra coluna de valor em cada uma, a marca não vem de `garantir`.
    for base in (a, b, marco):
        m.bases.definir_coluna_valor(base, "n_mero_nf" if base != a else "numeronf")

    def conferir(da_b: int) -> None:
        job = m.rodar(m.corpo(a, da_b, **so_ela))
        assert _foto(m, job)["chaves"][0]["valores"] == [True]
        assert m.situacao(job)["A"] == [("01_Conciliado", "Conciliado")]
        assert _colunas(m, da_b)["valor_do_icms_st"]["is_monetary"] == 1

    conferir(b)
    versao = _base(m, b)["versao"]
    conferir(b)
    assert _base(m, b)["versao"] == versao  # já estava marcada
    m.ingerir(b)
    assert not _colunas(m, b)["valor_do_icms_st"]["is_monetary"]
    conferir(b)
    conferir(marco)


def test_nome_removido_com_a_conciliacao_na_fila(m: Meses) -> None:
    m.concil.create_job(m.corpo(m.a2, m.b2))
    for n in m.configs.get_conciliacao(m.regra)["outrosNomes"]:  # type: ignore[index]
        esquecer(m.store, n["id"])
    with pytest.raises(AssertionError, match=r'A coluna "VL_ICMS_ST" \(valor\) não existe na base'):
        m._rodar("jobs_conciliacao", m.concil.process)


@pytest.mark.parametrize("etapa", ["estorno", "cancelamento"])
def test_etapa_isolada_tambem_traduz(m: Meses, etapa: str) -> None:
    jan = m.rodar(m.corpo(m.a1, m.b1, etapas=[etapa]))
    fev = m.rodar(m.corpo(m.a2, m.b2, etapas=[etapa]))
    assert m.situacao(fev) == m.situacao(jan)
    assert len({s for lado in m.situacao(jan).values() for s in lado}) > 1  # a etapa fez algo
    foto = _foto(m, fev)
    assert {n["coluna"] for n in foto["nomes"]} == (
        {"numeronf"} if etapa == "estorno" else {"sit_nf"})


# ----------------------------------------------------------------------- várias bases
def test_bases_com_nomes_diferentes_nao_se_juntam(m: Meses) -> None:
    with pytest.raises(ValueError, match="Concilie uma de cada vez"):
        m.concil.create_job(m.corpo(m.a1, [m.b1, m.b2]))


def test_bases_com_os_mesmos_nomes_se_juntam(tmp_path) -> None:  # type: ignore[no-untyped-def]
    m = _confirmado(Meses(tmp_path, valor=("abs_valor", "abs_vl_icms_st")))
    b3 = m.mes("FISCAL", Meses.B2, "03/2030", [["2", "jan", -5, "N", "ajuste"]])
    m.bases.definir_coluna_valor(b3, "n_mero_nf")  # numa é `garantir` que cria; na outra, não
    foto = _foto(m, m.rodar(m.corpo(m.a2, [m.b2, b3])))
    assert foto["valor_b"] == "abs_valor_do_icms_st"
    assert _valores(m, foto["base_b"]["tabela"], foto["valor_b"]) == [100.5, 45.25, 70.1, 5]


def test_a_derivada_com_nomes_diferentes_nas_bases_nao_se_junta(tmp_path) -> None:  # type: ignore[no-untyped-def]
    m = _confirmado(Meses(tmp_path, valor=("abs_valor", "abs_vl_icms_st")))
    # A planilha já tem uma coluna com o nome previsto: ali a cópia fica com outro.
    ocupado = m.mes("FISCAL", [*Meses.B2, "abs valor do icms st"], "03/2030",
                    [["2", "jan", -5, "N", "ajuste", "7"]])
    m.concil.create_job(m.corpo(m.a2, [m.b2, ocupado]))
    with pytest.raises(AssertionError, match="abs_valor_do_icms_st e abs_valor_do_icms_st_2. "
                                             "Concilie uma de cada vez."):
        m._rodar("jobs_conciliacao", m.concil.process)
    # Agora que os nomes existem, a recusa vem antes.
    with pytest.raises(ValueError, match="Concilie uma de cada vez"):
        m.concil.create_job(m.corpo(m.a2, [m.b2, ocupado]))
    with m.store.tx() as tx:  # `_rodar` reclama de qualquer uma que tenha falhado
        tx.execute("DELETE FROM jobs_conciliacao WHERE status='FAILED'")
    # Sozinha, ela roda, com a coluna certa.
    foto = _foto(m, m.rodar(m.corpo(m.a2, ocupado)))
    assert foto["valor_b"] == "abs_valor_do_icms_st_2"
    assert _valores(m, foto["base_b"]["tabela"], foto["valor_b"]) == [5]


# ----------------------------------------------------------------------- mapeamento
def test_mapeamento_que_nao_se_acha_vira_aviso(m: Meses) -> None:
    b = m.mes("FISCAL", Meses.B2[:4], "03/2030", [x[:4] for x in LINHAS_B])
    job = m.rodar(m.corpo(m.a2, b))
    [aviso] = [x for x in m.avisos(job) if x["codigo"] == "MAPEAMENTO_PARCIAL"]
    foto = _foto(m, job)
    assert foto["mapeamentos"] == []
    assert "obs" not in {n["coluna"] for n in foto["nomes"]}


def _mapear(m: Meses, *pares: tuple[str, str]) -> int:
    return int(m.configs.create_mapeamento(
        nome="Outro", base_contabil_id=m.a1, base_fiscal_id=m.b1,
        mapeamentos=[{"coluna_contabil": a, "coluna_fiscal": b} for a, b in pares])["id"])


def test_o_mapeamento_nao_confirma_a_coluna_da_regra(tmp_path) -> None:  # type: ignore[no-untyped-def]
    m = Meses(tmp_path)  # "Período" é reconhecida, e ninguém confirmou
    with pytest.raises(ColunasAusentes) as e:
        m.concil.create_job(m.corpo(
            m.a2, m.b1, configMapeamentoId=_mapear(m, ("periodo", "periodo"))))
    assert {f["coluna"] for f in e.value.faltas} == {"NumeroNF", "Periodo"}


def test_o_mapeamento_usa_o_nome_confirmado_para_a_regra(m: Meses) -> None:
    mapa = _mapear(m, ("valor", "vl_icms_st"), ("historico", "obs"))
    foto = _foto(m, m.rodar(m.corpo(m.a2, m.b2, configMapeamentoId=mapa)))
    assert foto["mapeamentos"] == [["valor", "valor_do_icms_st"], ["hist_rico", "obs_"]]
    assert len(foto["nomes"]) == 8  # cada coluna aparece uma vez


def test_duas_do_mapeamento_nao_caem_na_mesma_coluna(tmp_path) -> None:  # type: ignore[no-untyped-def]
    m = Meses(tmp_path)
    b1 = m.mes("FISCAL", [*Meses.B1, "Obs."], "03/2030", [[*x, "y"] for x in LINHAS_B])
    m.b1, antes = b1, m.b1
    mapa = _mapear(m, ("historico", "obs"), ("historico", "obs_"))
    foto = _foto(m, m.rodar(m.corpo(m.a1, antes, configMapeamentoId=mapa)))
    assert (foto["mapeamentos"], foto["nomes"]) == ([["historico", "obs"]], [])


# ----------------------------------------------------------------------- ABS e Inverter
A3 = ["Número NF", "Período", "Montante", "Estorno c/", "Histórico"]
CERTAS_A3 = {**Meses.CERTAS_A, "valor": "montante"}


@pytest.mark.parametrize("com_outra", [False, True])
@pytest.mark.parametrize("valor,manuais,usadas", [
    (("abs_valor", "abs_vl_icms_st"), False, ("abs_montante", "abs_valor_do_icms_st")),
    (("inverter_a_valor", "inverter_vl_icms_st"), False,
     ("inverter_a_montante", "inverter_valor_do_icms_st")),
    (("inverter_valor", "inverter_vl_icms_st"), True,
     ("inverter_montante", "inverter_valor_do_icms_st")),
    (("abs_valor", "vl_icms_st"), True, ("abs_montante", "valor_do_icms_st")),
])
def test_a_derivada_tem_os_mesmos_valores_do_mes_da_regra(  # type: ignore[no-untyped-def]
    tmp_path, valor: tuple[str, str], manuais: bool, usadas: tuple[str, str], com_outra: bool,
) -> None:
    m = Meses(tmp_path, valor=valor)
    for base, coluna in ((m.a1, "valor"), (m.b1, "vl_icms_st")):
        if manuais:
            for op in ("ABS", "INVERTER"):
                colunas_valor.criar_manual(m.store, m.data, base, coluna, op)
        else:
            m.bases.definir_coluna_valor(base, coluna)
    b = m.mes("FISCAL", Meses.B2, "03/2030", [
        [*x[:2], -x[2], *x[3:]] for x in LINHAS_B])  # negativos: ABS e Inverter diferem da fonte
    b_jan = m.mes("FISCAL", Meses.B1, "03/2030", [[*x[:2], -x[2], *x[3:]] for x in LINHAS_B])
    a = m.mes("CONTABIL", A3, "03/2030")
    m.confirmar(a, b, a, CERTAS_A3)
    m.confirmar(a, b, b, Meses.CERTAS_B)
    if com_outra:
        m.bases.definir_coluna_valor(a, "n_mero_nf")
        m.bases.definir_coluna_valor(b, "n_mero_nf")
        if usadas[0] == "inverter_a_montante":  # mantém o sinal: serve a própria fonte
            usadas = ("montante", usadas[1])
    if manuais:
        for op in ("ABS", "INVERTER"):
            colunas_valor.criar_manual(m.store, m.data, b_jan, "vl_icms_st", op)
    jan, mar = m.rodar(m.corpo(m.a1, b_jan)), m.rodar(m.corpo(a, b))
    foto, antes = _foto(m, mar), _foto(m, jan)
    assert (foto["valor_a"], foto["valor_b"]) == usadas
    for lado in "ab":
        assert _valores(m, foto[f"base_{lado}"]["tabela"], foto[f"valor_{lado}"]) == _valores(
            m, antes[f"base_{lado}"]["tabela"], antes[f"valor_{lado}"])
    sinal = {"abs_": [100.5, 50.25, 30.1, 30.1], "inve": [100.5, 50.25, 30.1, -30.1]}[valor[0][:4]]
    assert _valores(m, foto["base_a"]["tabela"], foto["valor_a"]) == (
        [-x for x in sinal] if valor[0] == "inverter_valor" else sinal)
    assert _resultado(m, mar) == _resultado(m, jan)
    assert _colunas(m, a)[foto["valor_a"]]["is_monetary"]
    # Rodar de novo não cria nem muda nada.
    bases = _base(m, a), _base(m, b)
    assert _foto(m, m.rodar(m.corpo(a, b))) == foto
    assert (_base(m, a), _base(m, b)) == bases


def test_derivada_com_a_base_ja_tendo_outra_coluna_de_valor(tmp_path) -> None:  # type: ignore[no-untyped-def]
    m = _confirmado(Meses(tmp_path, valor=("abs_valor", "abs_vl_icms_st")))
    b = m.mes("FISCAL", [*Meses.B2, "Frete"], "03/2030",
              [[*x[:2], -x[2], *x[3:], 7.5] for x in LINHAS_B])
    m.bases.definir_coluna_valor(b, "frete")
    foto = _foto(m, m.rodar(m.corpo(m.a2, b)))
    assert foto["valor_b"] == "abs_valor_do_icms_st"
    assert _valores(m, foto["base_b"]["tabela"], foto["valor_b"]) == [100.5, 45.25, 70.1]
    assert (_base(m, b)["coluna_valor"], _colunas(m, b)["abs_frete"]["derivada"]) == ("frete", "ABS")
    [troca] = [n for n in foto["nomes"] if n["coluna"] == "abs_vl_icms_st"]
    assert troca == {"lado": "b", "coluna": "abs_vl_icms_st", "titulo": "VL_ICMS_ST",
                     "usada": "abs_valor_do_icms_st", "tituloUsada": "Valor do ICMS ST"}


def test_a_fonte_com_o_nome_da_regra_cria_a_derivada_sem_anotar_troca(tmp_path) -> None:  # type: ignore[no-untyped-def]
    m = Meses(tmp_path, valor=("abs_valor", "vl_icms_st"))
    m.bases.definir_coluna_valor(m.a1, "valor")
    a = m.mes("CONTABIL", [*Meses.A1, "Frete"], "03/2030", [[*x, 7.5] for x in LINHAS_A])
    m.bases.definir_coluna_valor(a, "frete")
    foto = _foto(m, m.rodar(m.corpo(a, m.b1)))
    assert (foto["valor_a"], foto["nomes"]) == ("abs_valor", [])
    assert _valores(m, foto["base_a"]["tabela"], "abs_valor") == [100.5, 50.25, 30.1, 30.1]


def test_copia_velha_nao_e_usada_nem_regravada(tmp_path) -> None:  # type: ignore[no-untyped-def]
    m = _confirmado(Meses(tmp_path, valor=("abs_valor", "abs_vl_icms_st")))
    m.bases.definir_coluna_valor(m.b2, "n_mero_nf")
    colunas_valor.criar_manual(m.store, m.data, m.b2, "valor_do_icms_st", "ABS")
    with m.data.use() as con:
        con.execute(f'UPDATE "{_base(m, m.b2)["tabela_sqlite"]}" SET abs_valor_do_icms_st = 1')
    foto = _foto(m, m.rodar(m.corpo(m.a2, m.b2)))
    tabela = foto["base_b"]["tabela"]
    assert foto["valor_b"] == "abs_valor_do_icms_st_2"
    assert _valores(m, tabela, foto["valor_b"]) == [100.5, 45.25, 70.1]
    assert _valores(m, tabela, "abs_valor_do_icms_st") == [1, 1, 1]


# ----------------------------------------- `inverter_a_total`: de `total` ou de `a_total`?
TOTAIS = ["NumeroNF", "Periodo", "Total", "A Total", "Estorno c/"]
LINHAS_TOTAIS = [["1", "jan", 100.5, 7, ""], ["2", "jan", 50.25, 8, ""]]


def _regra_dos_totais(m: Meses, copia_antes: bool) -> dict[str, Any]:
    """Valor: a `Inverter` de `total`. Soma do estorno: a cópia, com o sinal trocado, de `a_total`."""
    base = m.mes("CONTABIL", TOTAIS, "01/2030", LINHAS_TOTAIS)
    if not copia_antes:
        m.bases.definir_coluna_valor(base, "total")
    copia, _ = colunas_valor.criar_manual(m.store, m.data, base, "a_total", "INVERTER")
    if copia_antes:
        m.bases.definir_coluna_valor(base, "total")
    [marcada] = [n for n, c in _colunas(m, base).items() if c["derivada"] == "INVERTER"]
    assert {marcada, copia} == {"inverter_a_total", "inverter_a_total_2"}
    assert (copia == "inverter_a_total") == copia_antes
    return {
        "configConciliacaoId": m.configs.create_conciliacao(
            nome="totais", base_contabil_id=base, base_fiscal_id=m.b1,
            chaves_contabil={"CHAVE_1": ["numeronf"]}, chaves_fiscal={"CHAVE_1": ["numeronf"]},
            coluna_conciliacao_contabil=marcada, coluna_conciliacao_fiscal="vl_icms_st")["id"],
        "configEstornoId": m.configs.create_estorno(
            nome="totais", base_id=base, coluna_a="estorno_c_", coluna_b="numeronf",
            coluna_soma=copia)["id"],
        "configMapeamentoId": None}


@pytest.mark.parametrize("copia_antes", [False, True])
@pytest.mark.parametrize("ja_tem", [None, "copia", "marcada"])
def test_o_nome_previsto_pode_ir_para_outra_coluna(  # type: ignore[no-untyped-def]
    tmp_path, copia_antes: bool, ja_tem: str | None,
) -> None:
    """O mesmo nome serve às duas: vale de onde a coluna saiu, e não o nome que ela tem na regra."""
    m = Meses(tmp_path)
    regras = _regra_dos_totais(m, copia_antes)
    a = m.mes("CONTABIL", TOTAIS, "02/2030", LINHAS_TOTAIS)
    if ja_tem == "copia":
        colunas_valor.criar_manual(m.store, m.data, a, "a_total", "INVERTER")
    elif ja_tem == "marcada":
        m.bases.definir_coluna_valor(a, "total")
    for _ in range(2):  # na segunda, as colunas que a primeira criou já existem
        foto = _foto(m, m.rodar(m.corpo(a, m.b1, **regras)))
        tabela, soma = foto["base_a"]["tabela"], foto["estorno"]["col_soma"]
        assert _valores(m, tabela, foto["valor_a"]) == [100.5, 50.25]
        assert _valores(m, tabela, soma) == [-7, -8]
        assert {foto["valor_a"], soma} == {"inverter_a_total", "inverter_a_total_2"}
        assert foto["nomes"] == []  # nenhuma coluna da planilha mudou de nome


@pytest.mark.parametrize("ja_tem", [False, True])
def test_regras_que_dao_o_mesmo_nome_a_colunas_diferentes(tmp_path, ja_tem: bool) -> None:  # type: ignore[no-untyped-def]
    """`inverter_a_total` é uma na regra de conciliação e outra na de estorno: nenhuma vale."""
    m = Meses(tmp_path)
    da_marcada, da_copia = _regra_dos_totais(m, False), _regra_dos_totais(m, True)
    corpo = {**da_marcada, "configEstornoId": da_copia["configEstornoId"]}
    a = m.mes("CONTABIL", TOTAIS, "02/2030", LINHAS_TOTAIS)
    if ja_tem:
        m.bases.definir_coluna_valor(a, "total")
    with pytest.raises(ColunasAusentes) as e:
        m.concil.create_job(m.corpo(a, m.b1, **corpo))
    [falta] = e.value.faltas
    assert (falta["baseId"], falta["regras"]) == (a, ["conciliacao", "estorno"])


def test_a_confirmada_vale_mais_que_a_que_o_app_criou_com_o_nome_da_regra(tmp_path) -> None:  # type: ignore[no-untyped-def]
    """`abs_total` veio da planilha na regra. Depois, o app cria a `ABS` de `total` com esse nome."""
    m = Meses(tmp_path)
    base = m.mes("CONTABIL", ["NumeroNF", "Total", "Abs Total"], "01/2030", [["1", -100.5, 9]])
    a = m.mes("CONTABIL", ["NumeroNF", "Total", "Absoluto"], "02/2030", [["1", -100.5, 9]])
    regra = m.configs.create_conciliacao(
        nome="r", base_contabil_id=base, base_fiscal_id=m.b1,
        chaves_contabil={"CHAVE_1": ["numeronf"], "CHAVE_2": ["abs_total"]},
        chaves_fiscal={"CHAVE_1": ["numeronf"], "CHAVE_2": ["vl_icms_st"]},
        coluna_conciliacao_contabil="total", coluna_conciliacao_fiscal="vl_icms_st")["id"]
    so_ela: dict[str, Any] = {"configConciliacaoId": regra, "etapas": ["conciliacao"]}
    m.confirmar(a, m.b1, a, {"abs_total": "absoluto"}, **so_ela)
    for _ in range(2):
        foto = _foto(m, m.rodar(m.corpo(a, m.b1, **so_ela)))
        assert "abs_total" in _colunas(m, a)
        assert foto["chaves"][1]["a"] == ["absoluto"]


def test_o_que_foi_previsto_e_nao_se_criou_falha(m: Meses, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    with m.store.tx() as tx:
        tx.execute("UPDATE configs_conciliacao SET coluna_conciliacao_fiscal='abs_vl_icms_st'")
    m.bases.definir_coluna_valor(m.b2, "n_mero_nf")
    monkeypatch.setattr(m.concil.nomes, "preparar", lambda *_: {})
    m.concil.create_job(m.corpo(m.a2, m.b2))
    with pytest.raises(AssertionError, match=r"\(valor\) não existe na base"):
        m._rodar("jobs_conciliacao", m.concil.process)


# ----------------------------------------------- várias bases: cada uma responde por si
# Outro layout, em que "Valor" não é o imposto. Com a "VL_ICMS_ST.", há duas possíveis.
SEM_O_IMPOSTO = ["NumeroNF", "Periodo", "Valor", "SIT_NF", "Loja", "Cidade", "UF"]
COM_O_IMPOSTO = [*SEM_O_IMPOSTO, "VL_ICMS_ST."]
B_VALOR = ["NumeroNF", "Periodo", "Valor", "SIT_NF", "Obs"]


def _duas_da_b(m: Meses, situacao: str) -> tuple[int, int]:
    """Uma com `vl_icms_st` -> `valor` confirmado, e outra em que ninguém confirmou nada."""
    b = m.mes("FISCAL", B_VALOR, "02/2030")
    outro = COM_O_IMPOSTO if situacao == "escolher" else SEM_O_IMPOSTO
    c = m.mes("FISCAL", outro, "03/2030", [
        ["2", "jan", 9999, "N", "x", "y", "z", 50.25][:len(outro)]])
    m.confirmar(m.a1, b, b, {"vl_icms_st": "valor"})
    assert m.situacoes(m.a1, [b, c]) == {
        b: {"vl_icms_st": "lembrada"}, c: {"vl_icms_st": situacao}}
    return b, c


@pytest.mark.parametrize("valor_b", ["vl_icms_st", "abs_vl_icms_st", "inverter_vl_icms_st"])
@pytest.mark.parametrize("situacao", ["reconhecida", "escolher"])
@pytest.mark.parametrize("trocar", [False, True])
def test_o_nome_de_uma_base_nao_vale_na_que_nao_confirmou(  # type: ignore[no-untyped-def]
    tmp_path, valor_b: str, situacao: str, trocar: bool,
) -> None:
    m = Meses(tmp_path, valor=("valor", valor_b))
    b, c = _duas_da_b(m, situacao)
    for do_lado in ([c, b] if trocar else [b, c], [c]):
        with pytest.raises(ColunasAusentes) as e:
            m.concil.create_job(m.corpo(m.a1, do_lado))
        [falta] = e.value.faltas
        assert (falta["baseId"], falta["base"]) == (c, "Livro de Entradas, 03/2030")
        assert falta["coluna"] == ("VL_ICMS_ST" if valor_b == "vl_icms_st" else valor_b)
    m.rodar(m.corpo(m.a1, b))


@pytest.mark.parametrize("valor_b", ["vl_icms_st", "abs_vl_icms_st"])
@pytest.mark.parametrize("trocar", [False, True])
def test_nome_removido_de_uma_so_das_bases_na_fila(tmp_path, valor_b: str, trocar: bool) -> None:  # type: ignore[no-untyped-def]
    m = Meses(tmp_path, valor=("valor", valor_b))
    b = m.mes("FISCAL", B_VALOR, "02/2030")
    # O mesmo nome interno, `valor`, com outro título: são dois nomes guardados.
    c = m.mes("FISCAL", [*SEM_O_IMPOSTO[:2], "VALOR", *SEM_O_IMPOSTO[3:]], "03/2030",
              [["2", "jan", 9999, "N", "x", "y", "z"]])
    for base in (b, c):
        m.confirmar(m.a1, base, base, {"vl_icms_st": "valor"})
    corpo = m.corpo(m.a1, [c, b] if trocar else [b, c])
    foto = _foto(m, m.rodar(corpo))
    assert foto["valor_b"] == valor_b.replace("vl_icms_st", "valor")
    m.concil.create_job(corpo)
    [id_] = [r["id"] for r in m.store.query_all(
        "SELECT id FROM nomes_de_coluna WHERE titulo='VALOR'")]
    esquecer(m.store, id_)
    titulo = r"VL_ICMS_ST" if valor_b == "vl_icms_st" else valor_b
    with pytest.raises(AssertionError, match=(
            rf'A coluna "{titulo}" \(valor\) não existe na base "Livro de Entradas, 03/2030"')):
        m._rodar("jobs_conciliacao", m.concil.process)


# ----------------------------------------------- a da regra veio da planilha
@pytest.mark.parametrize("titulo,situacao", [
    ("Absoluto", "escolher"), ("ABS. Total", "reconhecida")])
@pytest.mark.parametrize("ja_marcada", [False, True])
def test_a_do_app_nao_entra_no_lugar_da_que_veio_da_planilha(  # type: ignore[no-untyped-def]
    tmp_path, titulo: str, situacao: str, ja_marcada: bool,
) -> None:
    m = Meses(tmp_path)
    regra_a = m.mes("CONTABIL", ["NumeroNF", "Total", "Abs Total"], "01/2030", [["1", -100.5, 9]])
    a = m.mes("CONTABIL", ["NumeroNF", "Total", titulo], "02/2030", [["1", -100.5, 9]])
    so_ela = _pelo_abs_total(m, regra_a)
    if ja_marcada:
        m.bases.definir_coluna_valor(a, "total")
    [nome] = [n for n, c in _colunas(m, a).items() if c["excel_name"] == titulo]
    assert m.situacoes(a, m.b1, **so_ela) == {a: {"abs_total": situacao}}
    with pytest.raises(ColunasAusentes, match='A coluna "Abs Total"'):
        m.concil.create_job(m.corpo(a, m.b1, **so_ela))
    m.confirmar(a, m.b1, a, {"abs_total": nome}, **so_ela)
    for _ in range(2):
        foto = _foto(m, m.rodar(m.corpo(a, m.b1, **so_ela)))
        assert foto["valor_a"] == nome
        assert _valores(m, foto["base_a"]["tabela"], nome) == [9]


def _pelo_abs_total(m: Meses, base: int) -> dict[str, Any]:
    return {"etapas": ["conciliacao"], "configConciliacaoId": m.configs.create_conciliacao(
        nome="abs", base_contabil_id=base, base_fiscal_id=m.b1,
        chaves_contabil={"CHAVE_1": ["numeronf"]}, chaves_fiscal={"CHAVE_1": ["numeronf"]},
        coluna_conciliacao_contabil="abs_total", coluna_conciliacao_fiscal="vl_icms_st")["id"]}


def test_sem_certeza_de_que_veio_da_planilha_vale_a_do_app(tmp_path) -> None:  # type: ignore[no-untyped-def]
    """Título igual ao nome interno: pode ser a cópia de uma versão antiga, que não era anotada."""
    m = Meses(tmp_path)
    regra_a = m.mes("CONTABIL", ["NumeroNF", "Total", "abs_total"], "01/2030", [["1", -100.5, 9]])
    a = m.mes("CONTABIL", ["NumeroNF", "Total", "Loja"], "02/2030", [["1", -100.5, 9]])
    so_ela = _pelo_abs_total(m, regra_a)
    for _ in range(2):
        foto = _foto(m, m.rodar(m.corpo(a, m.b1, **so_ela)))
        assert foto["valor_a"] == "abs_total"
        assert _valores(m, foto["base_a"]["tabela"], "abs_total") == [100.5]
    assert m.situacoes(a, m.b1, **so_ela) == {}


def test_a_que_uma_atribuicao_trouxe_continua_valendo(tmp_path) -> None:  # type: ignore[no-untyped-def]
    m = Meses(tmp_path)
    a = m.mes("CONTABIL", ["NumeroNF", "Periodo", "Estorno c/", "Historico"], "03/2030",
              [["1", "jan", "", "x"]])
    with m.data.use() as con:
        con.execute(f'ALTER TABLE "{_base(m, a)["tabela_sqlite"]}" ADD COLUMN valor VARCHAR')
        con.execute(f'UPDATE "{_base(m, a)["tabela_sqlite"]}" SET valor = 100.5')
    with m.store.tx() as tx:  # como `atribuicoes` anota
        tx.execute("INSERT INTO base_columns (base_id, col_index, excel_name, sqlite_name, "
                   "is_monetary, do_app) VALUES (?, 9, 'valor', 'valor', 0, 1)", (a,))
    assert m.conferir(a, m.b1)["bases"] == []
    assert _foto(m, m.rodar(m.corpo(a, m.b1)))["valor_a"] == "valor"


# ----------------------------------------------- dinheiro
def test_a_fonte_na_chave_compara_como_no_mes_da_regra(tmp_path) -> None:  # type: ignore[no-untyped-def]
    """A cópia é sempre dinheiro; a fonte, que está na chave, não era."""
    m = Meses(tmp_path)
    m.bases.definir_coluna_valor(m.b1, "numeronf")
    m.bases.definir_coluna_valor(m.b2, "n_mero_nf")
    colunas_valor.criar_manual(m.store, m.data, m.b1, "vl_icms_st", "ABS")
    so_ela: dict[str, Any] = {
        "etapas": ["conciliacao"], "configConciliacaoId": m.configs.create_conciliacao(
            nome="r", base_contabil_id=m.a1, base_fiscal_id=m.b1,
            chaves_contabil={"CHAVE_1": ["historico"]}, chaves_fiscal={"CHAVE_1": ["vl_icms_st"]},
            coluna_conciliacao_contabil="valor",
            coluna_conciliacao_fiscal="abs_vl_icms_st")["id"]}
    m.confirmar(m.a1, m.b2, m.b2, {"vl_icms_st": "valor_do_icms_st"}, **so_ela)
    for b in (m.b1, m.b2):
        foto = _foto(m, m.rodar(m.corpo(m.a1, b, **so_ela)))
        assert foto["chaves"][0]["valores"] == [False]
        assert _colunas(m, b)[foto["valor_b"]]["is_monetary"]


# ----------------------------------------------- coluna sem título: vale o lugar dela na planilha
DUAS_SEM_TITULO = ["Número NF", "Período", "", "", "Indicador", "Obs."]
UMA_SEM_TITULO = ["Número NF", "Período", "Loja", "", "Indicador", "Obs."]
CERTAS_SEM_O_VALOR = {c: usar for c, usar in Meses.CERTAS_B.items() if c != "vl_icms_st"}


def _sem_titulo(m: Meses, cabecalho: list[str], periodo: str, *, da_coluna_b: bool = False) -> int:
    """O valor é a quarta coluna, e a terceira, também sem título em `DUAS_SEM_TITULO`, tem 9999.

    `da_coluna_b`: a tabela começa na coluna B da planilha, e `col_3` passa a ser a terceira.
    """
    linhas = [cabecalho, *([*x[:2], 9999, *x[2:]] for x in LINHAS_B)]
    if not da_coluna_b:
        return m.base("FISCAL", linhas, nome="Livro de Entradas", periodo=periodo)
    return m.base("FISCAL", [["", *x] for x in linhas], nome="Livro de Entradas", periodo=periodo,
                  header_coluna_inicial=2)


def _com_o_valor_sem_titulo(tmp_path, cabecalho: list[str], valor_b: str = "vl_icms_st") -> Meses:  # type: ignore[no-untyped-def]
    m = Meses(tmp_path, valor=("valor", valor_b))
    fev = _sem_titulo(m, cabecalho, "02/2030")
    m.confirmar(m.a1, fev, fev, {**CERTAS_SEM_O_VALOR, "vl_icms_st": "col_3"})
    return m


@pytest.mark.parametrize("valor_b", ["vl_icms_st", "abs_vl_icms_st"])
@pytest.mark.parametrize("cabecalho", [DUAS_SEM_TITULO, UMA_SEM_TITULO])
@pytest.mark.parametrize("da_coluna_b,nome", [(False, "col_3"), (True, "col_4")])
def test_a_sem_titulo_lembrada_e_a_do_mesmo_lugar(  # type: ignore[no-untyped-def]
    tmp_path, cabecalho: list[str], da_coluna_b: bool, nome: str, valor_b: str,
) -> None:
    m = _com_o_valor_sem_titulo(tmp_path, cabecalho, valor_b)
    mar = _sem_titulo(m, cabecalho, "03/2030", da_coluna_b=da_coluna_b)
    [base] = m.conferir(m.a1, mar)["bases"]
    [valor] = [c for c in base["colunas"] if c["coluna"] == "vl_icms_st"]
    assert (valor["situacao"], valor["usar"]) == ("lembrada", nome)
    job = m.rodar(m.corpo(m.a1, mar))
    foto = _foto(m, job)
    assert foto["valor_b"] == valor_b.replace("vl_icms_st", nome)
    assert _valores(m, foto["base_b"]["tabela"], foto["valor_b"]) == [100.5, 45.25, 70.1]
    assert m.situacao(job)["B"][0] == ("01_Conciliado", "Conciliado")


@pytest.mark.parametrize("cabecalho", [
    ["Número NF", "", "Período", "", "Indicador", "Obs."],  # uma delas mudou de lugar
    ["Número NF", "Período", "", "Loja", "Indicador", "Obs."],  # no lugar da certa há outra
    ["Loja", *DUAS_SEM_TITULO],  # uma a mais empurra as duas
])
def test_a_sem_titulo_em_outra_planilha_e_perguntada(tmp_path, cabecalho: list[str]) -> None:  # type: ignore[no-untyped-def]
    m = _com_o_valor_sem_titulo(tmp_path, DUAS_SEM_TITULO)
    linhas = [["x"] * (len(cabecalho) - 4) + [100.5, "N", "ok", "y"]]
    mar = m.mes("FISCAL", cabecalho, "03/2030", linhas)
    assert m.situacoes(m.a1, mar)[mar]["vl_icms_st"] == "escolher"
    with pytest.raises(ColunasAusentes) as e:
        m.concil.create_job(m.corpo(m.a1, mar))
    assert "VL_ICMS_ST" in {f["coluna"] for f in e.value.faltas}


def test_a_de_titulo_repetido_lembrada_e_a_do_mesmo_lugar(tmp_path) -> None:  # type: ignore[no-untyped-def]
    """Com "Valor" duas vezes, os nomes não dependem de onde a tabela começa."""
    cabecalho = ["Número NF", "Período", "Valor", "Valor", "Indicador", "Obs."]
    m = Meses(tmp_path)
    fev = _sem_titulo(m, cabecalho, "02/2030")
    m.confirmar(m.a1, fev, fev, {**CERTAS_SEM_O_VALOR, "vl_icms_st": "valor_2"})
    foto = _foto(m, m.rodar(m.corpo(
        m.a1, _sem_titulo(m, cabecalho, "03/2030", da_coluna_b=True))))
    assert _valores(m, foto["base_b"]["tabela"], foto["valor_b"]) == [100.5, 45.25, 70.1]


def test_confirmar_a_sem_titulo_em_duas_bases_compara_o_lugar(tmp_path) -> None:  # type: ignore[no-untyped-def]
    """As duas têm os mesmos títulos, e a resposta guardada é uma: `col_3` não é a mesma nelas."""
    m = Meses(tmp_path)
    b = _sem_titulo(m, DUAS_SEM_TITULO, "02/2030")
    c = _sem_titulo(m, DUAS_SEM_TITULO, "03/2030", da_coluna_b=True)

    def confirmar(na_c: str) -> dict[str, Any]:
        return m.concil.confirmar_nomes(m.corpo(m.a1, [b, c], confirmadas=[
            {"baseId": b, "coluna": "vl_icms_st", "usar": "col_3"},
            {"baseId": c, "coluna": "vl_icms_st", "usar": na_c}]))

    with pytest.raises(ValueError, match=(
            'mesmos títulos: "Sem título, coluna E" e "Sem título, coluna D"')):
        confirmar("col_3")
    usadas = {x["baseId"]: next(y["usar"] for y in x["colunas"] if y["coluna"] == "vl_icms_st")
              for x in confirmar("col_4")["bases"]}
    assert usadas == {b: "col_3", c: "col_4"}


def test_o_mapeamento_usa_a_sem_titulo_do_mesmo_lugar(tmp_path) -> None:  # type: ignore[no-untyped-def]
    m = _com_o_valor_sem_titulo(tmp_path, DUAS_SEM_TITULO, "abs_vl_icms_st")
    mar = _sem_titulo(m, DUAS_SEM_TITULO, "03/2030", da_coluna_b=True)
    foto = _foto(m, m.rodar(m.corpo(
        m.a1, mar, configMapeamentoId=_mapear(m, ("valor", "vl_icms_st")))))
    assert foto["mapeamentos"] == [["valor", "col_4"]]


# ----------------------------------------------- o ZIP
@pytest.mark.parametrize("valor_b,com_outra", [
    ("vl_icms_st", False),
    ("inverter_vl_icms_st", True),  # a base tem outra coluna de valor: a cópia é criada ao rodar
])
def test_o_zip_sai_com_os_valores_da_coluna_traduzida(  # type: ignore[no-untyped-def]
    tmp_path, valor_b: str, com_outra: bool,
) -> None:
    m = Meses(tmp_path, valor=("valor", valor_b))
    m.bases.definir_coluna_valor(m.b1, "vl_icms_st")
    troca = -1 if com_outra else 1  # conciliada pela `Inverter`, a planilha vem com o sinal contrário
    b = m.mes("FISCAL", [*Meses.B2, "Frete"], "02/2030",
              [[*x[:2], troca * x[2], *x[3:], 7.5] for x in LINHAS_B])
    if com_outra:
        m.bases.definir_coluna_valor(b, "frete")
    m.confirmar(m.a2, b, m.a2, Meses.CERTAS_A)
    m.confirmar(m.a2, b, b, Meses.CERTAS_B)
    assert "inverter_valor_do_icms_st" not in _colunas(m, b)
    job = m.rodar(m.corpo(m.a2, b))
    assert "inverter_valor_do_icms_st" in _colunas(m, b)
    zip_ = m.exportar(job)

    da_b, comparativo = zip_["Base_B.xlsx"], zip_["Base_Comparativo.xlsx"]
    na_planilha = [troca * 100.5, troca * 45.25, troca * 70.1]
    assert _da_coluna(da_b, "Valor do ICMS ST") == na_planilha
    assert _da_coluna(da_b, "Inverter") == [-100.5, -45.25, -70.1]
    if com_outra:
        assert _da_coluna(da_b, "inverter_valor_do_icms_st") == [100.5, 45.25, 70.1]
        assert _da_coluna(da_b, "Frete") == [7.5] * 3

    da_a = [100.5, 50.25, 30.1, -30.1]
    # No Comparativo, a de valor da A recebe a conciliada da B, e as `Inverter` se somam.
    assert _da_coluna(comparativo, "Valor") == [*da_a, 100.5, 45.25, 70.1]
    assert _da_coluna(comparativo, "Inverter") == [*da_a, -100.5, -45.25, -70.1]
    da_nota_1 = [x for nota, x in zip(_da_coluna(comparativo, "Número NF"),
                                      _da_coluna(comparativo, "Inverter")) if nota == "1"]
    assert (da_nota_1, sum(da_nota_1)) == ([100.5, -100.5], 0)


def _da_coluna(linhas: list[list], titulo: str) -> list[Any]:
    i = linhas[0].index(titulo)
    return [x[i] for x in linhas[1:]]
