"""A proposta de regra: o que os dados de duas bases dizem, com a prova de cada parte."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Any

import pytest
from cenario import Cenario

from altool.services import sugestao_de_regra
from altool.services.keys import KeysService
from altool.services.sugestao_de_regra import SemProposta, SugestaoDeRegra

N = 120
ETAPAS = ["Procurando a ligação entre as bases", "Conferindo período e divisão",
          "Comparando os valores"]


@pytest.fixture
def c(tmp_path: Path) -> Cenario:
    return Cenario(tmp_path)


def _sugestao(c: Cenario) -> SugestaoDeRegra:
    return SugestaoDeRegra(c.store, c.data, KeysService(c.store), c.configs)


def _montar(c: Cenario, a: int, b: int, **pedido: Any) -> dict[str, Any]:
    with c.data.ler() as con:
        return _sugestao(c).montar(con, a, b, **pedido)


def _base(c: Cenario, tipo: str, colunas: dict[str, Sequence[object]], **campos: Any) -> int:
    """Uma lista de células por título."""
    return c.base(tipo, [list(colunas), *map(list, zip(*colunas.values(), strict=True))],
                  **{"periodo": "01/2030", **campos})


def _notas(n: int = N, inicio: int = 1000) -> list[str]:
    return [str(inicio + i) for i in range(n)]


def _valores(n: int = N) -> list[float]:
    return [round(7 * i + 5.25 + i % 7 / 100, 2) for i in range(n)]


def _divisoes(n: int = N) -> list[str]:
    return [f"{10 + i % 3}SP" for i in range(n)]


def _simples(c: Cenario, *, de_a: dict | None = None, de_b: dict | None = None) -> tuple[int, int]:
    """Só nota e valor, mais as colunas dadas; uma do mesmo título troca a que está."""
    return (_base(c, "CONTABIL", {"Nota Fiscal": _notas(), "Montante": _valores(), **(de_a or {})}),
            _base(c, "FISCAL", {"Nº da nota": _notas(), "ICMS ST": _valores(), **(de_b or {})}))


def _inteira(c: Cenario) -> tuple[int, int]:
    """130 notas na A; na B faltam as 5 últimas, a 0 está em outra divisão, com valor zero, e a 1
    e a 2 têm outro valor. Na A, a linha 3 estorna a 2, e a 4 cita um documento que não existe."""
    n = 130
    estorno: list[object] = [None] * n
    estorno[3], estorno[4] = "0050002", "999999"
    montante = _valores(n)
    montante[3] = -montante[2]
    a = _base(c, "CONTABIL", {
        "Período": ["01/2030"] * n, "Divisão": _divisoes(n), "Nº doc.": _notas(n, 50000),
        "Estorno c/": estorno, "Nota Fiscal": _notas(n), "Montante": montante}, nome="Razão")
    m = n - 5
    valores = montante[:m]
    valores[0], valores[1], valores[2] = 0, valores[1] + 50, valores[2] + 50
    b = _base(c, "FISCAL", {
        "Período": ["01/2030"] * m, "Divisão": ["99RJ", *_divisoes(m)[1:]],
        "Nº da nota": [f"000{x}" for x in _notas(m)], "ICMS ST": valores,
        "Cancelada": ["S", "S", *["N"] * (m - 2)]}, nome="Livro")
    return a, b


def test_proposta_inteira(c: Cenario) -> None:
    a, b = _inteira(c)
    etapas: list[str] = []
    assert _montar(c, a, b, andamento=etapas.append) == {
        "bases": {"a": {"id": a, "nome": "Razão", "periodo": "01/2030", "leituras": 1},
                  "b": {"id": b, "nome": "Livro", "periodo": "01/2030", "leituras": 1}},
        "aviso": None,
        "nome": "Razão × Livro",
        "chave": [
            {"a": "nota_fiscal", "b": "n__da_nota", "tituloA": "Nota Fiscal",
             "tituloB": "Nº da nota", "principal": True},
            {"a": "per_odo", "b": "per_odo", "tituloA": "Período", "tituloB": "Período",
             "principal": False},
            {"a": "divis_o", "b": "divis_o", "tituloA": "Divisão", "tituloB": "Divisão",
             "principal": False}],
        "contagem": {"notasA": 130, "emComum": 124, "linhasA": 124, "linhasB": 124, "perdidas": 1},
        "valor": {"clara": True, "opcoes": [
            {"a": "montante", "b": "icms_st", "tituloA": "Montante", "tituloB": "ICMS ST",
             "iguaisA": [], "iguaisB": [], "batem": 122, "trocado": 0, "inverter": False}]},
        "cancelamento": {
            "coluna": "cancelada", "titulo": "Cancelada", "cancelado": "S",
            "valores": [{"valor": "N", "linhas": 123}, {"valor": "S", "linhas": 2}]},
        "estorno": {
            "estornoC": "estorno_c_", "documento": "n__doc_", "soma": "montante",
            "titulos": {"estornoC": "Estorno c/", "documento": "Nº doc.", "soma": "Montante"},
            "citados": 2, "comPar": 1, "marcada": True},
    }
    assert etapas == ETAPAS


def test_quase_empate_vem_sem_escolha(c: Cenario) -> None:
    quase = [v + 9 * (i < 10) for i, v in enumerate(_valores())]
    a, b = _simples(c, de_b={"ICMS ST ajustado": quase, "Cópia": _valores()})
    valor = _montar(c, a, b)["valor"]
    assert not valor["clara"]
    assert [(x["tituloB"], x["iguaisB"], x["batem"]) for x in valor["opcoes"]] == [
        ("ICMS ST", ["Cópia"], 120), ("ICMS ST ajustado", [], 110)]


def test_sinal_trocado_liga_o_inverter(c: Cenario) -> None:
    a, b = _simples(c, de_b={"ICMS ST": [-v if i > 3 else v for i, v in enumerate(_valores())]})
    [opcao] = _montar(c, a, b)["valor"]["opcoes"]
    assert (opcao["batem"], opcao["trocado"], opcao["inverter"]) == (4, 116, True)


@pytest.mark.parametrize("titulo,celulas,achada", [
    ("Cancelada", ["S", "N"], True),
    ("NF Canc.", ["S", "N", "X"], True),
    ("Situação", ["S", "N"], False),
    ("Cancelada", ["N"], False),
    ("Cancelada", ["S", "N", "X", "Y"], False),
    ("Cancelada", ["N", None, " "], False),  # vazia não é valor
    ("Valor cancelado", ["1.25", "2.50"], False),  # dinheiro
    ("Cancelada", ["S", "N, ativa"], False),  # na regra, a vírgula separa valores
])
def test_cancelamento_so_pelo_titulo_e_com_2_ou_3_valores(
    c: Cenario, titulo: str, celulas: list[str | None], achada: bool
) -> None:
    a, b = _simples(c, de_b={titulo: [celulas[i % len(celulas)] for i in range(N)]})
    achado = _montar(c, a, b)["cancelamento"]
    assert (achado is not None) == achada
    if achado:
        assert len(achado["valores"]) == len(celulas) and achado["cancelado"] == "S"


def test_cancelamento_de_duas_colunas_fica_a_primeira(c: Cenario) -> None:
    a, b = _simples(c, de_b={"Motivo canc.": _notas(inicio=7000),
                             "Canc. 1": ["Não", "Sim"] * 60, "Canc. 2": ["N", "S"] * 60})
    achado = _montar(c, a, b)["cancelamento"]
    assert (achado["titulo"], achado["cancelado"]) == ("Canc. 1", "Sim")


def test_linhas_canceladas_sao_as_que_a_etapa_tira(c: Cenario) -> None:
    a, b = _simples(c, de_b={"Cancelada": ["s ", "S", "S", None, *["N"] * (N - 4)]})
    achado = _montar(c, a, b)["cancelamento"]
    assert achado["valores"] == [{"valor": "N", "linhas": 116}, {"valor": "S", "linhas": 3}]
    job = c.conciliar(a, b, chaves=[(["nota_fiscal"], ["n__da_nota"])],
                      valor=("montante", "icms_st"),
                      cancelamento={"coluna_indicador": achado["coluna"],
                                    "valor_cancelado": achado["cancelado"],
                                    "valor_nao_cancelado": "N"})
    assert [g for _, g in c.situacao(job)["B"]].count("NF Cancelada") == 3


@pytest.mark.parametrize("celulas", [["1", "0"], ["S", "Sim", "N"]])
def test_valor_cancelado_desconhecido_fica_nulo(c: Cenario, celulas: list[str]) -> None:
    a, b = _simples(c, de_b={"Cancelada": [celulas[i % len(celulas)] for i in range(N)]})
    achado = _montar(c, a, b)["cancelamento"]
    assert achado["cancelado"] is None
    assert {x["valor"] for x in achado["valores"]} == set(celulas)


def _com_estorno(c: Cenario, *citados: str, **de_a: Sequence[object]) -> dict[str, Any] | None:
    """A linha i cita `citados[i]`; as 0 e 1 anulam a 7 e a 8, de documentos 50007 e 50008."""
    valores = _valores()
    valores[0], valores[1] = -valores[7], -valores[8]
    a, b = _simples(c, de_a={
        "Estorno c/": [*citados, *[None] * (N - len(citados))],
        "Nº doc.": _notas(inicio=50000), "Montante": valores, **de_a})
    achado: dict[str, Any] | None = _montar(c, a, b)["estorno"]
    return achado


def _prova(achado: dict[str, Any] | None) -> tuple[int, int, bool]:
    assert achado
    return achado["citados"], achado["comPar"], achado["marcada"]


@pytest.mark.parametrize("citados,prova", [
    # Zero é "sem documento", como na etapa; o repetido conta uma vez.
    (("999999", "0999999", "0", "888888"), (2, 0, False)),
    (("50009",), (1, 0, False)),  # existe, mas os valores não se anulam
    (("50000", "50001"), (2, 0, False)),  # cada linha cita a si mesma
])
def test_estorno_sem_prova_vem_desmarcado(
    c: Cenario, citados: tuple[str, ...], prova: tuple[int, int, bool]
) -> None:
    assert _prova(_com_estorno(c, *citados)) == prova


def test_estorno_com_prova_vem_marcado(c: Cenario) -> None:
    assert _prova(_com_estorno(c, "050007", "50008", "999999")) == (3, 2, True)


def test_codigo_que_coincide_nao_e_estorno(c: Cenario) -> None:
    # O motivo 1 "existe" no item 1, também em linhas de valor zero, que se anulam sozinhas.
    a, b = _simples(c, de_a={
        "Motivo estorno": ["1" if i % 4 == 0 else None for i in range(N)],
        "Item doc.": [str(i % 3 + 1) for i in range(N)],
        "Montante": [0 if i % 5 == 0 else v for i, v in enumerate(_valores())]})
    assert _prova(_montar(c, a, b)["estorno"]) == (1, 0, False)


def test_estornos_que_citam_o_mesmo_que_falta_nao_provam(c: Cenario) -> None:
    # Os dois se anulam, e a etapa os tira; mas o documento citado não está na base.
    valores = _valores()
    valores[1] = -valores[0]
    achado = _com_estorno(c, "999999", "999999", **{"Montante": valores})
    assert _prova(achado) == (1, 0, False)


def test_estorno_escolhe_o_documento_citado(c: Cenario) -> None:
    outros = {"Tipo doc.": ["AB"] * N, "Valor doc.": _valores()}
    achado = _com_estorno(c, "50007", **outros)
    assert achado and achado["titulos"]["documento"] == "Nº doc."


def test_estorno_precisa_das_tres_colunas(c: Cenario) -> None:
    a, b = _simples(c, de_a={"Estorno do doc.": [None] * N})
    assert _montar(c, a, b)["estorno"] is None
    a, b = _simples(c, de_a={"Estorno c/": [None] * N, "Nº doc.": _notas(inicio=50000),
                             "Montante": ["x"] * N})
    assert _montar(c, a, b)["estorno"] is None


def test_soma_do_estorno_segue_o_valor(c: Cenario) -> None:
    quase = [v + 9 * (i < 10) for i, v in enumerate(_valores())]
    a = _base(c, "CONTABIL", {
        "Nota": _notas(), "Estorno c/": [None] * N, "Nº doc.": _notas(inicio=50000),
        "Taxa": [round(3 + i / 100, 2) for i in range(N)], "Montante": _valores(),
        "Total": quase})
    b = _base(c, "FISCAL", {"Nota": _notas(), "ICMS ST": _valores(), "ICMS ST ajustado": quase})
    proposta = _montar(c, a, b)
    assert not proposta["valor"]["clara"]
    assert proposta["estorno"]["soma"] == proposta["valor"]["opcoes"][0]["a"] == "montante"
    assert _montar(c, a, b, valor=("total", "icms_st"))["estorno"]["soma"] == "total"


def test_soma_do_estorno_sem_opcoes_e_a_primeira_de_dinheiro(c: Cenario) -> None:
    achado = _com_estorno(c, "50007", **{"Montante": [v + 5000 for v in _valores()],
                                         "Outro": [v + 9000 for v in _valores()]})
    assert achado and achado["soma"] == "montante"


def test_numero_da_linha_nao_e_a_principal(c: Cenario) -> None:
    # Cada nota tem duas linhas, e a B está na ordem contrária.
    a, b = (_base(c, tipo, {
        "Linha": [str(i + 1) for i in range(2 * N)], "Nota": (_notas() * 2)[::passo],
        "Valor": [*_valores(), *[0] * N][::passo]})
        for tipo, passo in (("CONTABIL", 1), ("FISCAL", -1)))
    proposta = _montar(c, a, b)
    assert [x["a"] for x in proposta["chave"]] == ["nota"]
    assert proposta["valor"]["clara"] and proposta["contagem"]["emComum"] == N


def test_aliquota_igual_dos_dois_lados(c: Cenario) -> None:
    a, b = (_base(c, tipo, {
        "Linha": [str(i + 1) for i in range(2 * N)], "Nota": (_notas() * 2)[::passo],
        "Alíq.": [1.65] * (2 * N), "Valor": [*_valores(), *[0] * N][::passo]})
        for tipo, passo in (("CONTABIL", 1), ("FISCAL", -1)))
    proposta = _montar(c, a, b)
    assert [x["a"] for x in proposta["chave"]] == ["nota"]
    assert proposta["valor"]["clara"] and _opcoes(proposta) == {("valor", "valor"): N}


def test_titulo_com_acento_chega_a_comparacao(c: Cenario) -> None:
    a, b = _simples(c, de_a={"Divisão": ["10SP"] * N}, de_b={"DIVISAO": ["10SP"] * N})
    assert [x["tituloB"] for x in _montar(c, a, b)["chave"]] == ["Nº da nota", "DIVISAO"]


def test_sem_ligacao(c: Cenario) -> None:
    a, b = _simples(c, de_b={"Nº da nota": _notas(inicio=90000)})
    with pytest.raises(SemProposta) as erro:
        _montar(c, a, b)
    assert str(erro.value) == "Nenhuma coluna liga estas duas bases. Crie a regra à mão."


def _vazia(c: Cenario, tipo: str, periodo: str | None) -> int:
    return c.base(tipo, [["x"], ["1"]], periodo=periodo)


def test_periodo_mais_novo_em_comum(c: Cenario) -> None:
    sugestao = _sugestao(c)
    a1, a2 = _vazia(c, "CONTABIL", "01/2030"), _vazia(c, "CONTABIL", "02/2030")
    b1 = _vazia(c, "FISCAL", "2030-01")
    achadas = sugestao.escolher_bases([a1, a2], [b1])
    assert (achadas.a, achadas.b) == (a1, b1)
    assert achadas.aviso == "A busca usou as bases de 01/2030."
    assert sugestao.escolher_bases([a1], [b1]).aviso is None

    b2, b3 = _vazia(c, "FISCAL", "03/2030"), _vazia(c, "FISCAL", None)
    achadas = sugestao.escolher_bases([a2, a1], [b3, b2])
    assert (achadas.a, achadas.b) == (a2, b3)
    assert achadas.aviso == "As bases podem ser de meses diferentes."

    de_dezembro = [_vazia(c, t, "12/2029") for t in ("CONTABIL", "FISCAL")]
    achadas = sugestao.escolher_bases([a1, de_dezembro[0]], [b1, de_dezembro[1]])
    assert (achadas.a, achadas.b) == (a1, b1)  # o mais novo, e não o importado por último


def test_base_marcada_e_nao_lida_e_dita(c: Cenario) -> None:
    a, b = _vazia(c, "CONTABIL", "01/2030"), _vazia(c, "FISCAL", "01/2030")
    novas = [int(x["id"]) for x in c.bases.create_bases([
        {"tipo": "CONTABIL", "nome": "Razão", "periodo": "02/2030"},
        {"tipo": "FISCAL", "nome": "Livro", "periodo": "02/2030"}])]
    escolher = _sugestao(c).escolher_bases
    usou = "A busca usou as bases de 01/2030. "
    assert escolher([a, novas[0]], [b]).aviso == (
        usou + 'A base "Razão, 02/2030" ainda não foi lida e ficou de fora.')
    assert escolher([a, novas[0]], [b, novas[1]]).aviso == (
        usou + "2 bases marcadas ainda não foram lidas e ficaram de fora.")
    outra = _vazia(c, "FISCAL", "03/2030")
    assert escolher([a, novas[0]], [outra]).aviso == (
        "As bases podem ser de meses diferentes. "
        'A base "Razão, 02/2030" ainda não foi lida e ficou de fora.')


def test_base_lida_de_novo_no_meio_da_busca(
    c: Cenario, monkeypatch: pytest.MonkeyPatch
) -> None:
    a, b = _simples(c)
    original, reler = sugestao_de_regra.parecem_dinheiro, [b]

    def relendo(*args: Any) -> list[str]:
        achadas = original(*args)
        if reler:
            c.ingerir(reler.pop())
        return achadas

    monkeypatch.setattr(sugestao_de_regra, "parecem_dinheiro", relendo)
    proposta = _montar(c, a, b)
    assert not reler and proposta["contagem"]["emComum"] == N
    assert proposta["bases"]["b"]["leituras"] == 1  # a que foi usada; salvar vê que mudou


def test_tabela_que_sumiu(c: Cenario) -> None:
    a, b = _simples(c)
    with c.store.tx() as tx:
        tx.execute("UPDATE bases SET tabela_sqlite='base_9_v9' WHERE id=?", (b,))
    with pytest.raises(SemProposta) as erro:
        _montar(c, a, b)
    assert str(erro.value) == "Uma das bases mudou durante a busca. Procure de novo."


@pytest.mark.parametrize("nome,periodo,sem", [
    ("Razão 01/2030", "01/2030", "Razão"), ("Livro_012030", "01/2030", "Livro"),
    ("01-2030 - Razão", "01/2030", "Razão"), ("Razão (01/2030) SP", "01/2030", "Razão SP"),
    ("Razão_01_2030_SP", "01/2030", "Razão SP"), ("Razão - SP 01/2030", "01/2030", "Razão - SP"),
    ("01/2030", "01/2030", "01/2030"), ("Razão_02/2030_", "01/2030", "Razão_02/2030_"),
    ("Razão 01/2030", None, "Razão 01/2030"),
])
def test_nome_da_regra_sem_o_mes(
    c: Cenario, nome: str, periodo: str | None, sem: str
) -> None:
    a, b = _simples(c)
    with c.store.tx() as tx:
        tx.execute("UPDATE bases SET nome=?, periodo=? WHERE id=?", (nome, periodo, a))
        tx.execute("UPDATE bases SET nome='Livro' WHERE id=?", (b,))
    proposta = _montar(c, a, b, chave=[("nota_fiscal", "n__da_nota")])
    assert proposta["nome"] == f"{sem} × Livro"
    assert proposta["bases"]["a"]["nome"] == nome


def test_so_usa_base_ja_lida(c: Cenario) -> None:
    a, b = _vazia(c, "CONTABIL", "01/2030"), _vazia(c, "FISCAL", "01/2030")
    [nova] = c.bases.create_bases([{"tipo": "CONTABIL", "nome": "n", "periodo": "01/2030"}])
    assert _sugestao(c).escolher_bases([a, nova["id"]], [b]).a == a
    for lado_a in ([nova["id"]], [], [987]):
        with pytest.raises(SemProposta, match="Escolha uma base já lida de cada lado."):
            _sugestao(c).escolher_bases(lado_a, [b])
    with pytest.raises(SemProposta):
        _montar(c, nova["id"], b)


def test_aviso_e_base_sem_nome(c: Cenario) -> None:
    a, b = _simples(c)
    with c.store.tx() as tx:
        tx.execute("UPDATE bases SET nome=NULL WHERE id=?", (a,))
    proposta = _montar(c, a, b, aviso="As bases podem ser de meses diferentes.")
    assert proposta["aviso"] == "As bases podem ser de meses diferentes."
    assert proposta["nome"].startswith(f"Base {a} × ")


def test_sem_coluna_de_dinheiro(c: Cenario) -> None:
    a, b = _simples(c, de_b={"ICMS ST": ["x"] * N})
    proposta = _montar(c, a, b)
    assert [x["a"] for x in proposta["chave"]] == ["nota_fiscal"]
    assert proposta["valor"] == {"clara": False, "opcoes": []}


def test_valor_pedido_vem_contado(c: Cenario) -> None:
    inteiros = [str(10 * i + 10) for i in range(N)]  # sem centavos, não parece dinheiro
    a, b = _simples(c, de_a={"Total": inteiros}, de_b={"Soma": inteiros[:-1] + ["7"]})
    assert ("total", "soma") not in _opcoes(_montar(c, a, b))
    for pedido in ({}, {"chave": [("nota_fiscal", "n__da_nota")]}):
        assert _opcoes(_montar(c, a, b, valor=("total", "soma"), **pedido))["total", "soma"] == 119


def _opcoes(proposta: dict[str, Any]) -> dict[tuple[str, str], int]:
    return {(x["a"], x["b"]): x["batem"] for x in proposta["valor"]["opcoes"]}


def test_chave_trocada_refaz_a_conta(c: Cenario) -> None:
    a, b = _inteira(c)
    etapas: list[str] = []
    so_nota = _montar(c, a, b, chave=[("nota_fiscal", "n__da_nota")], andamento=etapas.append)
    assert [x["a"] for x in so_nota["chave"]] == ["nota_fiscal"]  # não acrescenta colunas
    assert so_nota["contagem"] == {
        "notasA": 130, "emComum": 125, "linhasA": 125, "linhasB": 125, "perdidas": 0}
    assert etapas == ["Comparando os valores"]

    com_divisao = _montar(c, a, b, chave=[("nota_fiscal", "n__da_nota"), ("divis_o", "divis_o")])
    assert com_divisao["contagem"]["perdidas"] == 1
    assert [x["principal"] for x in com_divisao["chave"]] == [True, False]


@pytest.mark.parametrize("pedido", [
    {"chave": [("nota_fiscal", "sumiu")]}, {"chave": []}, {"valor": ('x" OR 1', "icms_st")}])
def test_coluna_que_a_base_nao_tem(c: Cenario, pedido: dict[str, Any]) -> None:
    a, b = _simples(c)
    with pytest.raises(SemProposta):
        _montar(c, a, b, **pedido)


def test_coluna_sem_titulo_pela_letra(c: Cenario) -> None:
    a = c.base("CONTABIL", [["Montante", None, "Texto"],
                            *map(list, zip(_valores(), _notas(), ["x"] * N))])
    b = _base(c, "FISCAL", {"Nº da nota": _notas(), "ICMS ST": _valores()})
    [principal] = _montar(c, a, b)["chave"]
    assert (principal["a"], principal["tituloA"]) == ("col_1", "Sem título, coluna B")


def test_colunas_do_app_ficam_de_fora(c: Cenario) -> None:
    a, b = _simples(c)
    c.bases.definir_coluna_valor(a, "montante")
    c.bases.create_derived(b, "icms_st", "ABS")
    proposta = _montar(c, a, b)
    assert _opcoes(proposta) == {("montante", "icms_st"): 120}
    assert proposta["valor"]["opcoes"][0]["iguaisA"] == []


def test_coluna_marcada_como_dinheiro_e_ponto_de_milhar(c: Cenario) -> None:
    # Sem centavos, só a marca diz que é dinheiro; e "1.250" só é mil com a vírgula na coluna.
    inteiros = [str(1250 + i) for i in range(N)]
    com_ponto = [f"1.{250 + i},00" if i % 2 else f"1.{250 + i}" for i in range(N)]
    a, b = _simples(c, de_a={"Montante": inteiros}, de_b={"ICMS ST": com_ponto})
    assert _opcoes(_montar(c, a, b)) == {}
    c.marcar_monetaria(a, "montante")
    assert _opcoes(_montar(c, a, b)) == {("montante", "icms_st"): 120}
