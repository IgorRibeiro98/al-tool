"""Que colunas ligam as duas bases, só pelos dados."""

from __future__ import annotations

from collections.abc import Iterator, Sequence

import duckdb
import pytest

from altool.engine import cruzamento
from altool.engine.cruzamento import Descartadas, Lado, Ligacao, descartadas, ligacoes
from altool.engine.data_store import DuckDBStore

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
        a = _lado(con, "a", divisao=_divisoes(), nota=_notas(), chave=chave)
        b = _lado(con, "b", nf=_notas(), chave=chave)

    def temporarias(con: duckdb.DuckDBPyConnection) -> object:
        return con.execute("SELECT count(*) FROM duckdb_tables() WHERE temporary").fetchone()

    with data.ler() as con:
        assert _pares(ligacoes(con, a, b)) == [("nota", "nf")]
        assert temporarias(con) == (0,)
        paradas = 0
        for n in range(1, 100):
            try:
                ligacoes(_Falha(con, n), a, b)  # type: ignore[arg-type]
                break
            except duckdb.InterruptException:
                paradas += 1
                assert temporarias(con) == (0,)
        assert paradas > 5
    # Um erro do próprio DuckDB aborta a transação: o que sobe é ele, não o da limpeza.
    with data.ler() as con, pytest.raises(duckdb.CatalogException, match="nao_existe"):
        ligacoes(con, a, Lado("nao_existe", ("x",), frozenset(), frozenset(), frozenset()))
    data.close()
