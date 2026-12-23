"""A classificação de um grupo no motor é a de `domain.matching.classify_group`."""

from __future__ import annotations

import duckdb
import pytest

from altool.domain.matching import classify_group
from altool.engine.conciliacao import KeyDef, conciliar_multichave, distribuicao_status


def _con(a: list[tuple[str, str]], b: list[tuple[str, str]]) -> duckdb.DuckDBPyConnection:
    con = duckdb.connect()
    for t, rows in (("base_a", a), ("base_b", b)):
        con.execute(f"CREATE TABLE {t}(chave VARCHAR, valor VARCHAR)")
        con.executemany(f"INSERT INTO {t} VALUES (?,?)", rows)
    return con


def _conciliar(con: duckdb.DuckDBPyConnection, **kw) -> list[tuple]:  # type: ignore[no-untyped-def]
    conciliar_multichave(con, [KeyDef("CHAVE_1", ["chave"], ["chave"])],
                         value_col_a="valor", value_col_b="valor", **kw)
    return con.execute(
        "SELECT status, grupo, value_a, value_b, difference FROM conciliacao_result ORDER BY origem, row_id"
    ).fetchall()


@pytest.mark.parametrize("soma_a,soma_b,inverter,limite", [
    (1000.0, 1000.0, False, 0), (2000.0, 1000.0, False, 0), (1000.0, 2000.0, False, 0),
    (1010.0, 1000.0, False, 50),
    (1050.0, 1000.0, False, 50),  # borda exata do limite
    (1050.01, 1000.0, False, 50),  # 1 centavo acima
    (1000.0, -1000.0, True, 0),
    (1000.0000005, 1000.0, False, 0),  # borda epsilon
    (12345.67, 12300.0, False, 100),
    (-100.0, -80.0, False, 0),  # compara com sinal: "BASE B MAIOR" (D5)
])
def test_motor_igual_a_regra_pura(soma_a: float, soma_b: float, inverter: bool, limite: float) -> None:
    linhas = _conciliar(_con([("K", repr(soma_a))], [("K", repr(soma_b))]),
                        inverter=inverter, limite=limite)
    e = classify_group(soma_a, soma_b, has_a=True, has_b=True, inverter=inverter, limite=limite)
    assert linhas == [(e.status, e.grupo, e.soma_a, e.soma_b, e.difference)] * 2


def test_sem_par_mostra_o_valor_da_linha() -> None:
    con = _con([("K1", "10")], [("K2", "5")])
    assert [r[2:] for r in _conciliar(con, inverter=True)] == [(10, 0, 10), (0, -5, 5)]
    assert distribuicao_status(con) == {"03_Não Encontrado": 2}
