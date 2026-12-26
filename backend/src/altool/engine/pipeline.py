"""Conciliação completa: Estorno (A) → Cancelamento (B) → Conciliação (A×B).

Estorno e cancelamento viram marcas: a linha já sai com o status e não entra nas chaves.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable, Sequence

import duckdb

from ..domain.avisos import ALERTA, INFO, MAX_EXEMPLOS, Aviso, numero, reais
from ..domain.chaves import normalizar_parte
from ..domain.constants import GROUP_ESTORNO, GROUP_NF_CANCELADA, STATUS_NAO_AVALIADO
from ..domain.estorno import SEM_PAR, LinhaEstorno, marcar_estornos
from .conciliacao import KeyDef, Marcas, conciliar_multichave, distribuicao_status
from .qualidade import avisos_do_resultado
from .sql_chaves import parte_sql
from .sql_valores import ilegivel_sql, usa_ponto_milhar, valor_sql


@dataclass(frozen=True)
class EstornoConfig:
    """`col_a`/`col_b`: "Estorno c/" e número do documento, em qualquer ordem."""

    col_a: str
    col_b: str
    col_soma: str


@dataclass(frozen=True)
class CancelamentoConfig:
    coluna: str
    valor_cancelado: str = "S"  # aceita vários, separados por vírgula: "S, Sim"
    valor_nao_cancelado: str = "N"


@dataclass(frozen=True)
class ConciliacaoResult:
    linhas: int  # total de linhas no resultado
    estorno_pares: int
    estorno_docs: int
    canceladas: int
    distribuicao: dict[str, int]  # por status
    avisos: list[Aviso] = field(default_factory=list)


# ------------------------------------------------------------------ estorno

def _documento_sql(ref: str) -> str:
    return f"NULLIF({parte_sql(ref)}, '0')"


def coluna_de_referencia(
    con: duckdb.DuckDBPyConnection, tabela: str, col_a: str, col_b: str
) -> tuple[str, str]:
    """(referência, documento). "Estorno c/" é a menos preenchida; empate mantém `col_a`."""
    n_a, n_b = con.execute(
        f"""SELECT count({_documento_sql(f'"{col_a}"')}), count({_documento_sql(f'"{col_b}"')}) """
        f'FROM "{tabela}"'
    ).fetchone() or (0, 0)
    return (col_b, col_a) if n_b < n_a else (col_a, col_b)


def _com_estorno_sql(con: duckdb.DuckDBPyConnection, cfg: EstornoConfig, tabela: str) -> str:
    """`WITH t`: id, ref, doc e centavos de cada linha. Valor ilegível fica fora da soma."""
    ref, doc = coluna_de_referencia(con, tabela, cfg.col_a, cfg.col_b)
    q = f'"{cfg.col_soma}"'
    pm = usa_ponto_milhar(con, tabela, cfg.col_soma)
    return (
        f"""WITH t AS (SELECT rowid AS id, {_documento_sql(f'"{ref}"')} AS ref, """
        f"""{_documento_sql(f'"{doc}"')} AS doc, """
        f"CAST(round(COALESCE({valor_sql(q, ponto_milhar=pm)}, 0) * 100) AS BIGINT) AS centavos "
        f'FROM "{tabela}" WHERE NOT {ilegivel_sql(q, ponto_milhar=pm)}) ')


def documentos_citados(
    con: duckdb.DuckDBPyConnection, cfg: EstornoConfig, tabela: str
) -> tuple[int, bool]:
    """Quantos documentos são citados, e se algum deles está na base. Não traz as linhas."""
    quantos, algum = con.execute(
        _com_estorno_sql(con, cfg, tabela)
        + "SELECT count(DISTINCT ref), count(*) FILTER (ref IN (SELECT doc FROM t)) > 0 FROM t"
    ).fetchone() or (0, False)
    return int(quantos), bool(algum)


def linhas_de_estorno(
    con: duckdb.DuckDBPyConnection, cfg: EstornoConfig, tabela: str
) -> list[LinhaEstorno]:
    """Só as envolvidas: citam alguém ou são citadas."""
    return [LinhaEstorno(*r) for r in con.execute(
        _com_estorno_sql(con, cfg, tabela) + "SELECT id, ref, doc, centavos FROM t "
        "WHERE ref IS NOT NULL OR doc IN (SELECT ref FROM t WHERE ref IS NOT NULL) ORDER BY id"
    ).fetchall()]


def marcas_de_estorno(
    con: duckdb.DuckDBPyConnection, cfg: EstornoConfig, tabela: str
) -> tuple[Marcas, list[Aviso]]:
    linhas = linhas_de_estorno(con, cfg, tabela)
    marcas = marcar_estornos(linhas)
    sobras = [ln for ln in linhas if marcas.get(ln.id) == SEM_PAR]
    if not sobras:
        return marcas, []
    soma = reais(sum(ln.centavos for ln in sobras) / 100)
    return marcas, [Aviso(
        "ESTORNO_SEM_PAR", ALERTA,
        f'{numero(len(sobras))} linha(s) com "Estorno c/" preenchido não têm um par que zere '
        f"(soma {soma}). Ficaram fora da conciliação.", len(sobras),
        [{"documento": ln.documento, "estorno com": ln.estorno_com,
          "valor": reais(ln.centavos / 100)} for ln in sobras[:MAX_EXEMPLOS]])]


# -------------------------------------------------------------- cancelamento

def _valores(texto: str | None) -> list[str]:
    return [v for p in (texto or "").split(",") if (v := normalizar_parte(p)) is not None]


def indicador_sql(ref: str, valores: str | None) -> tuple[str, list[str]]:
    """Condição "o indicador é um destes valores", sem ligar para espaço nem maiúscula."""
    lista = _valores(valores)
    if not lista:
        return "false", []
    return f"COALESCE({parte_sql(ref)} IN ({', '.join('?' * len(lista))}), false)", list(lista)


def marcas_de_cancelamento(
    con: duckdb.DuckDBPyConnection, cfg: CancelamentoConfig, tabela: str
) -> tuple[Marcas, list[Aviso]]:
    ref = f'"{cfg.coluna}"'
    sim, p_sim = indicador_sql(ref, cfg.valor_cancelado)
    nao, p_nao = indicador_sql(ref, cfg.valor_nao_cancelado)
    marca = (STATUS_NAO_AVALIADO, GROUP_NF_CANCELADA)
    marcas = {
        int(r[0]): marca
        for r in con.execute(f'SELECT rowid FROM "{tabela}" WHERE {sim}', p_sim).fetchall()
    }
    avisos: list[Aviso] = []
    outros = con.execute(
        f'SELECT {parte_sql(ref)} AS v, count(*) FROM "{tabela}" '
        f"WHERE {parte_sql(ref)} IS NOT NULL AND NOT {sim} AND NOT {nao} GROUP BY 1 ORDER BY 2 DESC, 1",
        [*p_sim, *p_nao],
    ).fetchall()
    if outros:
        n = sum(r[1] for r in outros)
        avisos.append(Aviso(
            "INDICADOR_DESCONHECIDO", ALERTA,
            f"{numero(n)} linha(s) da Base B têm um indicador de cancelamento que não está na "
            "configuração. Elas entraram na conciliação.", n,
            [{"valor": v, "linhas": q} for v, q in outros[:MAX_EXEMPLOS]]))
    if not marcas:
        avisos.append(Aviso(
            "NENHUMA_CANCELADA", INFO, "Nenhuma nota cancelada foi encontrada na Base B.", 0))
    return marcas, avisos


# ---------------------------------------------------------------- orquestração

def run_conciliacao(
    con: duckdb.DuckDBPyConnection,
    keys: Sequence[KeyDef],
    *,
    value_col_a: str | None,
    value_col_b: str | None,
    inverter: bool = False,
    limite: float = 0.0,
    estorno: EstornoConfig | None = None,
    cancelamento: CancelamentoConfig | None = None,
    table_a: str | None = "base_a",
    table_b: str | None = "base_b",
    result: str = "conciliacao_result",
    conciliar: bool = True,
    etapa: Callable[[str], None] = lambda _: None,
) -> ConciliacaoResult:
    """Resultado nível-linha em `result`, mais as contagens e os avisos.

    `conciliar=False` roda só o estorno (Base A) e o cancelamento (Base B) informados.
    `etapa` é avisado do nome de cada passo antes de ele começar.
    """
    avisos: list[Aviso] = []
    marks_a: Marcas = {}
    if estorno is not None and table_a:
        etapa("aplicando_estorno")
        marks_a, novos = marcas_de_estorno(con, estorno, table_a)
        avisos += novos
    marks_b: Marcas = {}
    if cancelamento is not None and table_b:
        etapa("aplicando_cancelamento")
        marks_b, novos = marcas_de_cancelamento(con, cancelamento, table_b)
        avisos += novos
    elif conciliar:
        avisos.append(Aviso(
            "SEM_CANCELAMENTO", ALERTA,
            "Esta conciliação rodou sem regra de notas canceladas.", 0))

    if conciliar:
        etapa("conciliando")
    linhas = conciliar_multichave(
        con, keys, value_col_a=value_col_a, value_col_b=value_col_b,
        inverter=inverter, limite=limite, table_a=table_a, table_b=table_b,
        marks_a=marks_a, marks_b=marks_b, result=result, conciliar=conciliar,
        mostrar_a=[estorno.col_a, estorno.col_b] if estorno and not conciliar else [],
        mostrar_b=[cancelamento.coluna] if cancelamento and not conciliar else [],
    )
    avisos += avisos_do_resultado(
        con, result, value_col_a=value_col_a, value_col_b=value_col_b, inverter=inverter)
    pares = sum(1 for _, grupo in marks_a.values() if grupo == GROUP_ESTORNO)
    return ConciliacaoResult(
        linhas=linhas, estorno_pares=pares, estorno_docs=len(marks_a) - pares,
        canceladas=len(marks_b), distribuicao=distribuicao_status(con, result), avisos=avisos,
    )
