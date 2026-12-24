"""Atribuição: regras puras (domain) + engine set-based (modos de escrita, prioridade)."""

from __future__ import annotations

import duckdb
import pytest

from altool.domain.atribuicao import is_empty_value, normalize_import_value
from altool.engine.atribuicao import (
    MODE_ONLY_EMPTY,
    MODE_OVERWRITE,
    AtribKey,
    AtribuicaoConfig,
    aplicar_no_destino,
    atribuir,
)

# --------------------------------------------------------------- domain puro


@pytest.mark.parametrize(
    "val,expected",
    [
        (None, True), ("", True), ("   ", True),
        ("null", True), ("NULL", True), ("Null", True),
        ("0", True), ("0.00", True), (0, True),
        ("0.0", False), ("x", False), ("5", False), ("100,50", False),
    ],
)
def test_is_empty_value(val: object, expected: bool) -> None:
    assert is_empty_value(val) is expected


@pytest.mark.parametrize(
    "val,expected",
    [(None, None), ("", None), ("  ", None), ("null", None), ("  x  ", "x"), ("5", "5"),
     ("0", "0"), ("0.00", "0.00")],  # zero na origem é um valor, não falta dele
)
def test_normalize_import_value(val: object, expected: str | None) -> None:
    assert normalize_import_value(val) == expected


# --------------------------------------------------------------- engine


def _con(origem, destino):  # type: ignore[no-untyped-def]
    con = duckdb.connect()
    con.execute("CREATE TABLE base_origem(k1 VARCHAR, k2 VARCHAR, nome VARCHAR, valor VARCHAR)")
    con.execute("CREATE TABLE base_destino(k1 VARCHAR, k2 VARCHAR, nome VARCHAR, valor VARCHAR)")
    con.executemany("INSERT INTO base_origem VALUES (?,?,?,?)", origem)
    con.executemany("INSERT INTO base_destino VALUES (?,?,?,?)", destino)
    return con


K1 = AtribKey("CHAVE_1", ["k1"], ["k1"])


def test_overwrite() -> None:
    con = _con(
        origem=[("A", "", "ORIG", "100")],
        destino=[("A", "", "DEST", "")],
    )
    r = atribuir(
        con,
        AtribuicaoConfig(keys=[K1], selected_columns=["nome", "valor"], mode=MODE_OVERWRITE),
    )
    assert r.linhas == 1
    row = con.execute("SELECT nome, valor FROM atribuicao_result").fetchone()
    assert row == ("ORIG", "100")  # ambos sobrescritos


def test_only_empty() -> None:
    con = _con(
        origem=[("A", "", "ORIG", "100")],
        destino=[("A", "", "DEST", "")],  # nome não-vazio, valor vazio
    )
    atribuir(
        con,
        AtribuicaoConfig(keys=[K1], selected_columns=["nome", "valor"], mode=MODE_ONLY_EMPTY),
    )
    row = con.execute("SELECT nome, valor FROM atribuicao_result").fetchone()
    assert row == ("DEST", "100")  # nome mantido, valor preenchido


def test_only_empty_trata_zero_como_vazio() -> None:
    # '0' e '0.00' contam como vazio (isEmptyValue).
    con = _con(origem=[("A", "", "X", "999")], destino=[("A", "", "0", "0.00")])
    atribuir(
        con,
        AtribuicaoConfig(keys=[K1], selected_columns=["nome", "valor"], mode=MODE_ONLY_EMPTY),
    )
    assert con.execute("SELECT nome, valor FROM atribuicao_result").fetchone() == ("X", "999")


def test_prioridade_uma_atribuicao_por_destino() -> None:
    # D0 casa na CHAVE_1 (k1=A) com O0; NÃO deve ser re-atribuído pela CHAVE_2 (k2=M) com O1.
    con = _con(
        origem=[("A", "Z", "VIA_K1", "10"), ("Q", "M", "VIA_K2", "20")],
        destino=[("A", "M", "DEST", "")],
    )
    keys = [AtribKey("CHAVE_1", ["k1"], ["k1"]), AtribKey("CHAVE_2", ["k2"], ["k2"])]
    atribuir(
        con,
        AtribuicaoConfig(keys=keys, selected_columns=["nome"], mode=MODE_OVERWRITE),
    )
    rows = con.execute("SELECT matched_key, nome FROM atribuicao_result").fetchall()
    assert len(rows) == 1
    assert rows[0] == ("CHAVE_1", "VIA_K1")  # resolvido pela prioridade


def _atribuir(origem, destino, *, sel=("nome",), modo=MODE_OVERWRITE, chaves=(K1,)):  # type: ignore[no-untyped-def]
    """(resultado, {linha do destino: valores finais})."""
    con = _con(origem, destino)
    r = atribuir(con, AtribuicaoConfig(keys=chaves, selected_columns=sel, mode=modo))
    cols = ", ".join(sel)
    linhas = {x[0]: x[1:] for x in con.execute(
        f"SELECT dest_row_id, {cols} FROM atribuicao_result").fetchall()}
    return r, linhas


def _avisos(r):  # type: ignore[no-untyped-def]
    return {a.codigo: a for a in r.avisos}


# ------------------------------------------------------------ chave normalizada


@pytest.mark.parametrize("vazio", ["NULL", "null", "", "  ", None])
def test_null_nao_casa(vazio: str | None) -> None:
    r, linhas = _atribuir([(vazio, "", "ORIG", "1")], [(vazio, "", "DEST", "")])
    assert (r.linhas, linhas) == (0, {})


@pytest.mark.parametrize("origem,destino", [
    ("000123", "123"), ("2025-12-16", "16/12/2025"), (" abc ", "ABC")])
def test_formatos_diferentes_casam(origem: str, destino: str) -> None:
    assert _atribuir([(origem, "", "ORIG", "1")], [(destino, "", "DEST", "")])[1] == {0: ("ORIG",)}


def test_parte_vazia_de_chave_composta_nao_casa() -> None:
    k = AtribKey("CHAVE_1", ["k1", "k2"], ["k1", "k2"])
    assert _atribuir([("A", "NULL", "ORIG", "1")], [("A", "NULL", "DEST", "")], chaves=[k])[1] == {}


def test_coluna_de_valor_na_chave_compara_como_numero() -> None:
    k = AtribKey("CHAVE_1", ["k1"], ["k1"], valores=[True])
    assert _atribuir([("1.234,50", "", "ORIG", "1")], [("1234.5", "", "", "")], chaves=[k])[1] == {
        0: ("ORIG",)}


def test_chave_com_tamanhos_diferentes_e_recusada() -> None:
    k = AtribKey("CHAVE_1", ["k1", "k2"], ["k1"])
    with pytest.raises(ValueError, match="CHAVE_1"):
        _atribuir([("A", "B", "ORIG", "1")], [("A", "", "DEST", "")], chaves=[k])


# ------------------------------------------------------- não apagar, não adivinhar


@pytest.mark.parametrize("vazio", ["", "NULL", None])
def test_origem_vazia_nao_apaga(vazio: str | None) -> None:
    r, linhas = _atribuir([("A", "", vazio, "100")], [("A", "", "X", "")])
    assert linhas == {0: ("X",)}
    assert r.origem_vazia == {"nome": 1}
    assert _avisos(r)["ORIGEM_VAZIA"].severidade == "info"


def test_zero_na_origem_e_copiado() -> None:
    assert _atribuir([("A", "", "O", "0")], [("A", "", "D", "7")], sel=("valor",))[1] == {0: ("0",)}


def test_origem_repetida_igual_atribui() -> None:
    r, linhas = _atribuir(
        [("A", "", "MESMO", "1"), ("A", "", " MESMO ", "2"), ("A", "", "", "3")],
        [("A", "", "DEST", "")])
    assert linhas == {0: ("MESMO",)}
    assert (r.ambiguas, r.origem_vazia) == ({}, {})


def test_origem_repetida_diferente_nao_atribui() -> None:
    """A decisão é por coluna: `valor` é igual nas duas linhas e entra."""
    r, linhas = _atribuir(
        [("A", "", "UM", "9"), ("A", "", "DOIS", "9")], [("A", "", "DEST", "")],
        sel=("nome", "valor"))
    assert linhas == {0: ("DEST", "9")}
    assert r.ambiguas == {"nome": 1}
    aviso = _avisos(r)["ATRIBUICAO_AMBIGUA"]
    assert (aviso.severidade, aviso.quantidade) == ("alerta", 1)
    assert aviso.exemplos == [
        {"coluna": "nome", "chave": "A", "valores": "DOIS; UM", "linhas do destino": 1}]


def test_quantidade_do_aviso_conta_linhas_e_nao_colunas() -> None:
    r, _ = _atribuir(
        [("A", "", "UM", "1"), ("A", "", "DOIS", "2")], [("A", "", "D", ""), ("A", "", "E", "")],
        sel=("nome", "valor"))
    assert r.ambiguas == {"nome": 2, "valor": 2}
    assert _avisos(r)["ATRIBUICAO_AMBIGUA"].quantidade == 2


def test_destino_preenchido_nao_gera_aviso_em_somente_vazios() -> None:
    r, linhas = _atribuir([("A", "", "UM", ""), ("A", "", "DOIS", "")], [("A", "", "DEST", "5")],
                          sel=("nome", "valor"), modo=MODE_ONLY_EMPTY)
    assert linhas == {0: ("DEST", "5")}
    assert r.avisos == []


def test_coluna_nova_sem_valor_fica_nula() -> None:
    con = _con([("A", "", "", "1")], [("A", "", "DEST", "")])
    con.execute("ALTER TABLE base_origem ADD COLUMN nova VARCHAR")
    atribuir(con, AtribuicaoConfig(keys=[K1], selected_columns=["nova"]))
    aplicar_no_destino(con, ["nova"], table_destino="base_destino", result="atribuicao_result")
    assert con.execute("SELECT nova FROM base_destino").fetchall() == [(None,)]


def test_coluna_que_nao_existe_na_origem_e_recusada() -> None:
    con = _con([("A", "", "", "1")], [("A", "", "DEST", "")])
    with pytest.raises(ValueError, match="sumiu"):
        atribuir(con, AtribuicaoConfig(keys=[K1], selected_columns=["sumiu"]))


def test_sem_correspondencia_avisa() -> None:
    r, _ = _atribuir([("A", "", "O", "1")], [("A", "", "", ""), ("B", "", "", ""), (None, "", "", "")])
    aviso = _avisos(r)["SEM_CORRESPONDENCIA"]
    assert (aviso.severidade, aviso.quantidade) == ("info", 2)
    assert {"chave": "B", "linhas do destino": 1} in aviso.exemplos


@pytest.mark.parametrize("mode", [MODE_OVERWRITE, MODE_ONLY_EMPTY])
@pytest.mark.parametrize("existe", [False, True])
@pytest.mark.parametrize("colunas", [
    ["matched_key"], ["dest_row_id"], ["orig_row_id"], ["chave_1"], ["chave_1_1", "chave_1"],
    ["matched_key", "matched_key_1"], ["matched_key_1", "matched_key", "dest_row_id"],
])
def test_coluna_com_nome_de_coluna_do_resultado_grava_o_valor_dela(
    colunas: list[str], existe: bool, mode: str
) -> None:
    con = duckdb.connect()
    nomes = "".join(f', "{c}" VARCHAR' for c in colunas)
    con.execute(f"CREATE TABLE base_origem(k1 VARCHAR{nomes})")
    con.execute(f"CREATE TABLE base_destino(k1 VARCHAR{nomes if existe else ''})")
    # A linha do par não é a mesma dos dois lados: um número de linha não passa por valor.
    for k in ("B", "A"):
        con.execute("INSERT INTO base_origem VALUES (?" + ",?" * len(colunas) + ")",
                    [k, *(f"{k}-{c}" for c in colunas)])
    vazio = ["0"] * len(colunas) if existe else []
    con.executemany("INSERT INTO base_destino VALUES (?" + ",?" * len(vazio) + ")",
                    [["A", *vazio], ["C", *vazio]])
    atribuir(con, AtribuicaoConfig(keys=[K1], selected_columns=colunas, mode=mode))
    aplicar_no_destino(con, colunas, table_destino="base_destino", result="atribuicao_result")
    lidas = ", ".join(f'"{c}"' for c in colunas)
    assert con.execute(f"SELECT {lidas} FROM base_destino ORDER BY k1").fetchall() == [
        tuple(f"A-{c}" for c in colunas), tuple("0" if existe else None for _ in colunas)]
