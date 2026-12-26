"""Que colunas ligam as duas bases, só pelos dados."""

from __future__ import annotations

import random
from collections.abc import Iterator, Sequence
from dataclasses import replace

import duckdb
import pytest

from altool.engine import cruzamento
from altool.engine.conciliacao import KeyDef, conciliar_multichave
from altool.engine.cruzamento import (
    Descartadas,
    Ligacao,
    descartadas,
    escolher_principal,
    ligacoes,
    protecoes,
)
from altool.engine.data_store import DuckDBStore
from altool.engine.notas_da_chave import Contagem, Lado, contar, perdidas
from altool.engine.valores_da_regra import OpcaoDeValor, Valores, numeros, valores

N = 120


@pytest.fixture
def con() -> Iterator[duckdb.DuckDBPyConnection]:
    with duckdb.connect() as c:
        yield c


def _lado(
    con: duckdb.DuckDBPyConnection, tabela: str, dinheiro: Sequence[str] = (),
    **colunas: Sequence[object],
) -> Lado:
    """Cria a tabela, com uma lista de células por coluna."""
    con.execute(f'CREATE TABLE "{tabela}" ({", ".join(f"{c} VARCHAR" for c in colunas)})')
    con.executemany(f'INSERT INTO "{tabela}" VALUES ({", ".join("?" * len(colunas))})',
                    [list(linha) for linha in zip(*colunas.values(), strict=True)])
    return Lado(tabela, tuple(colunas), frozenset(dinheiro), frozenset(), frozenset())


def _notas(n: int = N, inicio: int = 1000) -> list[str]:
    return [str(inicio + i) for i in range(n)]


def _divisoes(n: int = N) -> list[str]:
    return [f"{10 + i % 3}SP" for i in range(n)]


def _valores(n: int = N) -> list[str]:
    return [f"{7 * i + 5}.{i % 90 + 10}" for i in range(n)]


def _pares(achadas: list[Ligacao]) -> list[tuple[str, str]]:
    return [x.par for x in achadas]


def test_acha_a_nota_com_zeros_a_esquerda(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", nota=[f"000{x}" for x in _notas(130)], texto=["x"] * 130)
    # A mesma nota em duas linhas conta uma vez; vazia não é nota.
    nf = [*_notas(150, 1010), "1010", "001011", "", " ", "NULL", None]
    b = _lado(con, "b", nf=nf, obs=["y"] * len(nf))
    assert ligacoes(con, a, b) == [Ligacao(("nota", "nf"), em_comum=120, de_a=130, de_b=150)]


def test_coluna_de_poucos_codigos_nao_ganha(con: duckdb.DuckDBPyConnection) -> None:
    codigos = [str(i % 5) for i in range(N)]
    a = _lado(con, "a", cod=codigos, nota=_notas())
    b = _lado(con, "b", cod=codigos, nf=_notas())
    assert _pares(ligacoes(con, a, b)) == [("nota", "nf")]


def test_coluna_de_dinheiro_nao_liga(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", ["valor"], valor=_valores())
    b = _lado(con, "b", ["total"], total=_valores())
    assert ligacoes(con, a, b) == []


def _juntas(*partes: Sequence[str]) -> list[str]:
    return ["_".join(p) for p in zip(*partes, strict=True)]


def test_chave_pronta_perde_para_as_partes(con: duckdb.DuckDBPyConnection) -> None:
    periodo, divisao, nota = ["2025-12"] * N, _divisoes(), _notas()
    chave = _juntas(periodo, divisao, nota)
    a = _lado(con, "a", chave=chave, periodo=periodo, divisao=divisao, nota=nota)
    b = _lado(con, "b", chave=chave, periodo=periodo, divisao=divisao, nf=nota)
    assert _pares(ligacoes(con, a, b)) == [("nota", "nf")]


def test_periodo_de_um_mes_so_tambem_e_parte(con: duckdb.DuckDBPyConnection) -> None:
    periodo, nota = ["2025-12"] * N, _notas()
    chave = _juntas(periodo, nota)
    a = _lado(con, "a", chave=chave, periodo=periodo, nota=nota)
    b = _lado(con, "b", chave=chave, periodo=periodo, nf=nota)
    assert descartadas(con, a).juntam == {"chave"}
    assert _pares(ligacoes(con, a, b)) == [("nota", "nf")]


def test_so_a_chave_pronta_liga(con: duckdb.DuckDBPyConnection) -> None:
    periodo, divisao, nota = ["2025-12"] * N, _divisoes(), _notas()
    chave = _juntas(periodo, divisao, nota)
    a = _lado(con, "a", periodo=periodo, divisao=divisao, nota=nota, chave=chave)
    b = _lado(con, "b", periodo=periodo, divisao=divisao, chave=chave)
    assert _pares(ligacoes(con, a, b)) == [("chave", "chave")]


@pytest.mark.parametrize("escrito,na_chave", [
    ("{:.2f}", "{:.2f}"), ("{:.2f}", "{:.2f}v"), ("{:.1f}", "{:.2f}v"), ("-{:.2f}", "{:.2f}"),
    ("{:,.2f}", "{:.2f}"), ("{:.2f}", "{:g}"),
])
def test_chave_com_o_valor_nunca_aparece(
    con: duckdb.DuckDBPyConnection, escrito: str, na_chave: str
) -> None:
    numeros = [1000.5 + 11 * i for i in range(N)]
    valor = [escrito.format(x) for x in numeros]
    chave = _juntas(["2025-12"] * N, _notas(), [
        na_chave.removesuffix("v").format(x).replace(".", "," if na_chave[-1] == "v" else ".")
        for x in numeros])
    a = _lado(con, "a", ["valor"], periodo=["2025-12"] * N, nota=_notas(), valor=valor, chave=chave)
    b = _lado(con, "b", chave=chave)
    assert descartadas(con, a).com_valor == {"chave"}
    assert ligacoes(con, a, b) == []


def test_chave_com_valor_brasileiro(con: duckdb.DuckDBPyConnection) -> None:
    valor = [f"1.{100 + i},56" for i in range(N)]
    a = _lado(con, "a", ["valor"], valor=valor, chave=_juntas(_notas(), valor))
    assert descartadas(con, a).com_valor == {"chave"}


def test_quantidade_quase_sempre_1_nao_condena_a_nota(con: duckdb.DuckDBPyConnection) -> None:
    nota = [f"{x}-1" for x in _notas()]
    a = _lado(con, "a", ["qtd"], nota=nota, qtd=["1"] * (N - 1) + ["2.5"])
    b = _lado(con, "b", nf=nota)
    assert _pares(ligacoes(con, a, b)) == [("nota", "nf")]


def _recusa(con: duckdb.DuckDBPyConnection, chave: list[str], **dinheiro: Sequence[object]) -> None:
    """`chave` tem o valor da linha: some dos dois lados, e a nota continua sendo a ligação."""
    nota = _notas(len(chave))
    a = _lado(con, "a", list(dinheiro), chave=chave, nota=nota, **dinheiro)
    b = _lado(con, "b", list(dinheiro), chave=chave, nf=nota, **dinheiro)
    assert descartadas(con, a).com_valor == {"chave"}
    assert _pares(ligacoes(con, a, b)) == [("nota", "nf")]


@pytest.mark.parametrize("zero", ["0", ""])
def test_imposto_quase_sempre_zero_na_chave(con: duckdb.DuckDBPyConnection, zero: str) -> None:
    st = [f"{i}.37" if i % 13 == 0 else "0" for i in range(1000)]
    chave = _juntas([f"000{x}" for x in _notas(1000)], [zero if x == "0" else x for x in st])
    _recusa(con, chave, valor=_valores(1000), st=st)


@pytest.mark.parametrize("vazio", ["", "0.00", None])
def test_debito_e_credito_em_colunas_separadas(
    con: duckdb.DuckDBPyConnection, vazio: str | None
) -> None:
    valor = _valores(400)
    _recusa(con, _juntas(_notas(400), valor),
            debito=[x if i % 2 else vazio for i, x in enumerate(valor)],
            credito=[vazio if i % 2 else x for i, x in enumerate(valor)])


def test_valor_vazio_em_parte_das_linhas(con: duckdb.DuckDBPyConnection) -> None:
    valor = ["" if i % 10 == 0 else x for i, x in enumerate(_valores(400))]
    _recusa(con, _juntas(_notas(400), valor), valor=valor)


@pytest.mark.parametrize("valor,na_chave", [
    ("{}.45678", "{},45678"), ("{}.45678000000001", "{},45678"), ("1{}.56", "1.{},56")])
def test_valor_escrito_como_o_excel_brasileiro(
    con: duckdb.DuckDBPyConnection, valor: str, na_chave: str
) -> None:
    numeros = range(200, 200 + N)
    _recusa(con, _juntas(_notas(), [na_chave.format(x) for x in numeros]),
            valor=[valor.format(x) for x in numeros])


def test_copia_inteira_do_valor_nao_liga(con: duckdb.DuckDBPyConnection) -> None:
    inteiros = [str(5000 + 7 * i) for i in range(N)]
    _recusa(con, inteiros, valor=[f"{x}.00" for x in inteiros])


def test_valor_colado_na_nota(con: duckdb.DuckDBPyConnection) -> None:
    # Um terço dos valores é inteiro, e neles a chave não tem separador.
    valor = [f"{5 + i}" if i % 3 == 0 else f"{5 + i},{i % 90 + 10}" for i in range(400)]
    _recusa(con, [n + v for n, v in zip(_notas(400), valor)], valor=valor)


def test_parte_com_zeros_a_esquerda(con: duckdb.DuckDBPyConnection) -> None:
    ano, nota = ["2025"] * N, _notas()
    chave = _juntas(ano, [f"00{x}" for x in nota])
    a = _lado(con, "a", chave=chave, ano=ano, nota=nota)
    b = _lado(con, "b", chave=chave, ano=ano, nf=nota)
    assert descartadas(con, a).juntam == {"chave"}
    assert _pares(ligacoes(con, a, b)) == [("nota", "nf")]


def test_nota_data_e_periodo_ficam(con: duckdb.DuckDBPyConnection) -> None:
    n = 1000
    dinheiro: dict[str, Sequence[object]] = {
        "valor": _valores(n),
        "qtd": ["1" if i % 25 else "2.5" for i in range(n)],
        "caixas": ["1" if i % 3 else str(i % 7) for i in range(n)],
        "extra": ["0" if i % 25 else "1" for i in range(n)],
        "raro": [None if i % 200 else "1" for i in range(n)],
        "aliquota": ["12" if i % 5 else "18" for i in range(n)],
        "icms": [f"{i % 40}.{i % 9}0" if i % 2 else "0" for i in range(n)],
    }
    a = _lado(con, "a", list(dinheiro), nota=_notas(n, 5000), serie=[f"{x}-1" for x in _notas(n)],
              zero=[f"{x}-0" for x in _notas(n)],
              data=[f"2025-12-{i % 28 + 1:02d}" for i in range(n)],
              periodo=["2025-12" if i % 2 else "2025-11" for i in range(n)], **dinheiro)
    assert descartadas(con, a) == Descartadas(frozenset(), frozenset())


def test_poucas_linhas_nao_descartam_a_nota(con: duckdb.DuckDBPyConnection) -> None:
    n = 6000
    nota = [f"{10000 + i}-{i % 3 + 1}" for i in range(n)]
    imp: list[object] = [None] * n
    # A amostra pega uma linha a cada duas: vê o 1 e o 2, que batem com o final, e não o 7.5.
    imp[0], imp[4], imp[5] = "1", "2", "7.5"
    a = _lado(con, "a", ["imp"], nota=nota, imp=imp)
    b = _lado(con, "b", nf=nota)
    assert descartadas(con, a) == Descartadas(frozenset(), frozenset())
    assert _pares(ligacoes(con, a, b)) == [("nota", "nf")]


def test_um_valor_colado_nao_descarta_a_nota(con: duckdb.DuckDBPyConnection) -> None:
    n = 1000
    nota = [f"NF{10001 + i}.{i % 9 + 1}" for i in range(n)]
    nota[500] = "NF10501.2"
    a = _lado(con, "a", ["imp"], nota=nota, imp=["1.2" if i == 500 else "0" for i in range(n)])
    b = _lado(con, "b", nf=nota)
    assert _pares(ligacoes(con, a, b)) == [("nota", "nf")]


def test_data_com_aliquota_igual_ao_dia_ou_ao_mes(con: duckdb.DuckDBPyConnection) -> None:
    data = ["2025-12-05", "2025-12-18"] * 60
    aliquota: list[object] = [None] * N
    aliquota[:4] = ["12", "18", "12", "18"]
    a = _lado(con, "a", ["aliquota"], data=data, aliquota=aliquota)
    assert descartadas(con, a) == Descartadas(frozenset(), frozenset())


@pytest.mark.parametrize("linhas,descarta", [(9, False), (10, True)])
def test_dez_linhas_bastam_para_descartar(
    con: duckdb.DuckDBPyConnection, linhas: int, descarta: bool
) -> None:
    st = [f"{i}.37" if i < linhas else "0" for i in range(N)]
    a = _lado(con, "a", ["st"], chave=_juntas([f"N{x}" for x in _notas()], st), st=st)
    assert descartadas(con, a) == Descartadas(frozenset({"chave"} if descarta else ()), frozenset())


@pytest.mark.parametrize("zeros", ["", "000"])
def test_chave_com_imposto_raro_ainda_junta_outras(
    con: duckdb.DuckDBPyConnection, zeros: str
) -> None:
    n = 1000
    st = [f"{i}.37" if i % 200 == 0 else "0" for i in range(n)]
    chave = _juntas([zeros + x for x in _notas(n)], st)
    a = _lado(con, "a", ["st"], chave=chave, nota=_notas(n), st=st)
    b = _lado(con, "b", ["st"], chave=chave, nf=_notas(n), st=st)
    assert descartadas(con, a) == Descartadas(frozenset(), frozenset({"chave"}))
    assert _pares(ligacoes(con, a, b)) == [("nota", "nf")]


@pytest.mark.parametrize("zeros", ["", "000"])
@pytest.mark.parametrize("sem_imposto,cada,imposto", [
    (None, 200, "{}.37"), (None, 500, "{}.37"), ("0", 200, "{}.37"), ("0", 500, "{}.37"),
    ("0", 50, "10.00")])
def test_chave_com_imposto_raro_e_vazio_junta_outras(
    con: duckdb.DuckDBPyConnection, zeros: str, sem_imposto: str | None, cada: int, imposto: str
) -> None:
    n = 1000
    # `=A2&"_"&B2`, com a célula do imposto vazia em quase todas: "1000_".
    st = [imposto.format(i + 5) if i % cada == 0 else "" for i in range(n)]
    chave = _juntas([zeros + x for x in _notas(n)], st)
    coluna = [x or sem_imposto for x in st]
    a = _lado(con, "a", ["st"], chave=chave, nota=_notas(n), st=coluna)
    b = _lado(con, "b", ["st"], chave=chave, nf=_notas(n), st=coluna)
    assert descartadas(con, a) == Descartadas(frozenset(), frozenset({"chave"}))
    assert _pares(ligacoes(con, a, b)) == [("nota", "nf")]


def test_nota_com_evidencia_fraca_vem_antes_do_cliente(con: duckdb.DuckDBPyConnection) -> None:
    n = 1000
    nota = [f"{x}-{i % 3 + 1}" for i, x in enumerate(_notas(n))]
    imp = [str(i % 3 + 1) if i < 5 else None for i in range(n)]
    a = _lado(con, "a", ["imp"], cliente=[str(70000 + i % 200) for i in range(n)],
              nota=nota, imp=imp)
    b = _lado(con, "b", cliente=[str(70080 + i % 200) for i in range(n)], nf=nota)
    assert _pares(ligacoes(con, a, b)) == [("nota", "nf"), ("cliente", "cliente")]


def test_serie_numa_coluna_nao_rebaixa_a_nota(con: duckdb.DuckDBPyConnection) -> None:
    n = 1000
    serie = [str(i % 3 + 1) for i in range(n)]
    nota = [f"{x}-{s}" for x, s in zip(_notas(n), serie, strict=True)]
    imp = [x if i < 5 else None for i, x in enumerate(serie)]
    a = _lado(con, "a", ["imp"], cliente=[str(70000 + i % 200) for i in range(n)],
              nota=nota, serie=serie, imp=imp)
    b = _lado(con, "b", cliente=[str(70080 + i % 200) for i in range(n)], nf=nota)
    assert _pares(ligacoes(con, a, b)) == [("nota", "nf"), ("cliente", "cliente")]


def test_copias_da_nota_nao_se_excluem(con: duckdb.DuckDBPyConnection) -> None:
    nota = [f"NF-{x}" for x in _notas()]
    a = _lado(con, "a", nota=nota, copia=nota, numero=_notas(), numero_2=_notas())
    b = _lado(con, "b", nf=nota)
    # `NF-1000` contém `1000`, que está em duas colunas, mas é um valor só.
    assert descartadas(con, a).juntam == set()
    assert _pares(ligacoes(con, a, b)) == [("nota", "nf"), ("copia", "nf")]


def test_pedaco_sem_separador_nao_e_parte(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", doc=[f"X{x}9 É{d}" for x, d in zip(_notas(), _divisoes())],
              nota=_notas(), divisao=_divisoes())
    assert descartadas(con, a).juntam == set()


def test_traco_de_celula_vazia_nao_e_parte(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", ["juros"], doc=[f"NF - {x}" for x in _notas()], numero=_notas(),
              juros=["-"] * N, obs=["-"] * N)
    assert descartadas(con, a).juntam == set()


def test_uma_parte_precisa_variar(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", doc=[f"10-SP-{x}" for x in _notas()], cod=["10"] * N, uf=["SP"] * N)
    assert descartadas(con, a).juntam == set()


@pytest.mark.parametrize("fora,junta", [(6, True), (7, False)])
def test_junta_em_95_por_cento_das_preenchidas(
    con: duckdb.DuckDBPyConnection, fora: int, junta: bool
) -> None:
    chave = _juntas(_divisoes(), _notas())
    chave[:fora] = ["OUTRA-COISA"] * fora
    # Vazias não contam.
    a = _lado(con, "a", divisao=[*_divisoes(), "10SP"], nota=[*_notas(), "9"], chave=[*chave, ""])
    assert descartadas(con, a).juntam == ({"chave"} if junta else set())


@pytest.mark.parametrize("em_comum,total,liga", [
    (99, 99, False), (100, 201, False), (100, 200, True)])
def test_menos_de_100_ou_de_metade_nao_liga(
    con: duckdb.DuckDBPyConnection, em_comum: int, total: int, liga: bool
) -> None:
    a = _lado(con, "a", nota=_notas(total))
    b = _lado(con, "b", nf=_notas(total + 50, 1000 + total - em_comum))
    esperada = [Ligacao(("nota", "nf"), em_comum, total, total + 50)] if liga else []
    assert ligacoes(con, a, b) == esperada


def test_mais_valores_em_comum_pesam(con: duckdb.DuckDBPyConnection) -> None:
    lote = [str(50000 + i % 100) for i in range(400)]
    a = _lado(con, "a", lote=lote, nota=_notas(400))
    b = _lado(con, "b", lote=lote, nf=[*_notas(380), *_notas(20, 9000)])
    assert _pares(ligacoes(con, a, b)) == [("nota", "nf"), ("lote", "lote")]


def test_empate_vem_na_ordem_da_planilha(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", z=_notas(), y=_notas())
    b = _lado(con, "b", w=_notas(), c=_notas())
    assert _pares(ligacoes(con, a, b)) == [("z", "w"), ("z", "c"), ("y", "w"), ("y", "c")]


def test_base_vazia_ou_sem_colunas(con: duckdb.DuckDBPyConnection) -> None:
    a, vazia = _lado(con, "a", nota=_notas()), _lado(con, "b", nf=[""])
    con.execute("DELETE FROM b")
    assert ligacoes(con, a, vazia) == ligacoes(con, vazia, a) == []
    assert ligacoes(con, a, Lado("b", (), frozenset(), frozenset(), frozenset())) == []


def test_amostra_nao_muda_as_contagens(
    con: duckdb.DuckDBPyConnection, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(cruzamento, "AMOSTRA", 50)
    chave = _juntas(_divisoes(1000), _notas(1000))
    a = _lado(con, "a", divisao=_divisoes(1000), nota=_notas(1000), chave=chave)
    b = _lado(con, "b", nf=_notas(1000, 1001), chave=chave)
    assert ligacoes(con, a, b) == [Ligacao(("nota", "nf"), 999, 1000, 1000)]


def _principal(con: duckdb.DuckDBPyConnection, a: Lado, b: Lado) -> tuple[str, str]:
    with numeros(con, a, b) as lidos:
        par, achados = escolher_principal(con, a, b, ligacoes(con, a, b), lidos)
        assert achados == valores(con, a, b, [par])
    return par


def _batem(con: duckdb.DuckDBPyConnection, a: Lado, b: Lado) -> dict[tuple[str, str], int]:
    """Por ligação, as notas que batem na melhor coluna de valor."""
    return {x.par: max((max(v.batem, v.trocado) for v in valores(con, a, b, [x.par]).opcoes),
                       default=0) for x in ligacoes(con, a, b)}


def _embaralhar(celulas: Sequence[str]) -> list[str]:
    """As mesmas, em outra ordem, sempre a mesma; o tamanho não é múltiplo de 7."""
    return [celulas[i * 7 % len(celulas)] for i in range(len(celulas))]


def test_numero_da_linha_perde_para_a_nota(con: duckdb.DuckDBPyConnection) -> None:
    n = 600
    a = _lado(con, "a", ["valor"], seq=_notas(2 * n, 1), nota=_notas(n) * 2,
              valor=_valores(n) + ["0"] * n)
    b = _lado(con, "b", ["total"], linha=_notas(1201, 1), nf=_embaralhar([*_notas(n) * 2, "9"]),
              total=_embaralhar([*_valores(n), *["0"] * n, "3.33"]))
    assert ligacoes(con, a, b)[0].par == ("seq", "linha")
    assert _principal(con, a, b) == ("nota", "nf")


def test_nota_em_sequencia_ganha_do_cliente(con: duckdb.DuckDBPyConnection) -> None:
    n = 600
    cliente = [str(70000 + i % 150) for i in range(n)]
    a = _lado(con, "a", ["valor"], cliente=cliente, nota=_notas(n, 1), valor=_valores(n))
    b = _lado(con, "b", ["total"], cliente=cliente, nf=_notas(n, 1), total=_valores(n))
    assert _principal(con, a, b) == ("nota", "nf")


def test_nota_e_chave_de_acesso_ficam_na_ordem_da_planilha(
    con: duckdb.DuckDBPyConnection
) -> None:
    acesso = [f"35{i:042d}" for i in range(N)]
    a = _lado(con, "a", ["valor"], nota=_notas(), acesso=acesso, valor=_valores())
    b = _lado(con, "b", ["total"], acesso=acesso, nf=_notas(), total=_valores())
    assert _principal(con, a, b) == ("nota", "nf")


@pytest.mark.parametrize("notas,ganha", [(100, "lote"), (101, "nota")])
def test_so_perde_para_mais_do_dobro(
    con: duckdb.DuckDBPyConnection, notas: int, ganha: str
) -> None:
    lote = _notas(notas, 5000)
    a = _lado(con, "a", ["valor"], lote=lote, nota=_notas(notas), valor=_valores(notas))
    # Pelo lote, só as 50 primeiras batem.
    b = _lado(con, "b", ["total"], lote=[*lote[:50], *lote[51:], lote[50]], nota=_notas(notas),
              total=_valores(notas))
    assert _principal(con, a, b) == (ganha, ganha)


@pytest.mark.parametrize("precos", [
    ["150.00", "350.00", "420.50", "615.75", "890.00"],
    ["12.50", "99.90", "350.00", "420.50", "1250.00"], ["350.00", "420.50", "615.75"]])
def test_numero_da_linha_nao_vence_com_poucos_precos(
    con: duckdb.DuckDBPyConnection, precos: list[str]
) -> None:
    # Pela linha, um preço em cada cinco, ou em cada três, é igual por acaso.
    n = 1000
    valor = random.Random(5).choices(precos, k=n)
    a = _lado(con, "a", ["valor"], linha=_notas(n, 1), nota=_notas(n, 90000), valor=valor)
    b = _lado(con, "b", ["total"], linha=_notas(n, 1), nf=_embaralhar(_notas(n, 90000)),
              total=_embaralhar(valor))
    batem = _batem(con, a, b)
    assert next(iter(batem)) == ("linha", "linha")
    assert batem["linha", "linha"] > 0.2 * n
    assert _principal(con, a, b) == ("nota", "nf")


def test_acaso_em_valores_pequenos_nao_tira_a_nota(con: duckdb.DuckDBPyConnection) -> None:
    # Pela nota, o valor de verdade bate em 45%. Pelo lançamento, os pequenos batem por acaso.
    n, notas = 3000, 500
    sorteio = random.Random(1)

    def pequenos() -> list[str]:
        return [f"{sorteio.uniform(0.2, 2.2):.2f}" if sorteio.random() < 0.5 else "0"
                for _ in range(n)]

    valor = [f"{100 + 7 * i}.40" for i in range(n)]
    total = [x if i % notas < 0.45 * notas else f"{90000 + 11 * i}.70"
             for i, x in enumerate(valor)]
    a = _lado(con, "a", ["valor", "frete"], nota=_notas(notas, 90000) * 6, lanc=_notas(n, 1),
              valor=valor, frete=pequenos())
    b = _lado(con, "b", ["total", "taxa"], nf=_notas(notas, 90000) * 6,
              item=_notas(n, 1201), total=total, taxa=pequenos())
    assert _pares(ligacoes(con, a, b)) == [("nota", "nf"), ("lanc", "item")]
    [real] = [x for x in valores(con, a, b, [NOTA]).opcoes if (x.a, x.b) == ("valor", "total")]
    assert (real.batem, real.com_valor) == (225, 500)
    assert _principal(con, a, b) == ("nota", "nf")


@pytest.mark.parametrize("dinheiro", [[], ["valor"]])
def test_sem_valor_que_bata_a_ordem_nao_muda(
    con: duckdb.DuckDBPyConnection, dinheiro: list[str]
) -> None:
    a = _lado(con, "a", dinheiro, lote=_notas(), nota=_notas(), valor=["0.10"] * N)
    b = _lado(con, "b", dinheiro, lote=_notas(), nota=_notas(), valor=["900.10"] * N)
    assert _principal(con, a, b) == ligacoes(con, a, b)[0].par == ("lote", "lote")


def test_poucas_batidas_nao_trocam_a_nota(con: duckdb.DuckDBPyConnection) -> None:
    # Os valores não têm relação: pelo cliente, uma nota bate por acaso, e pela nota, nenhuma.
    n = 150
    cliente = [str(70000 + i % 120) for i in range(n)]
    a = _lado(con, "a", ["valor"], nota=_notas(n), cliente=cliente, valor=_valores(n))
    outros = [f"{50000 + 13 * i}.10" for i in range(n)]
    outros[119] = _valores(n)[119]
    b = _lado(con, "b", ["total"], nf=[*_notas(119), "7777", *_notas(n - 120, 1120)],
              cliente=cliente, total=outros)
    assert _batem(con, a, b) == {("nota", "nf"): 0, ("cliente", "cliente"): 1}
    assert _principal(con, a, b) == ("nota", "nf")


def test_valores_pequenos_sem_relacao_nao_trocam_a_nota(con: duckdb.DuckDBPyConnection) -> None:
    n = 2000
    sorteio = random.Random(1)

    def pequenos() -> list[str]:
        return [f"{sorteio.uniform(1, 60):.2f}" for _ in range(n)]

    a = _lado(con, "a", ["valor"], nota=_notas(500, 90000) * 4, seq=_notas(n, 1), valor=pequenos())
    b = _lado(con, "b", ["total"], nf=_notas(500, 90000) * 4, linha=_notas(n, 801),
              total=pequenos())
    batem = _batem(con, a, b)
    assert list(batem) == [("nota", "nf"), ("seq", "linha")]
    assert batem["seq", "linha"] > 2 * batem["nota", "nf"]
    assert _principal(con, a, b) == ("nota", "nf")


@pytest.mark.parametrize("notas,ganha", [
    (30, ("nota", "nf")), (10, ("nota", "nf")), (9, ("seq", "linha"))])
def test_imposto_quase_sempre_zero_ganha_do_numero_da_linha(
    con: duckdb.DuckDBPyConnection, notas: int, ganha: tuple[str, str]
) -> None:
    n = 1000  # com menos de 10 notas batendo, pode ser acaso
    imposto = [f"{40 + 3 * i}.10" if i % 34 == 0 and i < 34 * notas else "0" for i in range(n)]
    seq = _notas(n, 1)
    a = _lado(con, "a", ["valor"], seq=seq, nota=_notas(n, 90000), valor=imposto)
    b = _lado(con, "b", ["total"], linha=seq, nf=_embaralhar(_notas(n, 90000)),
              total=_embaralhar(imposto))
    assert _batem(con, a, b)["nota", "nf"] == notas
    assert ligacoes(con, a, b)[0].par == ("seq", "linha")
    assert _principal(con, a, b) == ganha


def test_duas_sequencias_antes_da_nota(con: duckdb.DuckDBPyConnection) -> None:
    n = 600
    a = _lado(con, "a", ["valor"], seq=_notas(2 * n, 1), item=_notas(2 * n, 2),
              nota=_notas(n, 90000) * 2, valor=_valores(n) + ["0"] * n)
    b = _lado(con, "b", ["total"], linha=_notas(1201, 1), ordem=_notas(1201, 2),
              nf=_embaralhar([*_notas(n, 90000) * 2, "9"]),
              total=_embaralhar([*_valores(n), *["0"] * n, "3.33"]))
    assert _pares(ligacoes(con, a, b)).index(("nota", "nf")) == 4
    assert _principal(con, a, b) == ("nota", "nf")


def test_aliquota_nao_e_valor_nem_prova(con: duckdb.DuckDBPyConnection) -> None:
    # 0,18 e 0,12 batem até R$ 1,00 em qualquer linha.
    n = 603
    valor = [*_valores(201), *["0"] * 402]
    a = _lado(con, "a", ["aliq", "valor"], seq=_notas(n, 1), nota=_notas(201, 90000) * 3,
              aliq=["0.18"] * (n - 1) + [None], valor=valor)
    b = _lado(con, "b", ["aliq", "total"], linha=_notas(n, 1),
              nf=(_notas(201, 90000) * 3)[::-1], aliq=["0.12"] * n, total=valor[::-1])
    assert ligacoes(con, a, b)[0].par == ("seq", "linha")
    assert _principal(con, a, b) == ("nota", "nf")
    assert [(x.a, x.b) for x in valores(con, a, b, [NOTA]).opcoes] == [("valor", "total")]
    so_aliquota = [replace(x, dinheiro=frozenset(["aliq"])) for x in (a, b)]
    assert valores(con, *so_aliquota, [NOTA]) == Valores((), False)
    com = valores(con, a, b, [NOTA], ("aliq", "aliq"))
    assert [(x.a, x.b, x.batem) for x in com.opcoes] == [
        ("valor", "total", 201), ("aliq", "aliq", 201)]
    assert com.clara


@pytest.mark.parametrize("aliquotas", [["1.65"], ["17.5", "18", "12"]])
def test_aliquota_em_porcentagem_nao_e_valor_nem_prova(
    con: duckdb.DuckDBPyConnection, aliquotas: list[str]
) -> None:
    n = 603
    aliq = [aliquotas[i % len(aliquotas)] for i in range(n)]
    valor = [*_valores(201), *["0"] * 402]
    a = _lado(con, "a", ["aliq", "valor"], linha=_notas(n, 1), nota=_notas(201, 90000) * 3,
              aliq=aliq, valor=valor)
    b = _lado(con, "b", ["aliq", "total"], linha=_notas(n, 1),
              nf=(_notas(201, 90000) * 3)[::-1], aliq=aliq, total=valor[::-1])
    assert ligacoes(con, a, b)[0].par == ("linha", "linha")
    assert _principal(con, a, b) == ("nota", "nf")
    v = valores(con, a, b, [NOTA])
    assert v.clara and [(x.a, x.b) for x in v.opcoes] == [("valor", "total")]
    pedida = valores(con, a, b, [NOTA], ("aliq", "aliq"))
    assert pedida.clara and [(x.a, x.b) for x in pedida.opcoes[1:]] == [("aliq", "aliq")]


@pytest.mark.parametrize("com_numero_da_linha", [False, True])
def test_poucos_precos_fixos_sao_valor(
    con: duckdb.DuckDBPyConnection, com_numero_da_linha: bool
) -> None:
    n = 1000
    precos = ["99.90", "350.00", "420.50", "615.75", "890.00", "1250.00"]
    valor = random.Random(1).choices(precos, k=n)
    linha = {"linha": _notas(n, 1)} if com_numero_da_linha else {}
    a = _lado(con, "a", ["taxa", "valor"], **linha, nota=_notas(n, 90000), taxa=["1.05"] * n,
              valor=valor)
    b = _lado(con, "b", ["total"], **linha, nf=_embaralhar(_notas(n, 90000)),
              total=_embaralhar(valor))
    assert _principal(con, a, b) == ("nota", "nf")
    v = valores(con, a, b, [NOTA])
    assert v.clara and [(x.a, x.b, x.batem) for x in v.opcoes] == [("valor", "total", n)]


@pytest.mark.parametrize("maior,e_valor", [
    ("100", False), ("-100.00", False), ("100.01", True), ("-100.01", True)])
def test_porcentagem_nao_passa_de_100(
    con: duckdb.DuckDBPyConnection, maior: str, e_valor: bool
) -> None:
    coluna = [*["12.5"] * 100, *[maior] * 20]
    a = _lado(con, "a", ["valor"], nota=_notas(), valor=coluna)
    b = _lado(con, "b", ["total"], nf=_notas(), total=coluna)
    assert bool(valores(con, a, b, [NOTA]).opcoes) == e_valor


@pytest.mark.parametrize("linhas,valores_diferentes,e_valor", [
    (1000, 30, True), (12, 8, True),  # um ST de verdade; e uma base pequena
    (210, 21, True), (200, 20, False), (199, 20, True), (10, 1, False), (9, 1, True)])
def test_poucos_valores_que_se_repetem_sao_aliquota(
    con: duckdb.DuckDBPyConnection, linhas: int, valores_diferentes: int, e_valor: bool
) -> None:
    # Zero, vazio e ilegível não contam.
    coluna = [*(f"{5 + 3 * (i % valores_diferentes)}.5" for i in range(linhas)), "0", None, "x"]
    nota = _notas(len(coluna))
    a = _lado(con, "a", ["valor"], nota=nota, valor=coluna)
    b = _lado(con, "b", ["total"], nf=nota, total=coluna)
    assert bool(valores(con, a, b, [NOTA]).opcoes) == e_valor


@pytest.mark.parametrize("colunas_pequenas", [2, 4])
def test_acaso_em_outra_coluna_nao_esconde_a_prova(
    con: duckdb.DuckDBPyConnection, colunas_pequenas: int
) -> None:
    n = 1000
    sorteio = random.Random(3)

    def pequenos() -> list[str]:
        return [f"{sorteio.uniform(1, 45):.2f}" for _ in range(n)]

    st = [f"{40 + 3 * i}.10" if i % 34 == 0 else "0" for i in range(n)]
    outras = {f"p{k}": pequenos() for k in range(colunas_pequenas)}
    a = _lado(con, "a", ["st", "p"], seq=_notas(n, 1), nota=_notas(n, 90000), st=st, p=pequenos())
    b = _lado(con, "b", ["st", *outras], linha=_notas(n, 1), nf=_embaralhar(_notas(n, 90000)),
              st=_embaralhar(st), **outras)
    pela_nota, pela_linha = (valores(con, a, b, [par]).opcoes for par in (NOTA, ("seq", "linha")))
    assert (pela_nota[0].a, max(pela_nota[0].batem, pela_nota[0].trocado) > 30) == ("p", True)
    assert ("st", "st", 30) in [(x.a, x.b, x.batem) for x in pela_nota]
    # Pela linha também há acasos: a comparação é na mesma coluna de valor.
    assert max(x.batem for x in pela_linha) > 15
    assert _principal(con, a, b) == ("nota", "nf")


@pytest.mark.parametrize("maior,e_valor", [("1.00", False), ("-1.00", False), ("1.01", True)])
def test_valor_passa_de_um_real(
    con: duckdb.DuckDBPyConnection, maior: str, e_valor: bool
) -> None:
    valor = [f"0.{10 + i % 90}" for i in range(N - 1)] + [maior]
    a = _lado(con, "a", ["valor"], nota=_notas(), valor=valor)
    b = _lado(con, "b", ["total"], nf=_notas(), total=valor)
    assert bool(valores(con, a, b, [NOTA]).opcoes) == e_valor


@pytest.mark.parametrize("batem,contadas", [
    (N, 1), (60, 1), (59, 5), (0, 5)])  # a primeira se prova com metade das 120
def test_so_conta_as_outras_se_a_primeira_nao_se_prova(
    con: duckdb.DuckDBPyConnection, monkeypatch: pytest.MonkeyPatch, batem: int, contadas: int
) -> None:
    contados: list[object] = []

    def contando(*args: object, **pedido: object) -> Valores:
        contados.append(args[3])
        return valores(*args, **pedido)  # type: ignore[arg-type]

    monkeypatch.setattr(cruzamento, "valores", contando)
    a = _lado(con, "a", ["v"], x=_notas(), y=_notas(), k=_notas(), v=_valores())
    b = _lado(con, "b", ["v"], z=_notas(), w=_notas(),
              v=[x if i < batem else f"{50000 + 7 * i}.00" for i, x in enumerate(_valores())])
    achadas = ligacoes(con, a, b)
    assert len(achadas) == 6
    with numeros(con, a, b) as lidos:
        escolher_principal(con, a, b, achadas, lidos)
        assert contados == [[x.par] for x in achadas[:contadas]]
        contados.clear()
        escolher_principal(con, a, b, achadas[:1], lidos)
        assert contados == [[achadas[0].par]]


def test_primeira_com_poucas_batidas_nao_encerra(con: duckdb.DuckDBPyConnection) -> None:
    # Pela linha, a única nota com valor nos dois lados bate por acaso: 1 de 1 não é prova.
    n = 1000
    imposto = [f"{40 + 3 * i}.10" if i % 34 == 0 and i < 400 else "0" for i in range(n)]
    contrario = imposto[::-1]
    imposto[500] = contrario[500] = "77.10"
    seq = _notas(n, 1)
    a = _lado(con, "a", ["valor"], seq=seq, nota=_notas(n, 90000), valor=imposto)
    b = _lado(con, "b", ["total"], linha=seq, nf=_notas(n, 90000)[::-1], total=contrario)
    [pela_linha] = valores(con, a, b, [("seq", "linha")]).opcoes
    assert (pela_linha.batem, pela_linha.com_valor) == (1, 1)
    assert _principal(con, a, b) == ("nota", "nf")


NOTA = ("nota", "nf")


def test_contar_e_exata(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", nota=["001", "1", "2", "3", ""], div=["X", "Y", "X", "", "X"])
    b = _lado(con, "b", nf=["1", "2", "2", "3", "9", None], div=["x ", "X", "Z", "X", "X", "X"])
    assert contar(con, a, b, [NOTA]) == Contagem(notas_a=3, em_comum=3, linhas_a=4, linhas_b=4)
    # Uma parte vazia tira a linha da chave.
    assert contar(con, a, b, [NOTA, ("div", "div")]) == Contagem(3, 2, 2, 2)


def _marcada(lado: Lado, *colunas: str, milhar: Sequence[str] = ()) -> Lado:
    return Lado(lado.tabela, lado.colunas, lado.dinheiro, frozenset(colunas), frozenset(milhar))


def test_parte_de_dinheiro_compara_por_valor(con: duckdb.DuckDBPyConnection) -> None:
    a = _marcada(_lado(con, "a", ["v"], v=["1.234", "10,50"]), "v", milhar=["v"])
    # B não foi marcada, e nem parece dinheiro: basta um dos lados, e o ponto dela é o que mostra.
    b = _lado(con, "b", w=["1234", "10,5"])
    assert contar(con, a, b, [("v", "w")]) == Contagem(2, 2, 2, 2)


def test_divisao_protege_a_nota_repetida(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", nota=_notas(), divisao=_divisoes())
    # A nota 1000 também existe em outra divisão, que não é a de A.
    b = _lado(con, "b", nf=[*_notas(), "1000"], filial=[*_divisoes(), "99SP"])
    assert protecoes(con, a, b, NOTA) == [("divisao", "filial")]


def test_periodo_constante_entra(con: duckdb.DuckDBPyConnection) -> None:
    mes = ["2025-12"] * N
    a = _lado(con, "a", nota=_notas(), periodo=mes, moeda=["1"] * N)
    b = _lado(con, "b", nf=_notas(), competencia=mes, situacao=["1"] * N)
    # `moeda` e `situacao` só têm o mesmo valor por acaso.
    assert protecoes(con, a, b, NOTA) == [("periodo", "competencia")]


def _por_dia(escrita: str, dias: int = 28) -> list[str]:
    return [escrita.format(d=i % dias + 1) for i in range(N)]


@pytest.mark.parametrize("de_a,de_b", [
    ("2030-01-{d:02d}", "2030-01-{d:02d}"),
    ("{d:02d}/01/2030", "{d}.1.2030"),
    ("2030-01-{d:02d} 08:30:00", "{d:02d}/01/2030 00:00"),
    ("203001{d:02d}", "203001{d:02d}"),
    ("{d:02d}/01/30", "{d:02d}/01/30"),
    ("2030/01/{d:02d}", "2030/01/{d:02d}"),
    ("{d:02d}-01-2030", "{d:02d}-01-2030"),
    ("{d:02d}.01.30", "{d:02d}.01.30"),
    ("{d:02d}-01-30", "{d:02d}-01-30"),
])
@pytest.mark.parametrize("titulo", ["data", "periodo"])
def test_data_nao_protege_a_chave(
    con: duckdb.DuckDBPyConnection, titulo: str, de_a: str, de_b: str
) -> None:
    a = _lado(con, "a", nota=_notas(), **{titulo: _por_dia(de_a)}, divisao=_divisoes())
    b = _lado(con, "b", nf=_notas(), **{titulo: _por_dia(de_b)}, divisao=_divisoes())
    assert protecoes(con, a, b, NOTA) == [("divisao", "divisao")]


@pytest.mark.parametrize("com_data", ["a", "b"])
def test_basta_um_lado_ser_data(con: duckdb.DuckDBPyConnection, com_data: str) -> None:
    datas = _por_dia("2030-01-{d:02d}", 5)
    com_texto = [*datas[:-1], "A CONFIRMAR"]  # um de 6 valores; as outras 119 linhas concordam
    a = _lado(con, "a", nota=_notas(), data=datas if com_data == "a" else com_texto)
    b = _lado(con, "b", nf=_notas(), data=datas if com_data == "b" else com_texto)
    assert protecoes(con, a, b, NOTA) == []


@pytest.mark.parametrize("dias,entra", [(19, False), (18, True)])
def test_um_texto_solto_nao_esconde_a_data(
    con: duckdb.DuckDBPyConnection, dias: int, entra: bool
) -> None:
    data = [*_por_dia("2030-01-{d:02d}", dias)[:-1], "A CONFIRMAR"]
    a, b = _lado(con, "a", nota=_notas(), data=data), _lado(con, "b", nf=_notas(), data=data)
    assert protecoes(con, a, b, NOTA) == ([("data", "data")] if entra else [])


@pytest.mark.parametrize("numeros,entra", [
    ([f"203001{d:02d}" for d in range(1, 29)], False),
    ([*(f"203001{d:02d}" for d in range(1, 29)), "45120107"], True),  # o ano 4512 não existe ainda
    ([f"203013{d:02d}" for d in range(1, 29)], True),  # nem o mês 13
])
def test_numero_de_8_digitos_so_e_data_se_todos_podem_ser(
    con: duckdb.DuckDBPyConnection, numeros: list[str], entra: bool
) -> None:
    lote = [numeros[i % len(numeros)] for i in range(N)]
    a, b = _lado(con, "a", nota=_notas(), lote=lote), _lado(con, "b", nf=_notas(), lote=lote)
    assert protecoes(con, a, b, NOTA) == ([("lote", "lote")] if entra else [])


@pytest.mark.parametrize("codigos", [
    ["10.01.0100", "10.02.0100", "10.03.0200"],
    ["01-02-1001", "02-02-1001", "03-02-1002"],
    ["1000-01-10", "1000-01-11", "1000-02-10"],
    ["10.01.10", "10.01.11", "10.13.10"],  # o mês 13 não existe: nenhum é data
    ["10-01-10", "10-01-11", "32-01-10"],
    ["10.01.10", "10.02.10", "11.01.10"],  # todos existem, mas são poucos
    ["10-01-10", "10-02-10", "11-01-10"],
])
def test_codigo_de_tres_partes_nao_e_data(
    con: duckdb.DuckDBPyConnection, codigos: list[str]
) -> None:
    divisao = [codigos[i % 3] for i in range(N)]
    a = _lado(con, "a", nota=_notas(), divisao=divisao)
    b = _lado(con, "b", nf=_notas(), divisao=divisao)
    assert protecoes(con, a, b, NOTA) == [("divisao", "divisao")]


@pytest.mark.parametrize("escrita", ["{:02d}.01.30", "{:02d}-01-30"])
@pytest.mark.parametrize("dias,entra", [(9, True), (10, False)])
def test_data_curta_precisa_de_dez_valores(
    con: duckdb.DuckDBPyConnection, escrita: str, dias: int, entra: bool
) -> None:
    dia = [escrita.format(i % dias + 1) for i in range(N)]
    a, b = _lado(con, "a", nota=_notas(), emissao=dia), _lado(con, "b", nf=_notas(), emissao=dia)
    assert protecoes(con, a, b, NOTA) == ([("emissao", "emissao")] if entra else [])


def test_periodo_no_titulo_com_poucas_datas_curtas_nao_entra(
    con: duckdb.DuckDBPyConnection
) -> None:
    dia = [f"{i % 3 + 5:02d}.01.30" for i in range(N)]
    a, b = _lado(con, "a", nota=_notas(), periodo=dia), _lado(con, "b", nf=_notas(), periodo=dia)
    assert protecoes(con, a, b, NOTA) == []


@pytest.mark.parametrize("codigo", ["01.0{}.0001", "01.0{}.10", "01-0{}-10"])
def test_codigo_como_primeiro_dia_do_mes_nao_e_periodo(
    con: duckdb.DuckDBPyConnection, codigo: str
) -> None:
    divisao = [codigo.format(i % 2 + 1) for i in range(N)]
    mes = ["01/2030"] * N
    a = _lado(con, "a", nota=_notas(), divisao=divisao, periodo=mes)
    b = _lado(con, "b", nf=_notas(), divisao=divisao, periodo=mes)
    # Com a de mais valores antes, só a de período passa na frente.
    assert protecoes(con, a, b, NOTA) == [("periodo", "periodo"), ("divisao", "divisao")]


@pytest.mark.parametrize("titulo,entra", [("periodo", True), ("fechamento", False)])
def test_ultimo_dia_do_mes_e_periodo_so_pelo_titulo(
    con: duckdb.DuckDBPyConnection, titulo: str, entra: bool
) -> None:
    fins = ["2030-01-31", "28/02/2030", "2030-04-30"]
    fim = [fins[i % 3] for i in range(N)]
    a = _lado(con, "a", nota=_notas(), **{titulo: fim})
    b = _lado(con, "b", nf=_notas(), **{titulo: fim})
    assert protecoes(con, a, b, NOTA) == ([(titulo, titulo)] if entra else [])


@pytest.mark.parametrize("escrita", ["2030-{m:02d}-01", "01/{m:02d}/2030", "2030{m:02d}01"])
def test_primeiro_dia_de_varios_meses_e_periodo(
    con: duckdb.DuckDBPyConnection, escrita: str
) -> None:
    def de(k: int) -> list[str]:
        return [f"{k}-{i % k}" for i in range(N)]

    # O período vem antes das outras, com qualquer título.
    mes, outras = [escrita.format(m=i % 3 + 1) for i in range(N)], {k: de(len(k)) for k in (
        "setor", "regiao", "carteira")}
    a = _lado(con, "a", nota=_notas(), mes_a=mes, **outras)
    b = _lado(con, "b", nf=_notas(), mes_b=mes, **outras)
    assert protecoes(con, a, b, NOTA) == [
        ("mes_a", "mes_b"), ("carteira", "carteira"), ("regiao", "regiao")]


@pytest.mark.parametrize("periodo", [
    ["01/2030"] * N,
    ["01/2030" if i % 2 else "02/2030" for i in range(N)],
    ["2030-01-01"] * N,
    ["01/01/2030"] * N,
    ["2030-01-31"] * N,
])
def test_periodo_de_mes_ou_constante_fica(
    con: duckdb.DuckDBPyConnection, periodo: list[str]
) -> None:
    a = _lado(con, "a", nota=_notas(), periodo=periodo)
    b = _lado(con, "b", nf=_notas(), periodo=periodo)
    assert protecoes(con, a, b, NOTA) == [("periodo", "periodo")]


def test_quase_constantes_sem_relacao_ficam_de_fora(con: duckdb.DuckDBPyConnection) -> None:
    n = 1000
    a = _lado(con, "a", nota=_notas(n), x=["1" if i < 5 else "0" for i in range(n)],
              regiao=["N" if i < 5 else "S" for i in range(n)])
    b = _lado(con, "b", nf=_notas(n), y=["1" if i > 994 else "0" for i in range(n)],
              area=["N" if i < 5 else "S" for i in range(n)])
    assert protecoes(con, a, b, NOTA) == [("regiao", "area")]


def test_no_maximo_tres(con: duckdb.DuckDBPyConnection) -> None:
    def de(k: int) -> list[str]:
        return [f"{k}-{i % k}" for i in range(N)]

    iguais = {"periodo": ["2025-12"] * N, "uf": de(4), "setor": de(6)}
    a = _lado(con, "a", nota=_notas(), empresa=["1"] * N, rota=de(9), **iguais)
    b = _lado(con, "b", nf=_notas(), empresa=["1"] * N, caminho=de(9), **iguais)
    # A de período sempre; das outras, a de mesmo título antes, e nela a de mais valores.
    assert protecoes(con, a, b, NOTA) == [
        ("periodo", "periodo"), ("setor", "setor"), ("uf", "uf")]


def test_cada_coluna_entra_uma_vez(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", nota=_notas(), divisao=_divisoes())
    b = _lado(con, "b", nf=_notas(), divisao=_divisoes(), divisao_2=_divisoes())
    assert protecoes(con, a, b, NOTA) == [("divisao", "divisao")]


@pytest.mark.parametrize("outras,entra", [(2, True), (3, False), (4, False)])
def test_protecao_que_discorda_fica_de_fora(
    con: duckdb.DuckDBPyConnection, outras: int, entra: bool
) -> None:
    a = _lado(con, "a", nota=_notas(200), divisao=_divisoes(200))
    b = _lado(con, "b", nf=_notas(200), divisao=["99SP"] * outras + _divisoes(200)[outras:])
    assert protecoes(con, a, b, NOTA) == ([("divisao", "divisao")] if entra else [])


@pytest.mark.parametrize("vazias,entra", [(4, True), (8, False)])
def test_parte_vazia_derruba_a_protecao(
    con: duckdb.DuckDBPyConnection, vazias: int, entra: bool
) -> None:
    a = _lado(con, "a", nota=_notas(200), divisao=_divisoes(200))
    # Cada nota tem duas linhas em B, e só uma fica sem divisão: todas continuam em comum.
    b = _lado(con, "b", nf=_notas(200) * 2, divisao=[*_divisoes(200), *[""] * vazias,
                                                    *_divisoes(200)[vazias:]])
    assert protecoes(con, a, b, NOTA) == ([("divisao", "divisao")] if entra else [])


def test_as_condicoes_valem_para_o_conjunto(con: duckdb.DuckDBPyConnection) -> None:
    n = 1000
    a = _lado(con, "a", nota=_notas(n), divisao=_divisoes(n), uf=["SP", "RJ"] * 500)
    # Cada uma discorda em 0,8% das notas, e nunca nas mesmas: juntas, 1,6%.
    b = _lado(con, "b", nf=_notas(n), divisao=["99SP"] * 8 + _divisoes(n)[8:],
              uf=["SP", "RJ"] * 496 + ["XX"] * 8)
    assert protecoes(con, a, b, NOTA) == [("divisao", "divisao")]


@pytest.mark.parametrize("perdidas,entra", [(1, True), (2, False)])
@pytest.mark.parametrize("sinal", ["", "-"])
def test_protecao_que_tira_valor_fica_de_fora(
    con: duckdb.DuckDBPyConnection, perdidas: int, entra: bool, sinal: str
) -> None:
    n = 1000
    valor = [f"{100 + 7 * i}.{i % 90 + 10}" for i in range(n)]
    a = _lado(con, "a", ["valor"], nota=_notas(n), divisao=_divisoes(n), valor=valor)
    # A nota continua em comum, mas parte do valor dela está em outra divisão.
    b = _lado(con, "b", ["total"], nf=[*_notas(n), *_notas(perdidas)],
              divisao=[*_divisoes(n), *["99SP"] * perdidas],
              total=[*(f"{sinal}{float(x) - (50 if i < perdidas else 0):.2f}"
                       for i, x in enumerate(valor)), *[f"{sinal}50"] * perdidas])
    v = valores(con, a, b, [NOTA])
    assert v.clara and max(v.opcoes[0].batem, v.opcoes[0].trocado) == n
    assert protecoes(con, a, b, NOTA) == ([("divisao", "divisao")] if entra else [])


def _com_notas_divididas(
    con: duckdb.DuckDBPyConnection, divididas: int, deixam_de_bater: int, sinal: str = "",
    resto: str = "99SP", outra: Sequence[str] = (),
) -> tuple[Lado, Lado]:
    """1.000 notas que batem. As primeiras `deixam_de_bater` têm R$ 50 de B na divisão `resto`.

    As últimas `divididas` estão nas mesmas duas divisões dos dois lados. `outra`: mais uma linha
    de B.
    """
    n = 1000
    nota, divisao = _notas(n), _divisoes(n)
    valor = [f"{100 + 7 * i}.{i % 90 + 10}" for i in range(n)]
    ultimas = nota[n - divididas:]
    a = _lado(con, "a", ["valor"], nota=[*nota, *ultimas], valor=[*valor, *["30"] * divididas],
              divisao=[*divisao, *["77SP"] * divididas])
    total = [float(x) - (50 if i < deixam_de_bater else 0) for i, x in enumerate(valor)]
    b = _lado(con, "b", ["total"],
              nf=[*nota, *ultimas, *nota[:deixam_de_bater], *outra[:1]],
              total=[*(f"{sinal}{x:.2f}" for x in total), *[f"{sinal}30"] * divididas,
                     *[f"{sinal}50"] * deixam_de_bater, *outra[1:2]],
              divisao=[*divisao, *["77SP"] * divididas, *[resto] * deixam_de_bater, *outra[2:]])
    return a, b


@pytest.mark.parametrize("sinal", ["", "-"])
@pytest.mark.parametrize("divididas", [0, 4, 50])
@pytest.mark.parametrize("deixam,entra", [(5, False), (0, True)])
def test_nota_em_duas_divisoes_nao_esconde_a_que_deixa_de_bater(
    con: duckdb.DuckDBPyConnection, divididas: int, deixam: int, entra: bool, sinal: str
) -> None:
    a, b = _com_notas_divididas(con, divididas, deixam, sinal)
    v = valores(con, a, b, [NOTA])
    assert v.clara and max(v.opcoes[0].batem, v.opcoes[0].trocado) == 1000
    assert protecoes(con, a, b, NOTA) == ([("divisao", "divisao")] if entra else [])


def test_valor_que_fica_sem_divisao_tambem_deixa_de_bater(con: duckdb.DuckDBPyConnection) -> None:
    a, b = _com_notas_divididas(con, 50, 5, resto="")
    assert protecoes(con, a, b, NOTA) == []


@pytest.mark.parametrize("valor,batem", [("0", 1000), ("", 1000), ("0.40", 999)])
def test_grupo_sem_par_so_atrapalha_se_tem_valor(
    con: duckdb.DuckDBPyConnection, monkeypatch: pytest.MonkeyPatch, valor: str, batem: int
) -> None:
    # Sem perda aceita, uma nota que deixa de bater já tira a divisão.
    monkeypatch.setattr(cruzamento, "MAX_PERDA", 0)
    a, b = _com_notas_divididas(con, 4, 0, outra=("1500", valor, "88SP"))
    assert protecoes(con, a, b, NOTA) == ([("divisao", "divisao")] if batem == 1000 else [])


def test_perdidas_conta_notas_e_nao_grupos(con: duckdb.DuckDBPyConnection) -> None:
    # A 1 está em duas divisões dos dois lados; a 2 muda de divisão; a 3 fica sem; a 4 não é comum.
    a = _lado(con, "a", nota=["1", "1", "2", "3", "4"], div=["X", "Y", "X", "X", "X"])
    b = _lado(con, "b", nf=["1", "1", "2", "3", "5"], div=["X", "Y", "Z", "", "X"])
    chave = [NOTA, ("div", "div")]
    assert contar(con, a, b, [NOTA]).em_comum == 3 and contar(con, a, b, chave).em_comum == 2
    assert perdidas(con, a, b, chave) == 2
    assert perdidas(con, a, b, [NOTA]) == 0


def test_protecao_nao_e_dinheiro_nem_chave_pronta(con: duckdb.DuckDBPyConnection) -> None:
    n = 400
    lote, divisao = [str(500 + i % 20) for i in range(n)], _divisoes(n)
    colunas = {"divisao": divisao, "lote": lote, "junta": _juntas(divisao, lote),
               "taxa": [f"{i % 5}.50" for i in range(n)]}
    a = _lado(con, "a", ["taxa"], nota=_notas(n), **colunas)
    b = _lado(con, "b", ["taxa"], nf=_notas(n), **colunas)
    assert protecoes(con, a, b, NOTA) == [("lote", "lote"), ("divisao", "divisao")]


@pytest.mark.parametrize("quantos,entra", [(200, True), (201, False)])
def test_ate_200_valores(con: duckdb.DuckDBPyConnection, quantos: int, entra: bool) -> None:
    cliente = [f"C{i % quantos}" for i in range(600)]
    a = _lado(con, "a", nota=_notas(600), cliente=cliente)
    b = _lado(con, "b", nf=_notas(600), cliente=cliente)
    assert protecoes(con, a, b, NOTA) == ([("cliente", "cliente")] if entra else [])


def test_coluna_sem_titulo_nao_tem_o_mesmo_titulo(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", nota=_notas(), col_2=["1"] * N)
    b = _lado(con, "b", nf=_notas(), col_2=["1"] * N)
    assert protecoes(con, a, b, NOTA) == []


def test_titulo_periodo_com_acento(con: duckdb.DuckDBPyConnection) -> None:
    def de(k: int) -> list[str]:
        return [f"{k}-{i % k}" for i in range(N)]

    # "012.2030" não se lê como mês e ano: só o título diz que é o período.
    iguais = {"c4": de(4), "c5": de(5), "c6": de(6), "per_odo": ["012.2030"] * N}
    a = _lado(con, "a", nota=_notas(), **iguais)
    b = _lado(con, "b", nf=_notas(), **iguais)
    assert protecoes(con, a, b, NOTA) == [("c6", "c6"), ("c5", "c5"), ("c4", "c4")]
    a, b = (replace(x, titulos={"per_odo": "Período"}) for x in (a, b))
    assert protecoes(con, a, b, NOTA) == [("per_odo", "per_odo"), ("c6", "c6"), ("c5", "c5")]


def test_mesmo_titulo_com_e_sem_acento(con: duckdb.DuckDBPyConnection) -> None:
    um_so = ["10SP"] * N  # constante: de títulos diferentes, não entra
    a = _lado(con, "a", nota=_notas(), divis_o=um_so)
    b = _lado(con, "b", nf=_notas(), divisao=um_so)
    assert protecoes(con, a, b, NOTA) == []
    a = replace(a, titulos={"divis_o": "Divisão"})
    assert protecoes(con, a, replace(b, titulos={"divisao": "Divisao"}), NOTA) == [
        ("divis_o", "divisao")]
    # Sem letra nem número, o título não diz nada.
    a, b = replace(a, titulos={"divis_o": "--"}), replace(b, titulos={"divisao": "**"})
    assert protecoes(con, a, b, NOTA) == []


def test_amostra_de_notas_nao_muda_as_protecoes(
    con: duckdb.DuckDBPyConnection, monkeypatch: pytest.MonkeyPatch
) -> None:
    n = 1000
    a = _lado(con, "a", nota=_notas(n), divisao=_divisoes(n), lote=[f"L{i % 7}" for i in range(n)])
    b = _lado(con, "b", nf=_notas(n), filial=_divisoes(n), carga=[f"L{i % 5}" for i in range(n)])
    monkeypatch.setattr(cruzamento, "NOTAS_NA_AMOSTRA", 100)
    monkeypatch.setattr(cruzamento, "AMOSTRA", 50)
    assert protecoes(con, a, b, NOTA) == [("divisao", "filial")]


def _que_bate_em(partes: Sequence[int], n: int = 200) -> dict[str, list[str]]:
    """Uma coluna para cada parte, em %, das notas em que ela é igual a `_valores`."""
    return {f"v{k}": [x if 100 * i < p * n else f"{90000 + 10 * k + 7 * i}.00"
                      for i, x in enumerate(_valores(n))] for k, p in enumerate(partes)}


@pytest.mark.parametrize("partes,clara", [
    ((2, 90), True), ((73, 72), False), ((50,), True), ((49,), False), ((80, 40), False),
    ((80, 39), True)])
def test_valor_claro(con: duckdb.DuckDBPyConnection, partes: Sequence[int], clara: bool) -> None:
    colunas = _que_bate_em(partes)
    a = _lado(con, "a", ["valor"], nota=_notas(200), valor=_valores(200))
    b = _lado(con, "b", list(colunas), nf=_notas(200), **colunas)
    v = valores(con, a, b, [NOTA])
    assert v.clara == clara
    assert [(x.batem, x.trocado) for x in v.opcoes] == [
        (2 * p, 0) for p in sorted(partes, reverse=True)]
    assert v.opcoes[0].b == f"v{partes.index(max(partes))}"


def test_identicas_viram_uma_opcao(con: duckdb.DuckDBPyConnection) -> None:
    valor = [*_valores(), "7", "0", None]
    nota = [*_notas(), "1", "2", "3"]
    a = _lado(con, "a", ["valor", "copia"], nota=nota, valor=valor,
              copia=[x and x.replace(".", ",") for x in valor[:-2]] + ["", "-"])
    trocados = [*valor[:-3], "8", "0", "0"]  # igual em todas as notas em comum, mas não na outra
    b = _lado(con, "b", ["total", "quase", "igual"], nf=[*nota[:-3], "7", "8", "9"], total=valor,
              quase=trocados, igual=valor)
    v = valores(con, a, b, [NOTA])
    assert v.opcoes == (OpcaoDeValor("valor", "total", ("copia",), ("igual",), N, 0, N),
                        OpcaoDeValor("valor", "quase", ("copia",), (), N, 0, N))
    assert not v.clara


def test_mesma_soma_nao_e_o_mesmo_conteudo(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", ["valor"], nota=_notas(), valor=[f"{30 + 3 * i}.5" for i in range(N)])
    b = _lado(con, "b", ["x", "y"], nf=[n for n in _notas() for _ in "12"],
              x=[x for i in range(N) for x in (f"{10 + 3 * i}.5", "20")],
              y=[x for i in range(N) for x in ("20", f"{10 + 3 * i}.5")])
    assert valores(con, a, b, [NOTA]).opcoes == (
        OpcaoDeValor("valor", "x", (), (), N, 0, N),
        OpcaoDeValor("valor", "y", (), (), N, 0, N))


def test_ilegivel_nao_e_igual_a_vazio(con: duckdb.DuckDBPyConnection) -> None:
    valor = _valores()
    a = _lado(con, "a", ["valor"], nota=[*_notas(), "1"], valor=[*valor, "5"])
    b = _lado(con, "b", ["x", "y"], nf=[*_notas(), "9"], x=[*valor, ""], y=[*valor, "abc"])
    assert [x.b for x in valores(con, a, b, [NOTA]).opcoes] == ["x", "y"]


def test_sinal_trocado(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", ["valor"], nota=_notas(), valor=[f"-{x}" for x in _valores()])
    b = _lado(con, "b", ["total"], nf=_notas(), total=_valores())
    assert valores(con, a, b, [NOTA]) == Valores(
        (OpcaoDeValor("valor", "total", (), (), batem=0, trocado=N, com_valor=N),), True)


@pytest.mark.parametrize("total,bate", [("101.00", True), ("101.01", False), ("99.00", True)])
def test_bate_ate_um_real(con: duckdb.DuckDBPyConnection, total: str, bate: bool) -> None:
    a = _lado(con, "a", ["valor"], nota=_notas(), valor=[str(100 + 10 * i) for i in range(N)])
    b = _lado(con, "b", ["total"], nf=_notas(),
              total=[f"{float(total) + 10 * i:.2f}" for i in range(N)])
    assert bool(valores(con, a, b, [NOTA]).opcoes) == bate


def test_a_pedida_vem_nas_opcoes_mesmo_fora_das_5(con: duckdb.DuckDBPyConnection) -> None:
    colunas = _que_bate_em([90, 80, 70, 60, 50, 40, 0])
    a = _lado(con, "a", ["valor"], nota=_notas(200), valor=_valores(200), obs=["x"] * 200)
    b = _lado(con, "b", list(colunas), nf=_notas(200), qtd=["1"] * 200, **colunas)
    v = valores(con, a, b, [NOTA])
    assert [x.b for x in v.opcoes] == ["v0", "v1", "v2", "v3", "v4"]
    for pedida, batem, com_valor in (
            (("valor", "v5"), 80, 200), (("valor", "v6"), 0, 200), (("obs", "qtd"), 0, 0)):
        com = valores(con, a, b, [NOTA], pedida)
        assert com.opcoes == (*v.opcoes, OpcaoDeValor(*pedida, (), (), batem, 0, com_valor))
        with numeros(con, a, b) as lidos:
            assert valores(con, a, b, [NOTA], pedida, lidos=lidos) == com
    assert valores(con, a, b, [NOTA], ("valor", "v2")) == v


def test_a_pedida_fora_dos_lidos_nao_os_desfaz(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", ["valor"], nota=_notas(), valor=_valores(), copia=_valores())
    b = _lado(con, "b", ["total"], nf=_notas(), total=_valores(), texto=[*_valores(N - 1), "?"])
    pedidas = (("valor", "texto"), ("copia", "total"), ("copia", "texto"), None)
    esperados = [valores(con, a, b, [NOTA], p) for p in pedidas]
    assert esperados[1].opcoes == (OpcaoDeValor("copia", "total", ("valor",), (), N, 0, N),)
    with numeros(con, a, b) as lidos:
        for _ in range(2):
            assert [valores(con, a, b, [NOTA], p, lidos=lidos) for p in pedidas] == esperados
    assert con.execute("SELECT count(*) FROM duckdb_tables() WHERE temporary").fetchone() == (0,)


def test_a_pedida_fala_pelas_identicas(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", ["valor"], nota=_notas(), valor=_valores())
    b = _lado(con, "b", ["x", "y"], nf=_notas(), x=_valores(), y=_valores())
    assert valores(con, a, b, [NOTA], ("valor", "y")) == Valores(
        (OpcaoDeValor("valor", "y", (), ("x",), N, 0, N),), True)


def test_a_pedida_que_nao_parece_dinheiro_nao_tira_a_clareza(
    con: duckdb.DuckDBPyConnection
) -> None:
    a = _lado(con, "a", ["valor"], nota=_notas(), valor=_valores())
    b = _lado(con, "b", ["total"], nf=_notas(), total=_valores(),
              texto=[*_valores(N - 1), "?"])
    v = valores(con, a, b, [NOTA], ("valor", "texto"))
    assert v.clara and [(x.b, x.batem) for x in v.opcoes] == [("total", N), ("texto", N - 1)]


def test_sem_dinheiro_num_lado_nao_ha_opcao(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", nota=_notas(), valor=_valores())
    b = _lado(con, "b", ["total"], nf=_notas(), total=_valores())
    assert valores(con, a, b, [NOTA]) == Valores((), False)


def test_coluna_da_chave_nao_e_valor(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", ["nota", "valor"], nota=_notas(), valor=_valores())
    b = _lado(con, "b", ["nf", "total"], nf=_notas(), total=_valores())
    assert [(x.a, x.b) for x in valores(con, a, b, [NOTA]).opcoes] == [("valor", "total")]


def test_com_valor_nos_dois_lados(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", ["valor"], nota=["1", "2", "3", "4", "5"],
              valor=["50.00", "0", "70.00", "80.00", "9.00"])
    b = _lado(con, "b", ["total"], nf=["1", "2", "3", "4", "6"],
              total=["50.00", "60.00", None, "81.50", "9.00"])
    [opcao] = valores(con, a, b, [NOTA]).opcoes
    assert (opcao.batem, opcao.com_valor) == (1, 2)


def test_nota_de_soma_zero_nao_e_prova(con: duckdb.DuckDBPyConnection) -> None:
    # As linhas da nota se anulam em A, e B é zero ou quase.
    a = _lado(con, "a", ["valor"], nota=_notas() * 2, valor=["10.10"] * N + ["-10.10"] * N)
    b = _lado(con, "b", ["zero", "quase"], nf=_notas(), zero=["0"] * N, quase=["0.50"] * N)
    assert valores(con, a, b, [NOTA]) == Valores((), False)


def test_valor_brasileiro_em_texto(con: duckdb.DuckDBPyConnection) -> None:
    a = _lado(con, "a", ["valor"], nota=_notas(), valor=[f"1.{100 + i},56" for i in range(N)])
    b = _lado(con, "b", ["total"], nf=_notas(), total=[f"{1100 + i}.56" for i in range(N)])
    v = valores(con, a, b, [NOTA])
    assert v.clara and v.opcoes[0].batem == N


def test_mais_colunas_do_que_uma_leitura(con: duckdb.DuckDBPyConnection) -> None:
    colunas = {**{f"v{k}": [f"{90000 + 10 * k + 7 * i}.00" for i in range(N)] for k in range(39)},
               "total": _valores(), "igual": _valores()}
    colunas = {"igual_2": _valores(), **colunas}
    a = _lado(con, "a", ["valor"], nota=_notas(), valor=_valores())
    b = _lado(con, "b", list(colunas), nf=_notas(), **colunas)
    assert valores(con, a, b, [NOTA]).opcoes == (
        OpcaoDeValor("valor", "igual_2", (), ("total", "igual"), N, 0, N),)


@pytest.mark.parametrize("inverter", [False, True])
@pytest.mark.parametrize("chave", [[NOTA], [NOTA, ("div", "div")]])
def test_as_contagens_sao_as_da_conciliacao(
    con: duckdb.DuckDBPyConnection, chave: list[tuple[str, str]], inverter: bool
) -> None:
    n = 300
    a = _lado(con, "a", ["valor"], nota=[f"00{x}" for x in _notas(n)] + _notas(40),
              div=[["x", "Y ", "z", ""][i % 4] for i in range(n + 40)],
              valor=[["10.10", "1.234,56", "abc", "", "-3", "7"][i % 6] for i in range(n + 40)])
    b = _lado(con, "b", ["total"], nf=_notas(n, 1020) * 2,
              div=[["X", "Y", "z", "w"][i % 4] for i in range(2 * n)],
              total=[["5.05", "617,28", "-7", "x", "(1,50)", "3.6",
                      "-5.05", "617.28-", "-7", "", "1,5", "R$ -3,6"][(i % n + 20) % 12]
                     for i in range(2 * n)])
    v = valores(con, a, b, chave, ("valor", "total")).opcoes[0]
    conciliar_multichave(con, [KeyDef("C", [x for x, _ in chave], [y for _, y in chave])],
                         value_col_a="valor", value_col_b="total", inverter=inverter, limite=1.0,
                         table_a="a", table_b="b")
    batem = con.execute(
        "SELECT count(DISTINCT chave_valor) FROM conciliacao_result WHERE key_id = 'C' "
        "AND abs(difference) <= 1 AND value_a <> 0 AND value_b <> 0").fetchone()
    assert batem == (v.trocado if inverter else v.batem,)
    assert batem != (0,)
    conciliar_multichave(con, [KeyDef("C", [x for x, _ in chave], [y for _, y in chave])],
                         value_col_a=None, value_col_b=None, table_a="a", table_b="b")
    assert con.execute(
        "SELECT count(DISTINCT chave_valor), count(*) FILTER (origem = 'A'), "
        "count(*) FILTER (origem = 'B') FROM conciliacao_result WHERE key_id = 'C'"
    ).fetchone() == (lambda c: (c.em_comum, c.linhas_a, c.linhas_b))(contar(con, a, b, chave))


class _Falha:
    """Conexão que falha na consulta `n`, como numa busca cancelada."""

    def __init__(self, con: duckdb.DuckDBPyConnection, n: int) -> None:
        self.con, self.n = con, n

    def execute(self, sql: str, *args: object) -> object:
        self.n -= 1
        if self.n == 0:
            raise duckdb.InterruptException("parou")
        return self.con.execute(sql, *args)


def test_nada_fica_no_cursor_de_leitura_nem_com_erro() -> None:
    data = DuckDBStore()
    with data.use() as con:
        chave = _juntas(_divisoes(), _notas())
        a = _lado(con, "a", ["valor"], divisao=_divisoes(), nota=_notas(), chave=chave,
                  valor=_valores())
        b = _lado(con, "b", ["total"], nf=_notas(), chave=chave, divisao=_divisoes(),
                  total=_valores())

    def temporarias(con: duckdb.DuckDBPyConnection) -> object:
        return con.execute("SELECT count(*) FROM duckdb_tables() WHERE temporary").fetchone()

    def ligar(con: duckdb.DuckDBPyConnection) -> None:
        assert _pares(ligacoes(con, a, b)) == [NOTA]

    def montar(con: duckdb.DuckDBPyConnection) -> None:
        with numeros(con, a, b) as lidos:
            achadas = protecoes(con, a, b, NOTA, lidos=lidos)
            assert achadas == [("divisao", "divisao")]
            assert contar(con, a, b, [NOTA, *achadas]).em_comum == N
            assert perdidas(con, a, b, [NOTA, *achadas]) == 0
            assert valores(con, a, b, [NOTA, *achadas], ("nota", "nf"), lidos=lidos).clara

    for buscar in (ligar, montar):
        with data.ler() as con:
            buscar(con)
            assert temporarias(con) == (0,)
        paradas = 0
        for n in range(1, 200):
            # Um cursor por vez: a memória do que se apaga só volta no fim da transação.
            with data.ler() as con:
                try:
                    buscar(_Falha(con, n))  # type: ignore[arg-type]
                    break
                except duckdb.InterruptException:
                    paradas += 1
                    assert temporarias(con) == (0,)
        assert 5 < paradas < 199
    # Um erro do próprio DuckDB aborta a transação: o que sobe é ele, não o da limpeza.
    with data.ler() as con, pytest.raises(duckdb.CatalogException, match="nao_existe"):
        ligacoes(con, a, Lado("nao_existe", ("x",), frozenset(), frozenset(), frozenset()))
    data.close()
