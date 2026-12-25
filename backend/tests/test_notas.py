"""O resultado com uma linha por nota: os dois lados juntos e a diferença no meio."""

from __future__ import annotations

import json
from typing import Any

import pytest
from cenario import Cenario
from fastapi.testclient import TestClient

from altool.api.app import create_app
from altool.domain.constants import STATUS_FOUND_DIFF
from altool.services import colunas_valor, notas

A = [["Nota", "Fornecedor", "Valor"], ["1", "Ipê", 100], ["2", "Ipê", 50], ["3", "Sul", 10],
     ["3", "Sul", 20], ["4", "Sul", 7], ["6", "Sul", "abc"]]
B = [["NF", "CFOP", "Total"], ["1", "1101", 100], ["2", "1101", 30], ["2", "1556", 15],
     ["3", "1101", 15], ["3", "1101", 15], ["5", "1101", 9]]


@pytest.fixture
def c(tmp_path, monkeypatch) -> Cenario:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("EXPORT_DIR", str(tmp_path / "exports"))
    return Cenario(tmp_path)


def _conciliar(c: Cenario, linhas_a: list = A, linhas_b: list = B, **k: Any) -> int:
    a, b = c.base("CONTABIL", linhas_a), c.base("FISCAL", linhas_b)
    return c.conciliar(a, b, **{"chaves": [(["nota"], ["nf"])], "valor": ("valor", "total"), **k})


@pytest.fixture
def job(c: Cenario) -> int:
    return _conciliar(c)


def _ids(r: Any) -> list[str]:
    return [n["id"] for n in r["data"]]


def _get(c: Cenario, job: int, **params: Any) -> Any:
    cliente = TestClient(create_app(store=c.store, data=c.data))
    return cliente.get(f"/api/conciliacoes/{job}/notas", params=params)


# ------------------------------------------------------------------ a nota


def test_uma_linha_por_nota(c, job) -> None:  # type: ignore[no-untyped-def]
    r = c.concil.notas(job)
    assert [(n["id"], n["situacao"], n["linhasA"], n["linhasB"]) for n in r["data"]] == [
        ("A0", "conc", 1, 1), ("A1", "dif", 1, 2), ("A2", "conc", 2, 2),
        ("A4", "nao", 1, 0), ("A5", "nav", 1, 0), ("B5", "nao", 0, 1)]
    assert r["resumo"]["situacao"] == {"dif": 1, "nao": 2, "nav": 1, "conc": 2}
    assert r["resumo"]["grupo"] == {"a": {}, "b": {}}


def test_nota_com_diferenca(c, job) -> None:  # type: ignore[no-untyped-def]
    r = c.concil.notas(job, situacao="dif", colunas_b=["nf", "cfop"])
    [n] = r["data"]
    assert (n["valorA"], n["valorB"], n["diferenca"], n["chave"], n["chaveValor"]) == (50, 45, 5, "CHAVE_1", "2")
    assert n["b"] == {"nf": "2", "cfop": "1101"}
    assert r["somas"] == {"a": 50, "b": 45, "diferenca": 5} and r["total"] == 1


def test_sem_comparacao_nao_ha_diferenca(c, job) -> None:  # type: ignore[no-untyped-def]
    r = c.concil.notas(job, situacao="nao")
    assert [(n["valorA"], n["valorB"], n["diferenca"]) for n in r["data"]] == [(7, None, None), (None, 9, None)]
    assert r["somas"] == {"a": 7, "b": 9, "diferenca": 0}
    [n] = c.concil.notas(job, situacao="nav", colunas_a=["nota"])["data"]
    # Ilegível: a linha existe, o valor não. O lado que não existe não tem colunas.
    assert (n["linhasA"], n["valorA"], n["valorB"], n["diferenca"]) == (1, None, None, None)
    assert (n["grupo"], n["chave"], n["a"], n["b"]) == ("Valor ilegível", None, {"nota": "6"}, None)


@pytest.mark.parametrize("inverter", [False, True])
def test_somas_batem_com_o_comparativo(c, inverter: bool) -> None:  # type: ignore[no-untyped-def]
    job = _conciliar(c, inverter=inverter)
    r = c.concil.notas(job, situacao="dif")
    cab, *linhas = c.exportar(job, ["comparativo"])["Base_Comparativo.xlsx"]
    inverter_, status = cab.index("Inverter"), cab.index("status")
    no_zip = sum(x[inverter_] for x in linhas if x[status] == STATUS_FOUND_DIFF)
    assert r["somas"]["diferenca"] == sum(n["diferenca"] for n in r["data"]) == no_zip != 0


def test_sinal_invertido(c, job) -> None:  # type: ignore[no-untyped-def]
    assert c.concil.notas(job)["sinalInvertido"] is False
    r = c.concil.notas(_conciliar(c, inverter=True))
    n = r["data"][1]
    assert (r["sinalInvertido"], n["id"], n["valorB"], n["diferenca"]) == (True, "A1", -45, 95)


def test_zero_invertido_nao_vira_menos_zero(c) -> None:  # type: ignore[no-untyped-def]
    job = _conciliar(c, [A[0], ["1", "Ipê", 1]], [B[0], ["9", "1101", 0]], inverter=True)
    [n] = [n for n in c.concil.notas(job)["data"] if n["id"] == "B0"]
    assert str(n["valorB"]) == "0.0"


def test_somas_sem_sobra_de_ponto_flutuante(c) -> None:  # type: ignore[no-untyped-def]
    job = _conciliar(c, [A[0], ["1", "x", 0.1], ["2", "x", 0.2]], [B[0], ["1", "1", 0], ["2", "1", 0]])
    assert c.concil.notas(job)["somas"] == {"a": 0.3, "b": 0, "diferenca": 0.3}


def test_todas_as_linhas_da_nota_concordam(c) -> None:  # type: ignore[no-untyped-def]
    """A consulta lê estes campos de uma linha qualquer da nota; o motor tem de gravar todos iguais."""
    a = [["Nota", "Pedido", "Valor", "Doc", "Est"],
         [1, "p1", 10, 1, None], [1, "p1", 20, 2, None], [1, "p2", 5, 3, None], [2, "p2", 7, 4, None],
         [2, "p3", 7.5, 5, None], [3, "p4", "abc", 6, None], [3, "p4", 40, 7, None], [None, None, 3, 8, None],
         [1, "p1", 30, 90, 91], [1, "p1", -30, 91, None], [2, "p2", 9, 92, 99]]
    b = [["Nota", "Pedido", "Valor", "Canc"],
         [1, "p1", 30, "N"], [9, "p2", 6, "N"], [9, "p2", 6, "N"], [2, "p9", 7, "N"], [2, "p9", 1, "S"],
         [3, "p4", 39.5, "N"], [8, "p8", 1, "N"]]
    job = _conciliar(
        c, a, b, chaves=[(["nota"], ["nota"]), (["pedido"], ["pedido"])], valor=("valor", "valor"),
        limite=1.0, estorno={"coluna_a": "est", "coluna_b": "doc", "coluna_soma": "valor"},
        cancelamento={"coluna_indicador": "canc", "valor_cancelado": "S"})
    por_nota: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for x in c.linhas(job):
        if x["chave_valor"] is not None:
            por_nota.setdefault((x["key_id"], x["chave_valor"]), []).append(x)
    assert max(map(len, por_nota.values())) > 2 and len({k for k, _ in por_nota}) == 2
    for linhas in por_nota.values():
        assert len({tuple(x[k] for k in ("status", "grupo", "value_a", "value_b", "difference"))
                    for x in linhas}) == 1
        assert {x["origem"] for x in linhas} == {"A", "B"}
    soltas = [x for x in c.linhas(job) if x["chave_valor"] is None]
    r = c.concil.notas(job)
    assert r["total"] == len(por_nota) + len(soltas)
    assert sum(n["linhasA"] for n in r["data"]) == 11 and sum(n["linhasB"] for n in r["data"]) == 7


# ------------------------------------------------------------------ busca, filtro e ordem


def test_busca_conta_em_todas_as_situacoes(c, job) -> None:  # type: ignore[no-untyped-def]
    r = c.concil.notas(job, search="2", situacao="conc")
    assert r["resumo"]["situacao"] == {"dif": 1, "nao": 0, "nav": 0, "conc": 0}
    assert (r["data"], r["total"], r["totalPages"], r["somas"]) == ([], 0, 0, {"a": 0, "b": 0, "diferenca": 0})


def test_busca_por_coluna_de_uma_linha_traz_a_nota(c, job) -> None:  # type: ignore[no-untyped-def]
    r = c.concil.notas(job, search="1556", search_column="col:CFOP")
    assert _ids(r) == ["A1"]
    assert (r["data"][0]["linhasB"], r["data"][0]["valorB"]) == (2, 45)  # a nota inteira
    assert r["searchColumns"] == c.concil.resultado(job)["searchColumns"]
    with pytest.raises(ValueError, match="Não dá para buscar"):
        c.concil.notas(job, search="x", search_column="col:Nada")


def test_busca_traz_a_chave_exata_primeiro(c) -> None:  # type: ignore[no-untyped-def]
    job = _conciliar(c, [A[0], ["19", "x", 1], ["9", "x", 2], ["90", "x", 3]], [B[0], ["9", "1", 2]])
    assert _ids(c.concil.notas(job, search="0009")) == ["A1", "A0", "A2"]
    assert _ids(c.concil.notas(job, search="   ")) == ["A0", "A1", "A2"]


def test_busca_mantem_as_maiores_diferencas_primeiro(c) -> None:  # type: ignore[no-untyped-def]
    """Uma chave vazia na linha não pode mandar a nota para o fim."""
    a = [["Nota", "Pedido", "Valor"], ["191", "p1", 10], ["192", None, 5000]]
    b = [["NF", "Pedido", "Total"], ["191", "p1", 5], ["192", None, 1]]
    job = _conciliar(c, a, b, chaves=[(["nota"], ["nf"]), (["pedido"], ["pedido"])])
    for k in ({}, {"search": "19"}, {"search": "19", "search_column": "col:Nota"}):
        r = c.concil.notas(job, ordem="diferenca", **k)
        assert [n["diferenca"] for n in r["data"]] == [4999, 5]


def test_busca_mantem_a_ordem_do_arquivo(c) -> None:  # type: ignore[no-untyped-def]
    """Nem as notas sem par, que não têm chave casada, podem ir para o fim."""
    job = _conciliar(c, [A[0], *([str(n), "x", 1] for n in (190, 191, 192, 193))],
                     [B[0], ["192", "1", 1], ["193", "1", 1]])
    assert _ids(c.concil.notas(job, search="19")) == ["A0", "A1", "A2", "A3"]


def test_maiores_diferencas_primeiro(c) -> None:  # type: ignore[no-untyped-def]
    job = _conciliar(c, [A[0], ["1", "x", 50], ["2", "x", 1], ["3", "x", 900], ["4", "x", 2]],
                     [B[0], ["1", "1", 45], ["2", "1", 10], ["4", "1", 2]])
    r = c.concil.notas(job, situacao="dif", ordem="diferenca")
    assert [(n["id"], n["diferenca"]) for n in r["data"]] == [("A1", -9), ("A0", 5)]
    # Em Todas, a nota sem comparação (900) fica no fim: ela não tem diferença.
    assert _ids(c.concil.notas(job, ordem="diferenca")) == ["A1", "A0", "A3", "A2"]


@pytest.mark.parametrize("k", [{}, {"ordem": "diferenca"}, {"search": "1", "search_column": "col:CFOP"}])
def test_paginas_nao_repetem(c, job, k: dict) -> None:  # type: ignore[no-untyped-def]
    todas = _ids(c.concil.notas(job, **k))
    paginas = [c.concil.notas(job, page=p, page_size=2, **k) for p in (1, 2, 3, 4)]
    assert [i for r in paginas for i in _ids(r)] == todas and len(todas) == len(set(todas)) >= 4
    assert {(r["total"], r["totalPages"]) for r in paginas} == {(len(todas), (len(todas) + 1) // 2)}
    assert all(r["somas"] == paginas[0]["somas"] for r in paginas)


# ------------------------------------------------------------------ colunas


def test_colunas_que_a_tela_mostra_de_saida(c) -> None:  # type: ignore[no-untyped-def]
    """As da primeira chave e as mapeadas vêm na frente, nesta ordem; o valor já tem a sua coluna."""
    a = [["Cliente", "Obs", "Data", "Nota", "Valor"], ["x", "o", "2025-01-02", "1", 10]]
    b = [["Total", "Entrada", "NF", "Nome"], [10, "2025-01-02", "1", "x"]]
    job = _conciliar(c, a, b, chaves=[(["valor", "nota"], ["total", "nf"]), (["obs"], ["nome"])], mapeamento=[
        {"coluna_contabil": "data", "coluna_fiscal": "entrada"},
        {"coluna_contabil": "valor", "coluna_fiscal": "total"},
        {"coluna_contabil": "cliente", "coluna_fiscal": "nome"}])
    colunas = c.concil.notas(job)["colunas"]
    assert [(x["titulo"], x["padrao"]) for x in colunas["a"]] == [
        ("Nota", True), ("Data", True), ("Cliente", True), ("Obs", False), ("Valor", False),
        ("ABS", False), ("Inverter", False)]
    assert [x["titulo"] for x in colunas["b"] if x["padrao"]] == ["NF", "Entrada", "Nome"]
    assert colunas["a"][4] == {"nome": "valor", "titulo": "Valor", "monetaria": True, "padrao": False}


def test_coluna_monetaria_vem_como_numero(c, job) -> None:  # type: ignore[no-untyped-def]
    r = c.concil.notas(job, colunas_a=["valor", "fornecedor"], colunas_b=["total"])
    assert [n["a"] for n in r["data"]] == [
        {"valor": 100, "fornecedor": "Ipê"}, {"valor": 50, "fornecedor": "Ipê"},
        {"valor": 10, "fornecedor": "Sul"}, {"valor": 7, "fornecedor": "Sul"},
        {"valor": "abc", "fornecedor": "Sul"}, None]
    assert r["data"][1]["b"] == {"total": 30} and isinstance(r["data"][1]["b"]["total"], float)
    assert c.concil.notas(job)["data"][0]["a"] == {}  # nenhuma coluna pedida


def test_ponto_de_milhar_e_lido_pela_coluna_inteira(c) -> None:  # type: ignore[no-untyped-def]
    a = c.base("CONTABIL", [], ext="csv", texto="Nota;Valor;Taxa\n1;1.234;1.234\n2;5,50;87.35\n")
    c.marcar_monetaria(a, "taxa")
    b = c.base("FISCAL", [["NF", "Total"], ["1", 1234], ["2", 5.5]])
    job = c.conciliar(a, b, chaves=[(["nota"], ["nf"])], valor=("valor", "total"))
    [n] = c.concil.notas(job, colunas_a=["valor", "taxa"], page_size=1)["data"]
    assert (n["valorA"], n["a"]) == (1234, {"valor": 1234, "taxa": 1.234})


def test_coluna_desconhecida(c, job) -> None:  # type: ignore[no-untyped-def]
    for k in ({"colunas_a": ['x"; DROP']}, {"colunas_b": ["fornecedor"]}):
        with pytest.raises(ValueError, match="não existe"):
            c.concil.notas(job, **k)
    assert _get(c, job, colunasA='x"; DROP').status_code == 400
    assert c.concil.notas(job)["total"] == 6


# ------------------------------------------------------------------ outros tipos de rodada


def test_varios_periodos(c) -> None:  # type: ignore[no-untyped-def]
    cab = ["Nota", "Valor"]
    a = c.base("CONTABIL", [cab, [1, 10], [7, 70]], periodo="2025-01")
    jan, mar = (c.base("FISCAL", [cab, *x], periodo=p) for x, p in (
        ([[1, 4], [7, 70]], "2025-01"), ([[1, 6], [8, 5]], "2025-03")))
    job = c.conciliar(a, jan, chaves=[(["nota"], ["nota"])], valor=("valor", "valor"), basesFiscais=[jan, mar])
    r = c.concil.notas(job, colunas_b=["valor", "base_de_origem", "periodo_da_base"])
    assert [(n["id"], n["situacao"], n["linhasB"], n["valorB"], n["b"]) for n in r["data"]] == [
        ("A0", "conc", 2, 10, {"valor": 4, "base_de_origem": "FISCAL 2", "periodo_da_base": "2025-01"}),
        ("A1", "conc", 1, 70, {"valor": 70, "base_de_origem": "FISCAL 2", "periodo_da_base": "2025-01"}),
        ("B3", "nao", 1, 5, {"valor": 5, "base_de_origem": "FISCAL 3", "periodo_da_base": "2025-03"})]
    assert "Período da base" in [x["titulo"] for x in r["colunas"]["b"]]


def test_base_excluida(c, job) -> None:  # type: ignore[no-untyped-def]
    k = {"colunas_a": ["fornecedor", "valor"], "colunas_b": ["cfop"], "search": "sul", "search_column": "col:Fornecedor"}
    antes = c.concil.notas(job, **k)
    c.bases.delete_base(1)
    c.bases.delete_base(2)
    assert c.concil.notas(job, **k) == antes and _ids(antes) == ["A2", "A4", "A5"]


def test_sem_fotografia(c, job) -> None:  # type: ignore[no-untyped-def]
    antes = c.concil.notas(job)
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET fotografia=NULL")
    r = c.concil.notas(job, colunas_a=["valor", "nota"], colunas_b=["nf"])
    assert r["colunas"]["a"] == [
        {"nome": n, "titulo": n, "monetaria": False, "padrao": True} for n in ("nota", "valor")]
    assert [(n["a"], n["b"]) for n in r["data"]][1:] == [
        ({"nota": "2", "valor": "50"}, {"nf": "2"}), ({"nota": "3", "valor": "10"}, {"nf": "3"}),
        ({"nota": "4", "valor": "7"}, None), ({"nota": "6", "valor": "abc"}, None), (None, {"nf": "5"})]
    assert (_ids(r), r["resumo"], r["somas"]) == (_ids(antes), antes["resumo"], antes["somas"])
    with pytest.raises(ValueError, match="não existe"):
        c.concil.notas(job, colunas_a=["fornecedor"])  # não está no JSON da linha


def _so_uma_etapa(c: Cenario, etapa: str) -> int:
    """O cenário de test_etapas_isoladas.py."""
    a = c.base("CONTABIL", [["Doc", "Estorno c/", "Valor"], [90, 91, 5], [91, 90, -5], [92, None, 7], [93, 94, 1]])
    b = c.base("FISCAL", [["NF", "Canc", "ICMS"], [1, "S", 10], [2, "N", 20], [3, "s ", 30]])
    e = c.configs.create_estorno(nome="e", coluna_a="estorno_c_", coluna_b="doc", coluna_soma="valor")
    x = c.configs.create_cancelamento(nome="c", coluna_indicador="canc", valor_cancelado="S")
    return c.rodar({"etapas": [etapa], **(
        {"configEstornoId": e["id"], "baseContabilId": a} if etapa == "estorno"
        else {"configCancelamentoId": x["id"], "baseFiscalId": b})})


def test_so_estorno(c) -> None:  # type: ignore[no-untyped-def]
    job = _so_uma_etapa(c, "estorno")
    r = c.concil.notas(job)
    assert r["resumo"]["grupo"] == {"a": {"Conciliado_Estorno": 2, "": 1, "Documentos estornados": 1}, "b": {}}
    assert [(n["situacao"], n["chave"], n["valorA"], n["diferenca"]) for n in r["data"]] == [
        ("conc", None, 5, 0), ("conc", None, -5, 0), (None, None, 7, None), ("nav", None, 1, None)]
    assert [x["nome"] for x in r["colunas"]["a"] if x["padrao"]] == ["estorno_c_", "doc"]
    assert r["colunas"]["b"] == []
    assert c.concil.notas(job, grupo="")["total"] == 1
    assert _ids(c.concil.notas(job, grupo="Documentos estornados", lado="a")) == ["A3"]
    assert c.concil.notas(job, lado="b")["total"] == 0
    assert _get(c, job, grupo="").json()["total"] == 1  # vazio na URL é "Sem marca"


def test_so_cancelamento(c) -> None:  # type: ignore[no-untyped-def]
    r = c.concil.notas(_so_uma_etapa(c, "cancelamento"), lado="b", colunas_b=["canc"])
    assert r["resumo"]["grupo"] == {"a": {}, "b": {"NF Cancelada": 2, "": 1}}
    # Esta rodada não tem coluna de valor: o zero que o motor grava não é um valor.
    assert [(n["id"], n["valorB"], n["b"]) for n in r["data"]] == [
        ("B0", None, {"canc": "S"}), ("B1", None, {"canc": "N"}), ("B2", None, {"canc": "s "})]


def test_contar_da_o_mesmo_resumo(c, job) -> None:  # type: ignore[no-untyped-def]
    for j, linhas in ((job, {"a": 6, "b": 6}), (_so_uma_etapa(c, "estorno"), {"a": 4, "b": 0})):
        with c.data.ler() as con:
            contagem = notas.contar(con, f"conciliacao_result_{j}")
        assert sum(g["notas"] for g in contagem.pop("grupos")) == c.concil.notas(j)["total"]
        assert contagem == {**c.concil.notas(j)["resumo"], "linhas": linhas}


# ------------------------------------------------------------------ uma nota


def _uma(c: Cenario, job: int, nota: str, **params: Any) -> Any:
    cliente = TestClient(create_app(store=c.store, data=c.data))
    return cliente.get(f"/api/conciliacoes/{job}/notas/{nota}", params=params)


def _campo(n: Any, titulo_a: str | None, titulo_b: str | None) -> Any:
    [campo] = [x for x in n["campos"] if (x["tituloA"], x["tituloB"]) == (titulo_a, titulo_b)]
    return campo


def test_nota_com_duas_linhas_fiscais(c, job) -> None:  # type: ignore[no-untyped-def]
    r = _uma(c, job, "A1", colunasA=["fornecedor", "nota", "valor"], colunasB=["cfop", "total"])
    assert r.status_code == 200
    assert r.json() == {
        "id": "A1", "situacao": "dif", "grupo": "Encontrado com diferença, BASE A MAIOR",
        "chave": "CHAVE_1", "nomeDaChave": "Nota", "valorA": 50, "valorB": 45, "diferenca": 5,
        "totalA": 1, "totalB": 2,
        "campos": [
            {"tituloA": "Nota", "tituloB": "NF", "a": "2", "b": "2", "igual": None, "valor": False},
            {"tituloA": "Valor", "tituloB": "Total", "a": 50, "b": 45, "igual": False, "valor": True},
            {"tituloA": "Fornecedor", "tituloB": None, "a": "Ipê", "b": None, "igual": None, "valor": False},
            {"tituloA": None, "tituloB": "CFOP", "a": None, "b": "1101", "igual": None, "valor": False}],
        "linhasA": [{"rowId": 1, "base": "CONTABIL 1", "periodo": None, "valor": 50,
                     "valores": {"fornecedor": "Ipê", "nota": "2", "valor": 50}}],
        "linhasB": [
            {"rowId": 1, "base": "FISCAL 2", "periodo": None, "valor": 30,
             "valores": {"cfop": "1101", "total": 30}},
            {"rowId": 2, "base": "FISCAL 2", "periodo": None, "valor": 15,
             "valores": {"cfop": "1556", "total": 15}}]}


@pytest.mark.parametrize("k", [{}, {"inverter": True}])
def test_nota_concorda_com_a_lista(c, k: dict) -> None:  # type: ignore[no-untyped-def]
    job = _conciliar(c, **k)
    campos = ("id", "situacao", "grupo", "chave", "valorA", "valorB", "diferenca")
    for n in c.concil.notas(job)["data"]:
        d = c.concil.nota(job, n["id"])
        assert [d[x] for x in campos] == [n[x] for x in campos]
        assert (d["totalA"], d["totalB"]) == (n["linhasA"], n["linhasB"])
        assert (len(d["linhasA"]), len(d["linhasB"])) == (n["linhasA"], n["linhasB"])


def test_qualquer_linha_abre_a_nota(c, job) -> None:  # type: ignore[no-untyped-def]
    a2 = c.concil.nota(job, "A2")
    for outra in ("A3", "B3", "B4", "A02"):
        assert c.concil.nota(job, outra) == a2
    assert a2["id"] == "A2"
    assert c.concil.nota(job, "B5")["id"] == "B5"


def test_sem_par(c, job) -> None:  # type: ignore[no-untyped-def]
    n = c.concil.nota(job, "A4")
    assert (n["linhasB"], n["totalB"], n["nomeDaChave"], n["diferenca"]) == ([], 0, None, None)
    assert n["campos"] == [
        {"tituloA": "Nota", "tituloB": "NF", "a": "4", "b": None, "igual": None, "valor": False},
        {"tituloA": "Valor", "tituloB": "Total", "a": 7, "b": None, "igual": None, "valor": True}]


@pytest.mark.parametrize("nota", [
    "A999", "X1", "A1;", "A", "a1", "A-1", "A99999999999999999999",
    pytest.param("A" + "9" * 5000, id="5000 algarismos")])
def test_nota_que_nao_existe_responde_404(c, job, nota: str) -> None:  # type: ignore[no-untyped-def]
    r = _uma(c, job, nota)
    assert r.status_code == 404 and r.json()["error"]


def test_sem_resultado_a_nota_responde_404(c, job) -> None:  # type: ignore[no-untyped-def]
    # Um app só: ao subir, ele dá como falho o job que ficou pela metade.
    cliente = TestClient(create_app(store=c.store, data=c.data))

    def abrir(j: int) -> int:
        return cliente.get(f"/api/conciliacoes/{j}/notas/A0").status_code

    assert abrir(999) == 404
    for status, esperado in (("PENDING", 404), ("RUNNING", 404), ("FAILED", 200)):
        with c.store.tx() as con:
            con.execute("UPDATE jobs_conciliacao SET status=?", (status,))
        assert abrir(job) == esperado, status  # o que falhou depois de gravar o resultado abre
    with c.data.use() as con:
        con.execute(f'DROP TABLE "conciliacao_result_{job}"')
    assert abrir(job) == 404


def test_base_excluida_do_banco_na_nota(c, job, caplog) -> None:  # type: ignore[no-untyped-def]
    with c.data.use() as con:
        con.execute('DROP TABLE "base_1_v1"')
    assert _uma(c, job, "A0").status_code == 404
    assert "base_1_v1" in caplog.text


def test_coluna_desconhecida_na_nota(c, job) -> None:  # type: ignore[no-untyped-def]
    for k in ({"colunasA": 'x"; DROP'}, {"colunasB": "fornecedor"}):
        r = _uma(c, job, "A0", **k)
        assert r.status_code == 400 and "não existe" in r.json()["error"]


def test_leitura_normalizada_nao_diverge(c) -> None:  # type: ignore[no-untyped-def]
    a = [["Nota", "Data", "Valor"], ["000123", "02/01/2025", 10]]
    b = [["NF", "Entrada", "Total"], ["123", "2025-01-03", 10]]
    job = _conciliar(c, a, b, mapeamento=[
        {"coluna_contabil": "data", "coluna_fiscal": "entrada"},
        {"coluna_contabil": "nota", "coluna_fiscal": "nf"},
        {"coluna_contabil": "valor", "coluna_fiscal": "total"}])
    n = c.concil.nota(job, "A0", colunas_a=["data", "valor"], colunas_b=["entrada", "total"])
    assert [(x["tituloA"], x["tituloB"], x["igual"]) for x in n["campos"]] == [
        ("Nota", "NF", True), ("Data", "Entrada", False), ("Valor", "Total", True)]
    assert (_campo(n, "Nota", "NF")["a"], _campo(n, "Nota", "NF")["b"]) == ("000123", "123")


def test_nome_da_chave_e_valor_dentro_da_chave(c) -> None:  # type: ignore[no-untyped-def]
    a = [["Nota Fiscal", "Valor"], ["1", 10]]
    b = [["NF", "Total"], ["1", 10]]
    job = _conciliar(c, a, b, chaves=[(["nota_fiscal", "valor"], ["nf", "total"])])
    n = c.concil.nota(job, "A0")
    assert n["nomeDaChave"] == "Nota Fiscal e Valor"
    # O par de valores não se repete.
    assert [x["tituloA"] for x in n["campos"]] == ["Nota Fiscal", "Valor"]


def test_no_maximo_50_linhas_por_lado(c) -> None:  # type: ignore[no-untyped-def]
    job = _conciliar(c, [A[0], *(["1", "x", 1] for _ in range(60))], [B[0], ["1", "1", 60]])
    n = c.concil.nota(job, "A59", colunas_a=["nota"])
    assert (n["id"], n["totalA"], n["valorA"]) == ("A0", 60, 60)
    assert [x["rowId"] for x in n["linhasA"]] == list(range(50))
    with c.data.ler() as con:
        foto = json.loads(c.store.query_one("SELECT fotografia FROM jobs_conciliacao")["fotografia"])
        curta = notas.uma(con, tabela=f"conciliacao_result_{job}", foto=foto, nota_id="A0", limite=2)
    assert curta is not None and (len(curta["linhasA"]), curta["totalA"]) == (2, 60)


def test_valor_ilegivel_mostra_o_texto(c, job) -> None:  # type: ignore[no-untyped-def]
    n = c.concil.nota(job, "A5")
    assert (n["grupo"], n["valorA"], n["valorB"]) == ("Valor ilegível", None, None)
    assert n["linhasA"][0]["valor"] == "abc"
    assert _campo(n, "Valor", "Total") == {
        "tituloA": "Valor", "tituloB": "Total", "a": "abc", "b": None, "igual": None, "valor": True}


def test_valor_vazio_vale_zero(c) -> None:  # type: ignore[no-untyped-def]
    job = _conciliar(c, [A[0], ["1", "x", None], ["1", "x", 5]], [B[0], ["1", "1", 5]])
    n = c.concil.nota(job, "A0")
    assert [x["valor"] for x in n["linhasA"]] == [0, 5] and n["valorA"] == 5


def test_sinal_invertido_na_nota(c) -> None:  # type: ignore[no-untyped-def]
    n = c.concil.nota(_conciliar(c, inverter=True), "A1", colunas_b=["total"])
    assert [x["valor"] for x in n["linhasB"]] == [-30, -15]
    assert [x["valores"]["total"] for x in n["linhasB"]] == [30, 15]  # a coluna, como está na base
    assert _campo(n, "Valor", "Total")["b"] == n["valorB"] == -45


def test_varios_periodos_na_nota(c) -> None:  # type: ignore[no-untyped-def]
    cab = ["Nota", "Valor"]
    a = c.base("CONTABIL", [cab, [1, 10]], periodo="2025-01")
    jan, mar = (c.base("FISCAL", [cab, *x], periodo=p) for x, p in (
        ([[1, 4]], "2025-01"), ([[1, 6]], "2025-03")))
    job = c.conciliar(a, jan, chaves=[(["nota"], ["nota"])], valor=("valor", "valor"), basesFiscais=[jan, mar])
    n = c.concil.nota(job, "A0")
    assert [(x["base"], x["periodo"], x["valor"], x["valores"]) for x in n["linhasA"]] == [
        ("CONTABIL 1", "2025-01", 10, {})]
    assert [(x["base"], x["periodo"], x["valor"], x["valores"]) for x in n["linhasB"]] == [
        ("FISCAL 2", "2025-01", 4, {}), ("FISCAL 3", "2025-03", 6, {})]


def test_nota_sem_fotografia(c, job) -> None:  # type: ignore[no-untyped-def]
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET fotografia=NULL")
    n = c.concil.nota(job, "A1", colunas_a=["nota"], colunas_b=["nf"])
    assert (n["nomeDaChave"], n["chave"], n["valorA"], n["valorB"]) == (None, "CHAVE_1", 50, 45)
    assert n["campos"] == [
        {"tituloA": None, "tituloB": None, "a": 50, "b": 45, "igual": False, "valor": True},
        {"tituloA": "nota", "tituloB": None, "a": "2", "b": None, "igual": None, "valor": False},
        {"tituloA": None, "tituloB": "nf", "a": None, "b": "2", "igual": None, "valor": False}]
    # Só com uma linha no lado se sabe o valor dela: o resultado guarda a soma.
    assert n["linhasA"] == [{"rowId": 1, "base": None, "periodo": None, "valor": 50, "valores": {"nota": "2"}}]
    assert [(x["valor"], x["valores"]) for x in n["linhasB"]] == [(None, {"nf": "2"})] * 2
    with pytest.raises(ValueError, match="não existe"):
        c.concil.nota(job, "A1", colunas_a=["fornecedor"])


def test_nota_de_rodada_sem_conciliar(c) -> None:  # type: ignore[no-untyped-def]
    estorno = c.concil.nota(_so_uma_etapa(c, "estorno"), "A0")
    assert [(x["tituloA"], x["tituloB"], x["a"], x["igual"]) for x in estorno["campos"]] == [("Valor", None, 5, None)]
    assert (estorno["linhasA"][0]["valor"], estorno["linhasB"]) == (5, [])
    cancelada = c.concil.nota(_so_uma_etapa(c, "cancelamento"), "B0", colunas_b=["canc"])
    assert cancelada["campos"] == [{"tituloA": None, "tituloB": "Canc", "a": None, "b": "S", "igual": None, "valor": False}]
    assert (cancelada["id"], cancelada["linhasB"][0]["valor"]) == ("B0", None)


def _x(c: Cenario, valores: list[tuple[str, str]], marcada: str = "ab", *, chave: bool = True) -> int:
    """Uma nota por par de textos, na coluna X, que é parte da chave ou só mapeada."""
    bases = {}
    for i, (lado, tipo) in enumerate((("a", "CONTABIL"), ("b", "FISCAL"))):
        texto = "Nota;X;Valor\n" + "".join(f"{k};{v[i]};1\n" for k, v in enumerate(valores))
        bases[lado] = c.base(tipo, [], ext="csv", texto=texto)
        if lado in marcada:
            c.marcar_monetaria(bases[lado], "x")
    cols = ["nota", "x"] if chave else ["nota"]
    return c.conciliar(bases["a"], bases["b"], chaves=[(cols, cols)], valor=("valor", "valor"),
                       mapeamento=None if chave else [{"coluna_contabil": "x", "coluna_fiscal": "x"}])


@pytest.mark.parametrize("marcada,a,b", [
    ("a", "1234", "1.234"), ("b", "1.234", "1234"), ("a", "1.234", "1.234"), ("ab", "1.234", "1.234"),
    ("ab", "2.675", "2.68")])
def test_chave_monetaria_casada_nao_diverge(c, marcada: str, a: str, b: str) -> None:  # type: ignore[no-untyped-def]
    # A segunda linha diz que as colunas usam ponto de milhar, menos no meio centavo.
    outra = [] if a == "2.675" else [("1.234,56", "1.234,56")]
    n = c.concil.nota(_x(c, [(a, b), *outra], marcada), "A0")
    assert (n["situacao"], n["totalB"]) == ("conc", 1)
    assert _campo(n, "X", "X")["igual"] is True


@pytest.mark.parametrize("marcada", ["a", "b", "ab"])
def test_mapeada_monetaria_le_como_o_motor(c, marcada: str) -> None:  # type: ignore[no-untyped-def]
    """O motor lê 2,68 de "2,675" e 2675 de "2.675" numa coluna com ponto de milhar."""
    job = _x(c, [("2,675", "2.675"), ("1.234,56", "1.234,56")], marcada, chave=False)
    assert _campo(c.concil.nota(job, "A0"), "X", "X")["igual"] is False


_COM_MILHAR = ["10", "010", "1.234", "1234", "1.234,56", "1234,56", "R$ 10,00", "(5,00)", "-5",
               "01/02/2025", "2025-02-01", "2,675", "2,68", "ab 1", "AB  1"]
_COM_PONTO = ["10", "1.234", "1,234.56", "1234.56", "2.675", "2.68", "-5.00", "(5,00)", "007", "7"]


@pytest.mark.parametrize("textos", [_COM_MILHAR, _COM_PONTO], ids=["milhar", "ponto"])
@pytest.mark.parametrize("marcada", ["", "a", "b", "ab"])
def test_par_da_chave_que_casou_nunca_diverge(c, textos: list[str], marcada: str) -> None:  # type: ignore[no-untyped-def]
    job = _x(c, [(a, b) for a in textos for b in textos], marcada)
    casadas = [n["id"] for n in c.concil.notas(job, page_size=1000)["data"]
               if n["linhasA"] == 1 == n["linhasB"]]
    assert len(casadas) >= len(set(textos)) - 3
    for nota in casadas:
        campos = c.concil.nota(job, nota)["campos"]
        assert [x["igual"] for x in campos if not x["valor"]] == [True, True], campos


def test_diferenca_no_limite_do_motor_e_igual(c) -> None:  # type: ignore[no-untyped-def]
    job = _conciliar(c, [A[0], ["1", "x", 2.000001]], [B[0], ["1", "1", 2]])
    n = c.concil.nota(job, "A0")
    assert n["situacao"] == "conc" and _campo(n, "Valor", "Total")["igual"] is True


def test_chave_com_coluna_que_saiu_da_lista(c) -> None:  # type: ignore[no-untyped-def]
    """Trocar a coluna de valor tira `ABS` da lista, mas não da tabela, e a chave segue valendo."""
    cab = ["Nota", "Valor", "ICMS"]
    a, b = c.base("CONTABIL", [cab, ["1", -10, 2]]), c.base("FISCAL", [cab, ["1", 10, 2]])
    for coluna in ("valor", "icms"):
        for base in (a, b):
            colunas_valor.definir(c.store, c.data, base, coluna)
    assert "abs_valor" not in [x["sqlite_name"] for x in c.bases.get_columns(a)]
    job = c.conciliar(a, b, chaves=[(["nota", "abs_valor"], ["nota", "abs_valor"])], valor=("icms", "icms"))
    r = _uma(c, job, "A0")
    assert r.status_code == 200
    assert r.json()["nomeDaChave"] == "Nota e abs_valor"
    campo = _campo(r.json(), "abs_valor", "abs_valor")
    assert campo["igual"] is True and campo["a"] is not None


# ------------------------------------------------------------------ API


def test_api(c, job) -> None:  # type: ignore[no-untyped-def]
    r = _get(c, job, situacao="dif", colunasA=["nota", "valor"], colunasB="cfop", pageSize=10)
    assert r.status_code == 200
    assert r.json() == c.concil.notas(
        job, situacao="dif", colunas_a=["nota", "valor"], colunas_b=["cfop"], page_size=10)
    assert r.json()["data"][0]["a"] == {"nota": "2", "valor": 50}
    assert _get(c, job, situacao="", lado="").json()["total"] == 6  # vazio é Todas
    assert _get(c, 999).status_code == 404


@pytest.mark.parametrize("params", [
    {"situacao": "xx"}, {"lado": "c"}, {"ordem": "nome"}, {"page": 0}, {"pageSize": 0},
    {"page": 10**19}, {"page": 10**17, "pageSize": 1000}, {"pageSize": 10**19}])
def test_filtro_invalido_responde_400(c, job, params: dict) -> None:  # type: ignore[no-untyped-def]
    """Com ou sem resultado para mostrar."""
    for status in ("DONE", "PENDING", "RUNNING", "FAILED"):
        with c.store.tx() as con:
            con.execute("UPDATE jobs_conciliacao SET status=?", (status,))
        if status == "FAILED":
            with c.data.use() as con:
                con.execute(f'DROP TABLE "conciliacao_result_{job}"')
        r = _get(c, job, **params)
        assert r.status_code == 400 and r.json()["error"], status


def test_busca_em_coluna_que_nao_existe_responde_400(c, job) -> None:  # type: ignore[no-untyped-def]
    assert _get(c, job, search="x", searchColumn="col:Nada").status_code == 400


def test_pagina_depois_do_fim(c, job) -> None:  # type: ignore[no-untyped-def]
    for k in ({"page": 2}, {"page": 10**12}):
        r = _get(c, job, **k).json()
        assert (r["data"], r["total"], r["totalPages"]) == ([], 6, 1)
    assert _get(c, job, pageSize=10**9).json()["data"] == c.concil.notas(job)["data"]


def test_tabela_excluida_responde_404(c, job) -> None:  # type: ignore[no-untyped-def]
    with c.data.use() as con:
        con.execute(f'DROP TABLE "conciliacao_result_{job}"')
    assert _get(c, job).status_code == 404


def test_base_da_fotografia_excluida_responde_404(c, job, caplog) -> None:  # type: ignore[no-untyped-def]
    with c.data.use() as con:
        con.execute('DROP TABLE "base_1_v1"')
    assert _get(c, job, colunasA="nota").status_code == 404
    assert "base_1_v1" in caplog.text
    # Sem pedir coluna, nada sai da base, e o resultado continua abrindo.
    assert [n["a"] for n in _get(c, job).json()["data"]] == [{}] * 5 + [None]


@pytest.mark.parametrize("status", ["PENDING", "RUNNING", "FAILED"])
def test_sem_resultado_ainda_responde_vazio(c, job, status: str) -> None:  # type: ignore[no-untyped-def]
    cheia = c.concil.notas(job)
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET status=?", (status,))
    if status == "FAILED":
        assert c.concil.notas(job) == cheia  # falhou depois de gravar o resultado
        with c.data.use() as con:
            con.execute(f'DROP TABLE "conciliacao_result_{job}"')
    r = c.concil.notas(job, page_size=20, colunas_a=["fornecedor"])
    assert r == {
        "page": 1, "pageSize": 20, "total": 0, "totalPages": 0,
        "resumo": {"situacao": {"dif": 0, "nao": 0, "nav": 0, "conc": 0}, "grupo": {"a": {}, "b": {}}},
        "somas": {"a": 0, "b": 0, "diferenca": 0}, "colunas": {"a": [], "b": []},
        "searchColumns": [], "sinalInvertido": False, "data": []}
    assert r.keys() == cheia.keys()
