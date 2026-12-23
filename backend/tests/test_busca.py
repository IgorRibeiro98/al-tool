"""Busca nos resultados: todas as chaves, uma chave ou uma coluna das bases."""

from __future__ import annotations

from typing import Any

import pytest
from cenario import Cenario
from fastapi.testclient import TestClient

from altool.api.app import create_app


@pytest.fixture
def feito(tmp_path):  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    a = c.base("CONTABIL", [
        ["Nota Fiscal", "Pedido", "Valor", "Cliente", "Obs"],
        ["000123", "P1", 10, "D'Ávila", "10% de desconto"],
        ["777", "P2", "1.234,50", "Souza", "100 de desconto"],
        ["888", "P3", 5, "Lima", "a_b"]])
    b = c.base("FISCAL", [
        ["NF", "Pedido", "Valor", "Obs", "Chave NFe"],
        ["55", "P9", 1, "axb", "k1"], ["123", "X", 10, "z", "k2"], ["999", "P2", 1000, "z", "k3"]])
    job = c.conciliar(a, b, chaves=[(["nota_fiscal"], ["nf"]), (["pedido"], ["pedido"])],
                      valor=("valor", "valor"))
    return c, job


def _busca(feito: Any, termo: str, coluna: str | None, **k: Any) -> list[tuple[str, int]]:
    c, job = feito
    r = c.concil.resultado(job, search=termo, search_column=coluna, **k)
    return [(x["origem"], x["row_id"]) for x in r["data"]]


def test_busca_em_todas_as_chaves(feito) -> None:  # type: ignore[no-untyped-def]
    assert _busca(feito, "P2", "__chaves__") == [("A", 1), ("B", 2)]
    assert _busca(feito, "P2", None) == [("A", 1), ("B", 2)]  # é o padrão
    assert _busca(feito, "P2", "CHAVE_1") == []


def test_busca_por_nota_nas_duas_bases_mesmo_com_titulos_diferentes(feito) -> None:  # type: ignore[no-untyped-def]
    assert _busca(feito, "123", "col:Nota Fiscal") == [("A", 0), ("B", 1)]


def test_busca_coluna_so_de_um_lado(feito) -> None:  # type: ignore[no-untyped-def]
    assert _busca(feito, "k3", "col:Chave NFe") == [("B", 2)]
    assert _busca(feito, "souza", "col:Cliente") == [("A", 1)]


def test_busca_normaliza(feito) -> None:  # type: ignore[no-untyped-def]
    assert _busca(feito, " 0000123 ", "col:Nota Fiscal") == [("A", 0), ("B", 1)]
    assert _busca(feito, "000123", "__chaves__") == [("A", 0), ("B", 1)]
    assert _busca(feito, "000", "CHAVE_2") == []  # não vira "0", que acharia quase tudo


def test_busca_valor_como_na_tela(feito) -> None:  # type: ignore[no-untyped-def]
    assert _busca(feito, "1.234,50", "col:Valor") == [("A", 1)]
    assert _busca(feito, "1000,00", "col:Valor") == [("B", 2)]


@pytest.mark.parametrize("termo,coluna,achados", [
    ("10%", "col:Obs", [("A", 0)]),
    ("a_b", "col:Obs", [("A", 2)]),
    ("D'Ávila", "col:Cliente", [("A", 0)]),
    ("\\", "col:Obs", []),
    ('"; DROP TABLE x', "col:Obs", []),
])
def test_busca_com_caracteres_especiais(feito, termo: str, coluna: str, achados: list) -> None:  # type: ignore[no-untyped-def]
    assert _busca(feito, termo, coluna) == achados


def test_busca_soma_ao_filtro_de_status(feito) -> None:  # type: ignore[no-untyped-def]
    assert _busca(feito, "P", "__chaves__", status="03_Não Encontrado") == [("B", 0), ("A", 2)]  # por chave


def test_opcoes_de_busca(feito) -> None:  # type: ignore[no-untyped-def]
    c, job = feito
    opcoes = c.concil.resultado(job)["searchColumns"]
    assert opcoes[:4] == [{"id": "__chaves__", "label": "Todas as chaves"},
                          {"id": "CHAVE_1", "label": "Chave_01"}, {"id": "CHAVE_2", "label": "Chave_02"},
                          {"id": "col:Nota Fiscal", "label": "Nota Fiscal"}]
    rotulos = [o["label"] for o in opcoes[4:]]
    # "NF" já é buscada junto com "Nota Fiscal"; "Pedido" e "Obs", iguais nas duas, uma vez só.
    assert rotulos == ["Pedido", "Valor", "Cliente", "Obs", "ABS", "Inverter", "Chave NFe"]


def test_coluna_desconhecida_responde_400(feito) -> None:  # type: ignore[no-untyped-def]
    c, job = feito
    cliente = TestClient(create_app(store=c.store, data=c.data))
    for coluna in ("col:Nada", "CHAVE_9", "status"):
        r = cliente.get(f"/api/conciliacoes/{job}/resultado", params={"search": "x", "searchColumn": coluna})
        assert r.status_code == 400


def test_job_antigo_so_oferece_chaves(feito) -> None:  # type: ignore[no-untyped-def]
    c, job = feito
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET fotografia=NULL")
    r = c.concil.resultado(job, search="123", search_column="CHAVE_1")
    assert [o["id"] for o in r["searchColumns"]] == ["__chaves__", "CHAVE_1", "CHAVE_2"]
    assert r["total"] == 2


def test_base_excluida_continua_pesquisavel(feito) -> None:  # type: ignore[no-untyped-def]
    c, _job = feito
    c.bases.delete_base(1)
    assert _busca(feito, "souza", "col:Cliente") == [("A", 1)]


def test_paginas_nao_repetem_nem_pulam_linhas(feito) -> None:  # type: ignore[no-untyped-def]
    c, job = feito
    vistas = [(x["origem"], x["row_id"]) for p in range(1, 7)
              for x in c.concil.resultado(job, page=p, page_size=1)["data"]]
    assert vistas == [("A", 0), ("B", 0), ("A", 1), ("B", 1), ("A", 2), ("B", 2)]


def test_chave_exata_vem_primeiro(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    a = c.base("CONTABIL", [["Nota", "Valor"], [19, 1], [9, 2], [90, 3]])
    b = c.base("FISCAL", [["Nota", "Valor"], [9, 2]])
    job = c.conciliar(a, b, chaves=[(["nota"], ["nota"])], valor=("valor", "valor"))
    assert _busca((c, job), "0009", None) == [("A", 1), ("B", 0), ("A", 0), ("A", 2)]
