"""Que regra usa cada coluna, e o que mudou de nome em cada base: conferir e confirmar."""

from __future__ import annotations

import re
from typing import Any

import pytest
from meses import Meses

from altool.services.conferencia_de_nomes import Uso
from altool.services.nomes_de_coluna import lembrados, lembrar
from altool.services.tela_atrasada import TelaAtrasada


@pytest.fixture
def m(tmp_path) -> Meses:  # type: ignore[no-untyped-def]
    return Meses(tmp_path)


def _usos(m: Meses, lado: str, **extra: Any) -> dict[str, Uso]:
    job = m.concil.ler_pedido(m.corpo(m.a2, m.b2, **extra))
    return {u.coluna: u for u in m.concil.nomes.usos(job, lado)}


def test_o_dono_e_quem_guarda_a_coluna(m: Meses) -> None:
    b = _usos(m, "base_b")
    assert {c: (u.papel, u.lugar, u.dono) for c, u in b.items()} == {
        "numeronf": ("chave", "CHAVE_1", ("chave", m.chave_b)),
        "periodo": ("chave", "CHAVE_1", ("chave", m.chave_b)),
        "vl_icms_st": ("valor", None, ("conciliacao", m.regra)),
        "sit_nf": ("cancelamento", None, ("cancelamento", m.cancelamento))}
    assert b["vl_icms_st"].titulo == "VL_ICMS_ST"


def test_a_mesma_coluna_em_dois_papeis_sao_dois_usos(m: Meses) -> None:
    m.marcar_monetaria(m.a1, "valor")
    usos = m.concil.nomes.usos(m.concil.ler_pedido(m.corpo(m.a2, m.b2)), "base_a")
    assert [(u.coluna, u.papel, u.lugar, u.regra) for u in usos] == [
        ("numeronf", "chave", "CHAVE_1", "conciliacao"),
        ("periodo", "chave", "CHAVE_1", "conciliacao"),
        ("valor", "valor", None, "conciliacao"),
        ("estorno_c_", "estorno", "estorno", "estorno"),
        ("numeronf", "estorno", "estorno", "estorno"),
        ("valor", "soma", "estorno", "estorno")]
    assert [u.dinheiro for u in usos] == [False, False, True, False, False, True]
    assert all((u.fonte, u.efeito) == (u.coluna, None) for u in usos)


def test_so_o_estorno_nao_olha_a_fiscal(m: Meses) -> None:
    assert _usos(m, "base_b", etapas=["estorno"]) == {}
    a = _usos(m, "base_a", etapas=["estorno"])
    assert {u.dono for u in a.values()} == {("estorno", m.estorno)}


def test_titulo_sem_a_base_da_regra(m: Meses) -> None:
    m.bases.delete_base(m.b1)
    assert _usos(m, "base_b")["vl_icms_st"].titulo == "vl_icms_st"  # nenhuma base diz o título
    m.mes("FISCAL", Meses.B1, "03/2030")
    assert _usos(m, "base_b")["vl_icms_st"].titulo == "VL_ICMS_ST"


# {}: a Fiscal usa as colunas da Contábil.
@pytest.mark.parametrize("fiscal", [{"CHAVE_1": ["numeronf"]}, {}])
def test_regra_antiga_sem_chave_cadastrada_e_a_dona(m: Meses, fiscal: dict) -> None:
    regra = m.configs.create_conciliacao(
        nome="antiga", base_contabil_id=m.a1, base_fiscal_id=m.b1,
        chaves_contabil={"CHAVE_1": ["numeronf"]}, chaves_fiscal=fiscal,
        coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="vl_icms_st")["id"]
    for lado in ("base_a", "base_b"):
        u = _usos(m, lado, configConciliacaoId=regra, etapas=["conciliacao"])["numeronf"]
        assert (u.papel, u.lugar, u.dono) == ("chave", "CHAVE_1", ("conciliacao", regra))


@pytest.mark.parametrize("valor, efeito", [("abs_valor", "ABS"), ("inverter_a_valor", "MESMO")])
def test_da_derivada_se_procura_a_fonte(  # type: ignore[no-untyped-def]
    tmp_path, valor: str, efeito: str,
) -> None:
    m = Meses(tmp_path, valor=(valor, "vl_icms_st"))
    m.marcar_monetaria(m.a1, "valor")
    u = _usos(m, "base_a")[valor]
    assert (u.fonte, u.efeito, u.titulo, u.dinheiro) == ("valor", efeito, "Valor", True)


def test_sem_a_base_da_regra_o_dinheiro_vem_do_nome_lembrado(m: Meses) -> None:
    m.bases.delete_base(m.b1)
    assert not _usos(m, "base_b")["vl_icms_st"].dinheiro
    with m.store.tx() as tx:
        lembrar(tx, [("conciliacao", m.regra)], "b", "vl_icms_st", titulos=Meses.B2,
                titulo="Valor do ICMS ST", posicao=2, nome="valor_do_icms_st", dinheiro=True,
                visto_em="x")
    assert _usos(m, "base_b")["vl_icms_st"].dinheiro


# ------------------------------------------------------------------ conferir e confirmar
def test_conferir_diz_so_o_que_mudou(m: Meses) -> None:
    assert m.conferir(m.a1, m.b1) == {"bases": [], "impedimentos": []}
    assert m.situacoes(m.a2, m.b2) == {
        m.a2: {"numeronf": "reconhecida", "periodo": "reconhecida"},
        m.b2: {"numeronf": "reconhecida", "periodo": "reconhecida",
               "vl_icms_st": "escolher", "sit_nf": "escolher"}}
    [_, b] = m.conferir(m.a2, m.b2)["bases"]
    assert (b["lado"], b["baseId"], b["base"]) == ("b", m.b2, "Livro de Entradas, 02/2030")
    assert next(c for c in b["colunas"] if c["coluna"] == "periodo") == {
        "coluna": "periodo", "titulo": "Periodo", "papel": "chave", "regras": ["conciliacao"],
        "dinheiro": False, "situacao": "reconhecida", "usar": "per_odo", "tituloUsar": "Período",
        "sugestoes": []}


def test_uma_linha_por_coluna_com_o_papel_principal(m: Meses) -> None:
    """A mesma coluna na conciliação e no estorno aparece uma vez, com as duas regras."""
    m.marcar_monetaria(m.a1, "valor")
    a = m.mes("CONTABIL", ["NumeroNF", "Periodo", "Montante", "Estorno c/", "Historico"], "03/2030")
    [linha] = m.conferir(a, m.b1)["bases"][0]["colunas"]
    assert (linha["coluna"], linha["papel"], linha["regras"], linha["dinheiro"]) == (
        "valor", "valor", ["conciliacao", "estorno"], True)
    assert (linha["situacao"], linha["usar"], linha["tituloUsar"]) == ("escolher", None, None)


def test_nao_pergunta_duas_vezes(m: Meses) -> None:
    m.confirmar(m.a2, m.b2, m.a2, Meses.CERTAS_A)
    m.confirmar(m.a2, m.b2, m.b2, Meses.CERTAS_B)
    marco = m.mes("FISCAL", Meses.B2, "03/2030")
    com_mais_uma = m.mes("FISCAL", [*Meses.B2, "Nova"], "04/2030")
    for b in (m.b2, marco, com_mais_uma):
        assert set(m.situacoes(m.a2, b)[b].values()) == {"lembrada"}
    assert m.conferir(m.a1, m.b1)["bases"] == []


def test_tres_layouts_alternados(m: Meses) -> None:
    terceiro = ["NF", "Mês", "Total ST", "Sit", "Nota"]
    b3 = m.mes("FISCAL", terceiro, "03/2030")
    m.confirmar(m.a1, m.b2, m.b2, Meses.CERTAS_B)
    m.confirmar(m.a1, b3, b3, {
        "numeronf": "nf", "periodo": "m_s", "vl_icms_st": "total_st", "sit_nf": "sit"})
    meses = [m.b2, b3, m.b1, *(m.mes("FISCAL", titulos, f"{i:02}/2030") for i, titulos in
                               enumerate((terceiro, Meses.B1, Meses.B2, terceiro), 4))]
    for b in meses:
        assert set(m.situacoes(m.a1, b).get(b, {}).values()) <= {"lembrada"}
    [linhas] = m.conferir(m.a1, b3)["bases"]
    assert [c["usar"] for c in linhas["colunas"]] == ["nf", "m_s", "total_st", "sit"]


def test_outro_layout_mostra_e_pergunta(m: Meses) -> None:
    m.confirmar(m.a2, m.b2, m.b2, Meses.CERTAS_B)
    for titulo, situacao in (
            ("Valor do ICMS ST", "reconhecida"), ("Valor do ICMS ST %", "escolher")):
        b = m.mes("FISCAL", ["Loja", titulo, "Cidade"], "03/2030", [["x", 10.5, "y"]])
        assert m.situacoes(m.a2, b)[b]["vl_icms_st"] == situacao


def test_a_regra_de_outra_dona_tambem_lembra(m: Meses) -> None:
    m.confirmar(m.a2, m.b2, m.a2, Meses.CERTAS_A)
    outro = int(m.configs.create_estorno(
        nome="Outro", base_id=m.a1, coluna_a="estorno_c_", coluna_b="numeronf",
        coluna_soma="valor")["id"])
    assert m.situacoes(m.a2, m.b2, configEstornoId=outro)[m.a2]["numeronf"] == "lembrada"
    # Sozinho, sem a chave na rodada, ninguém lembra por ele.
    sozinho = m.situacoes(m.a2, m.b2, configEstornoId=outro, etapas=["estorno"])
    assert sozinho == {m.a2: {"numeronf": "reconhecida"}}


@pytest.mark.parametrize("certas,frase", [
    ({"periodo": "nao_existe"},
     'A base "Livro de Entradas, 02/2030" não tem a coluna escolhida para "Periodo".'),
    ({"outra": "per_odo"}, 'As regras escolhidas não usam a coluna "outra".'),
    ({"numeronf": "per_odo", "periodo": "per_odo"},
     'Na mesma chave, "Período" não pode ficar no lugar de "NumeroNF" e de "Periodo".')])
def test_confirmar_recusa_e_nao_grava(m: Meses, certas: dict[str, str], frase: str) -> None:
    with pytest.raises(ValueError, match=re.escape(frase)):
        m.confirmar(m.a2, m.b2, m.b2, certas)
    assert m.situacoes(m.a2, m.b2)[m.b2]["periodo"] == "reconhecida"


def test_no_estorno_a_coluna_igual_tambem_ocupa(m: Meses) -> None:
    with pytest.raises(ValueError, match=re.escape(
            'No mesmo estorno, "Estorno c/" não pode ficar no lugar de "Estorno c/" e de '
            '"NumeroNF".')):
        m.confirmar(m.a2, m.b2, m.a2, {"numeronf": "estorno_c_"})
    assert _guardados(m) == 0


def test_a_lembrada_tambem_ocupa_e_as_duas_podem_trocar_juntas(m: Meses) -> None:
    m.confirmar(m.a2, m.b2, m.b2, Meses.CERTAS_B)
    with pytest.raises(ValueError, match='Na mesma chave, "Número NF" não pode'):
        m.confirmar(m.a2, m.b2, m.b2, {"periodo": "n_mero_nf"})
    depois = m.confirmar(m.a2, m.b2, m.b2, {"periodo": "n_mero_nf", "numeronf": "per_odo"})
    [b] = [x for x in depois["bases"] if x["baseId"] == m.b2]
    assert [(c["usar"], c["situacao"]) for c in b["colunas"][:2]] == [
        ("per_odo", "lembrada"), ("n_mero_nf", "lembrada")]


def test_uma_recusada_nao_deixa_gravar_as_de_outra_base(m: Meses) -> None:
    corpo = m.corpo(m.a2, m.b2, confirmadas=[
        {"baseId": m.a2, "coluna": "periodo", "usar": "per_odo"},
        {"baseId": m.b2, "coluna": "periodo", "usar": "nao_existe"}])
    with pytest.raises(ValueError, match="não tem a coluna escolhida"):
        m.concil.confirmar_nomes(corpo)
    assert _guardados(m) == 0


def test_nao_confirma_o_que_a_base_ja_tem_nem_base_de_fora(m: Meses) -> None:
    with pytest.raises(ValueError, match='A base "Razão, 02/2030" já tem a coluna "Valor"'):
        m.confirmar(m.a2, m.b2, m.a2, {"valor": "hist_rico"})
    with pytest.raises(ValueError, match="não está nesta conciliação"):
        m.confirmar(m.a1, m.b1, m.b2, Meses.CERTAS_B)
    assert _guardados(m) == 0


def test_todos_os_donos_da_rodada_guardam(m: Meses) -> None:
    m.confirmar(m.a2, m.b2, m.a2, {"numeronf": "n_mero_nf"})
    for dono in (("chave", m.chave_a), ("estorno", m.estorno)):
        [nome] = lembrados(m.store, [dono], "a")["numeronf"]
        assert (nome.titulo, nome.posicao, nome.titulos) == ("Número NF", 0, tuple(Meses.A2))
    vistos = m.store.query_all("SELECT DISTINCT visto_em FROM nomes_de_coluna")
    assert [r["visto_em"] for r in vistos] == ["Razão, 02/2030"]


def test_com_a_tela_atrasada_nada_e_gravado(m: Meses) -> None:
    mostrado = {"regras": {"estorno": m.configs.get_estorno(m.estorno)}, "bases": []}
    with m.store.tx() as tx:
        tx.execute("UPDATE configs_estorno SET coluna_soma='historico'")
    with pytest.raises(TelaAtrasada, match="as colunas"):
        m.confirmar(m.a2, m.b2, m.a2, Meses.CERTAS_A, mostrado=mostrado)
    assert _guardados(m) == 0


def test_regra_excluida_tem_a_mensagem_de_hoje(m: Meses) -> None:
    corpo = m.corpo(m.a2, m.b2)
    m.configs.delete_estorno(m.estorno)
    with pytest.raises(ValueError, match="A configuração de estorno escolhida não existe mais."):
        m.concil.conferir_nomes(corpo)


def test_derivada_mostra_e_guarda_a_origem(tmp_path) -> None:  # type: ignore[no-untyped-def]
    m = Meses(tmp_path, valor=("abs_valor", "abs_vl_icms_st"))
    m.marcar_monetaria(m.b1, "vl_icms_st")
    # A origem está lá com o nome da regra: a derivada se cria, e não há o que perguntar.
    assert m.conferir(m.a1, m.b1) == {"bases": [], "impedimentos": []}
    depois = m.confirmar(m.a1, m.b2, m.b2, Meses.CERTAS_B)
    valor = depois["bases"][0]["colunas"][2]
    assert (valor["coluna"], valor["titulo"], valor["usar"], valor["situacao"]) == (
        "vl_icms_st", "VL_ICMS_ST", "valor_do_icms_st", "lembrada")
    [nome] = lembrados(m.store, [("conciliacao", m.regra)], "b")["vl_icms_st"]
    assert nome.dinheiro


def test_derivada_e_origem_na_mesma_chave_nao_disputam(m: Meses) -> None:
    regra = m.configs.create_conciliacao(
        nome="antiga", base_contabil_id=m.a1, base_fiscal_id=m.b1,
        chaves_contabil={"CHAVE_1": ["valor", "abs_valor"]},
        chaves_fiscal={"CHAVE_1": ["vl_icms_st", "abs_vl_icms_st"]},
        coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="vl_icms_st")["id"]
    so_ela: dict[str, Any] = {"configConciliacaoId": regra, "etapas": ["conciliacao"]}
    m.confirmar(m.a1, m.b2, m.b2, {"vl_icms_st": "valor_do_icms_st"}, **so_ela)
    assert m.situacoes(m.a1, m.b2, **so_ela) == {m.b2: {"vl_icms_st": "lembrada"}}


def test_coluna_so_da_tabela_continua_igual(tmp_path) -> None:  # type: ignore[no-untyped-def]
    """A `ABS` de uma escolha anterior sai da lista da base e fica na tabela."""
    m = Meses(tmp_path, valor=("abs_valor", "vl_icms_st"))
    a = m.mes("CONTABIL", [*Meses.A1[:2], "Montante", *Meses.A1[3:]], "03/2030")
    with m.data.use() as con:
        tabela = m.store.query_one("SELECT tabela_sqlite FROM bases WHERE id=?", (a,))[0]
        con.execute(f'ALTER TABLE "{tabela}" ADD COLUMN abs_valor VARCHAR')
    assert m.conferir(a, m.b1, etapas=["conciliacao"])["bases"] == []
    job = m.concil.ler_pedido(m.corpo(a, m.b1))
    [base] = m.concil._fotos.bases(job)["base_a"]
    assert m.concil.nomes.achados(job, "base_a", base)["abs_valor"].usar == "abs_valor"


def test_bases_do_mesmo_lado_com_nomes_diferentes(m: Meses) -> None:
    assert m.conferir(m.a1, [m.b1, m.b2])["impedimentos"][0] == {"lado": "b", "mensagem":
        "Estas bases chamam a mesma coluna de nomes diferentes: NumeroNF e Número NF. "
        "Concilie uma de cada vez."}
    assert m.conferir(m.a1, [m.b2, m.mes("FISCAL", Meses.B2, "03/2030")])["impedimentos"] == []


def test_titulos_iguais_com_nomes_internos_diferentes(m: Meses) -> None:
    """Na segunda, "Valor" é o segundo do mesmo título: só o nome interno distingue."""
    a = m.mes("CONTABIL", ["NumeroNF", "Periodo", "Total", "Estorno c/", "Total"], "03/2030")
    b = m.mes("CONTABIL", ["NumeroNF", "Periodo", "Historico", "Estorno c/", "Total"], "04/2030")
    m.confirmar(a, m.b1, a, {"valor": "total_2"})
    m.confirmar(b, m.b1, b, {"valor": "total"})
    [impedimento] = m.conferir([a, b], m.b1)["impedimentos"]
    assert "nomes diferentes: total_2 e total." in impedimento["mensagem"]


def test_ter_so_a_origem_da_derivada_nao_impede_de_juntar(  # type: ignore[no-untyped-def]
    tmp_path,
) -> None:
    m = Meses(tmp_path, valor=("abs_valor", "vl_icms_st"))
    outra = m.mes("CONTABIL", Meses.A1, "03/2030")
    m.bases.definir_coluna_valor(m.a1, "valor")
    assert m.conferir([m.a1, outra], m.b1) == {"bases": [], "impedimentos": []}


def test_titulo_com_quebra_de_linha(m: Meses) -> None:
    b = m.mes("FISCAL", ["Numero\nNF", *Meses.B1[1:]], "05/2030")
    [coluna] = m.conferir(m.a1, b)["bases"][0]["colunas"]
    assert (coluna["situacao"], coluna["tituloUsar"]) == ("reconhecida", "Numero NF")


def test_base_ainda_nao_lida_nao_e_conferida(m: Meses) -> None:
    [nova] = m.bases.create_bases([{
        "tipo": "FISCAL", "nome": "Livro de Entradas", "subtype": "x",
        "arquivo_caminho": str(m.arquivo([Meses.B2]))}])
    assert [b["baseId"] for b in m.conferir(m.a2, int(nova["id"]))["bases"]] == [m.a2]


def _guardados(m: Meses) -> int:
    return int(m.store.query_one("SELECT count(*) FROM nomes_de_coluna")[0])  # type: ignore[index]


# ------------------------------------------- respostas que se contradizem no mesmo pedido
@pytest.mark.parametrize("de_b2,de_b3,frase", [
    ({"vl_icms_st": "valor_do_icms_st"}, {"vl_icms_st": "obs_"},
     'Foram escolhidas colunas diferentes para "VL_ICMS_ST" em planilhas com os mesmos títulos: '
     '"Valor do ICMS ST" e "Obs.". Escolha a mesma nas duas.'),
    ({"periodo": "per_odo"}, {"numeronf": "per_odo"},
     'Na mesma chave, "Período" não pode ficar no lugar de "NumeroNF" e de "Periodo".')])
def test_planilhas_iguais_com_respostas_que_nao_combinam(
    m: Meses, de_b2: dict[str, str], de_b3: dict[str, str], frase: str,
) -> None:
    """O nome é guardado por layout: as duas bases ficariam com uma resposta só."""
    b3 = m.mes("FISCAL", Meses.B2, "03/2030")
    with pytest.raises(ValueError, match=re.escape(frase)):
        _confirmar_varias(m, [m.b2, b3], [(m.b2, de_b2), (b3, de_b3)])
    assert _guardados(m) == 0


def test_a_mesma_coluna_duas_vezes_na_mesma_base(m: Meses) -> None:
    with pytest.raises(ValueError, match=re.escape(
            'Foram escolhidas duas colunas para "VL_ICMS_ST" na mesma base: '
            '"Valor do ICMS ST" e "Obs.".')):
        _confirmar_varias(m, [m.b2], [
            (m.b2, {"vl_icms_st": "valor_do_icms_st"}), (m.b2, {"vl_icms_st": "obs_"})])
    assert _guardados(m) == 0


def test_a_mesma_resposta_para_planilhas_iguais(m: Meses) -> None:
    b3 = m.mes("FISCAL", Meses.B2, "03/2030")
    depois = _confirmar_varias(m, [m.b2, b3], [(m.b2, Meses.CERTAS_B), (b3, Meses.CERTAS_B)])
    assert {b["baseId"]: {c["coluna"]: (c["situacao"], c["usar"]) for c in b["colunas"]}
            for b in depois["bases"]} == dict.fromkeys(
        (m.b2, b3), {c: ("lembrada", usar) for c, usar in Meses.CERTAS_B.items()})


def _confirmar_varias(
    m: Meses, fiscais: list[int], respostas: list[tuple[int, dict[str, str]]]
) -> dict[str, Any]:
    return m.concil.confirmar_nomes(m.corpo(m.a1, fiscais, confirmadas=[
        {"baseId": base, "coluna": coluna, "usar": usar}
        for base, certas in respostas for coluna, usar in certas.items()]))
