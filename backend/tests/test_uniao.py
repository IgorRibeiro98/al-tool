"""Várias bases do mesmo lado numa tabela só."""

from __future__ import annotations

import duckdb

from altool.engine.uniao import Parte, unir_bases


def _con(**tabelas: list[tuple]) -> duckdb.DuckDBPyConnection:
    """Cada tabela é [cabeçalho, linhas...]."""
    con = duckdb.connect()
    for nome, (cab, *linhas) in tabelas.items():
        con.execute(f'CREATE TABLE {nome}({", ".join(f"{c} VARCHAR" for c in cab)})')
        if linhas:
            con.executemany(f"INSERT INTO {nome} VALUES ({','.join('?' * len(cab))})", linhas)
    return con


def _parte(i: int, tabela: str, periodo: str | None = None) -> Parte:
    return Parte(i, f"Base {tabela}", periodo, tabela)


def test_une_pelo_nome() -> None:
    con = _con(jan=[("nota", "valor"), ("1", "10")], mar=[("valor", "nota"), ("20", "2")])
    assert unir_bases(con, [_parte(1, "jan", "2025-01"), _parte(2, "mar")], "u") == {}
    cur = con.execute("SELECT * FROM u ORDER BY rowid")
    assert [d[0] for d in cur.description] == ["nota", "valor", "base_de_origem", "periodo_da_base"]
    assert cur.fetchall() == [("1", "10", "Base jan", "2025-01"), ("2", "20", "Base mar", None)]


def test_coluna_ausente_fica_vazia_e_e_relatada() -> None:
    con = _con(a=[("nota", "obs"), ("1", "x")], b=[("nota", "cfop"), ("2", "5102")], c=[("nota", "cfop")])
    assert unir_bases(con, [_parte(1, "a"), _parte(2, "b"), _parte(3, "c")], "u") == {
        "obs": ["Base b", "Base c"], "cfop": ["Base a"]}
    assert con.execute("SELECT nota, obs, cfop FROM u ORDER BY rowid").fetchall() == [
        ("1", "x", None), ("2", None, "5102")]


def test_total_e_ordem_das_linhas() -> None:
    con = _con(a=[("n",), *((str(i),) for i in range(3000))], b=[("n",), *((str(i),) for i in range(3000, 5000))])
    unir_bases(con, [_parte(1, "a"), _parte(2, "b")], "u")
    unir_bases(con, [_parte(1, "a"), _parte(2, "b")], "u")  # refazer substitui, não soma
    assert [r[0] for r in con.execute("SELECT n FROM u WHERE rowid >= 0 ORDER BY rowid").fetchall()] == [
        str(i) for i in range(5000)]


def test_nome_com_aspas_e_coluna_ja_existente() -> None:
    con = _con(a=[("nota", "base_de_origem"), ("1", "z")], b=[("nota",), ("2",)])
    unir_bases(con, [Parte(1, "D'Ávila", "2025-01", "a"), _parte(2, "b")], "u")
    assert con.execute("SELECT base_de_origem, base_de_origem_2 FROM u ORDER BY rowid").fetchall() == [
        ("z", "D'Ávila"), (None, "Base b")]


def test_cada_base_mantem_a_sua_leitura_de_numeros() -> None:
    """Em `a`, "1.234" é mil e tantos (decimal com vírgula); em `b`, é um e pouco."""
    con = _con(a=[("v",), ("1.234",), ("0,50",), ("abc",), ("",)], b=[("v",), ("1.234",), ("9.5",)])
    unir_bases(con, [_parte(1, "a"), _parte(2, "b")], "u", {"v"})
    assert [r[0] for r in con.execute("SELECT v FROM u ORDER BY rowid").fetchall()] == [
        "1234.0", "0.5", "abc", "", "1.234", "9.5"]
