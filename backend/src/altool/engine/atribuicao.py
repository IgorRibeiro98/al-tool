"""Atribuição — cópia de colunas de uma base origem para uma destino, por chave.

- Casa pela chave normalizada (`domain.chaves`), a mesma da conciliação; parte vazia não casa.
- Chaves em ordem de prioridade: cada linha do destino usa só a primeira que casa.
- Modos: OVERWRITE (sempre) e ONLY_EMPTY (só se a célula do destino está vazia).
- Origem sem valor nunca apaga o destino.
- Chave repetida na origem: a coluna só é copiada se todas as linhas concordam. A decisão é por
  coluna; na dúvida o destino fica como está, e um aviso diz onde.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Sequence

import duckdb

from ..domain.avisos import ALERTA, INFO, MAX_EXEMPLOS, Aviso, numero
from .sql_chaves import chave_sql
from .sql_valores import usa_ponto_milhar

MODE_OVERWRITE = "OVERWRITE"
MODE_ONLY_EMPTY = "ONLY_EMPTY"


@dataclass(frozen=True)
class AtribKey:
    key_id: str
    origem_cols: Sequence[str]
    destino_cols: Sequence[str]
    valores: Sequence[bool] = ()  # por parte: é coluna de valor (compara como número)


@dataclass(frozen=True)
class AtribuicaoConfig:
    keys: Sequence[AtribKey]
    selected_columns: Sequence[str]  # colunas a copiar da origem
    mode: str = MODE_OVERWRITE


@dataclass(frozen=True)
class AtribuicaoResult:
    linhas: int  # linhas do destino com correspondência
    por_chave: dict[str, int]
    ambiguas: dict[str, int] = field(default_factory=dict)  # coluna → linhas do destino
    origem_vazia: dict[str, int] = field(default_factory=dict)  # coluna → linhas do destino
    avisos: list[Aviso] = field(default_factory=list)


def _import_value_sql(expr: str) -> str:
    """`normalize_import_value` em SQL."""
    return f"CASE WHEN lower(trim({expr})) IN ('', 'null') THEN NULL ELSE trim({expr}) END"


def _is_empty_sql(expr: str) -> str:
    """`is_empty_value` em SQL."""
    return f"(COALESCE(lower(trim({expr})), '') IN ('', 'null', '0', '0.00'))"


def _columns(con: duckdb.DuckDBPyConnection, table: str) -> set[str]:
    return {d[0] for d in con.execute(f'SELECT * FROM "{table}" LIMIT 0').description}


def atribuir(
    con: duckdb.DuckDBPyConnection,
    config: AtribuicaoConfig,
    *,
    table_origem: str = "base_origem",
    table_destino: str = "base_destino",
    result: str = "atribuicao_result",
) -> AtribuicaoResult:
    """Executa a atribuição e materializa `result`. Retorna contagens e avisos.

    `result` tem: dest_row_id, orig_row_id, matched_key, uma coluna por selected_column (com o
    valor final, já aplicado o modo de escrita) e uma `CHAVE_n` por chave, normalizada.
    """
    if config.mode not in (MODE_OVERWRITE, MODE_ONLY_EMPTY):
        raise ValueError(f"modo inválido: {config.mode}")
    sel = list(config.selected_columns)
    if faltam := [c for c in sel if c not in _columns(con, table_origem)]:
        raise ValueError(f"colunas que não existem na base de origem: {', '.join(faltam)}")
    keys = [k for k in config.keys if k.origem_cols and k.destino_cols]
    for k in keys:
        if len(k.origem_cols) != len(k.destino_cols):
            raise ValueError(
                f"a chave {k.key_id} tem {len(k.origem_cols)} coluna(s) na origem e "
                f"{len(k.destino_cols)} no destino")

    _preparar(con, "_ao", table_origem, [(k.origem_cols, k.valores) for k in keys])
    _preparar(con, "_ad", table_destino, [(k.destino_cols, k.valores) for k in keys])
    # v{j} = valor comum das linhas da origem; x{j} = outro valor, quando elas discordam.
    con.execute(
        "CREATE OR REPLACE TEMP TABLE _ac(rid BIGINT, orig_rid BIGINT, key_id VARCHAR, "
        "chave VARCHAR" + "".join(f", v{j} VARCHAR, x{j} VARCHAR" for j in range(len(sel))) + ")"
    )
    por_chave = {
        k.key_id: _casar(con, i, k.key_id, sel, table_origem) for i, k in enumerate(keys)
    }
    grava = _gravar(con, keys, config.mode, sel, table_destino, result)
    ambiguas, vazias, avisos = _conferir(con, keys, sel, grava, table_destino)
    for t in ("_ao", "_ad", "_ac"):
        con.execute(f"DROP TABLE IF EXISTS temp.{t}")
    return AtribuicaoResult(
        linhas=sum(por_chave.values()), por_chave=por_chave,
        ambiguas=ambiguas, origem_vazia=vazias, avisos=avisos,
    )


def _preparar(
    con: duckdb.DuckDBPyConnection, out: str, table: str,
    chaves: Sequence[tuple[Sequence[str], Sequence[bool]]],
) -> None:
    """Tabela temporária (rid, k0..kn) com as chaves normalizadas."""
    milhar = {
        c: usa_ponto_milhar(con, table, c)
        for c in {c for cols, vals in chaves for c, v in zip(cols, vals) if v}
    }
    partes = "".join(
        f", {chave_sql(cols, valores=vals, milhar=[milhar.get(c, False) for c in cols])} AS k{i}"
        for i, (cols, vals) in enumerate(chaves)
    )
    con.execute(
        f'CREATE OR REPLACE TEMP TABLE {out} AS SELECT rowid AS rid{partes} FROM "{table}"')


def _casar(
    con: duckdb.DuckDBPyConnection, i: int, key_id: str, sel: list[str], table_origem: str
) -> int:
    """Casa pela chave `i` as linhas do destino que nenhuma chave anterior casou."""
    con.execute(
        "CREATE OR REPLACE TEMP TABLE _ap AS "
        f"SELECT rid, k{i} AS chave FROM _ad WHERE k{i} IS NOT NULL "
        "AND rid NOT IN (SELECT rid FROM _ac)"
    )
    resumo = "".join(
        f", min({v}) AS v{j}, NULLIF(max({v}), min({v})) AS x{j}"
        for j, v in enumerate(_import_value_sql(f'o."{c}"') for c in sel)
    )
    cols = "".join(f", g.v{j}, g.x{j}" for j in range(len(sel)))
    con.execute(
        f"INSERT INTO _ac SELECT p.rid, g.orig_rid, ?, p.chave{cols} FROM _ap p JOIN ("
        f"SELECT k.k{i} AS chave, min(o.rowid) AS orig_rid{resumo} "
        f'FROM _ao k JOIN "{table_origem}" o ON o.rowid = k.rid '
        f"WHERE k.k{i} IN (SELECT chave FROM _ap) GROUP BY 1) g ON g.chave = p.chave",
        [key_id],
    )
    con.execute("DROP TABLE _ap")
    return _um(con, "SELECT count(*) FROM _ac WHERE key_id = ?", [key_id])


def _gravar(
    con: duckdb.DuckDBPyConnection, keys: Sequence[AtribKey], mode: str, sel: list[str],
    table_destino: str, result: str,
) -> list[str]:
    """Materializa `result`. Devolve, por coluna, a condição "o modo permite escrever aqui"."""
    cols_d = _columns(con, table_destino)
    grava, finais = [], []
    for j, c in enumerate(sel):
        atual = f'd."{c}"' if c in cols_d else "NULL"
        pode = _is_empty_sql(atual) if mode == MODE_ONLY_EMPTY and c in cols_d else "true"
        grava.append(pode)
        finais.append(
            f"CASE WHEN {pode} AND c.v{j} IS NOT NULL AND c.x{j} IS NULL THEN c.v{j} "
            f'ELSE CAST({atual} AS VARCHAR) END AS "{c}"')
    chaves = [f"""k.k{i} AS "{k.key_id.replace('"', '""')}\"""" for i, k in enumerate(keys)]
    con.execute(f'DROP TABLE IF EXISTS "{result}"')
    con.execute(
        f'CREATE TABLE "{result}" AS SELECT '
        + ", ".join(["c.rid AS dest_row_id", "c.orig_rid AS orig_row_id",
                     "c.key_id AS matched_key", *finais, *chaves])
        + f' FROM _ac c JOIN "{table_destino}" d ON d.rowid = c.rid JOIN _ad k ON k.rid = c.rid '
        "ORDER BY c.rid"
    )
    return grava


def _conferir(
    con: duckdb.DuckDBPyConnection, keys: Sequence[AtribKey], sel: list[str], grava: list[str],
    table_destino: str,
) -> tuple[dict[str, int], dict[str, int], list[Aviso]]:
    """O que não foi copiado, e por quê: (ambíguas, origem vazia, avisos)."""
    de = f'FROM _ac c JOIN "{table_destino}" d ON d.rowid = c.rid'
    duvida = [f"({g} AND c.x{j} IS NOT NULL)" for j, g in enumerate(grava)]
    sem_valor = [f"({g} AND c.v{j} IS NULL)" for j, g in enumerate(grava)]
    ambiguas, n_ambiguas = _contar(con, sel, duvida, de)
    vazias, n_vazias = _contar(con, sel, sem_valor, de)
    avisos: list[Aviso] = []

    if ambiguas:
        por_coluna = max(1, MAX_EXEMPLOS // len(ambiguas))
        exemplos: list[dict[str, object]] = []
        for j, c in enumerate(sel):
            if c in ambiguas and len(exemplos) < MAX_EXEMPLOS:
                exemplos += [
                    {"coluna": c, "chave": k, "valores": f"{a}; {b}", "linhas do destino": n}
                    for k, a, b, n in con.execute(
                        f"SELECT c.chave, any_value(c.v{j}), any_value(c.x{j}), count(*) {de} "
                        f"WHERE {duvida[j]} GROUP BY c.key_id, c.chave ORDER BY 4 DESC, 1 "
                        f"LIMIT {por_coluna}").fetchall()]
        avisos.append(Aviso(
            "ATRIBUICAO_AMBIGUA", ALERTA,
            f"{numero(n_ambiguas)} linha(s) do destino têm mais de um valor possível na origem. "
            "Nessas colunas o destino ficou como estava.", n_ambiguas, exemplos))
    if vazias:
        avisos.append(Aviso(
            "ORIGEM_VAZIA", INFO,
            f"Em {numero(n_vazias)} linha(s) a origem não tinha valor. "
            "Nessas colunas o destino ficou como estava.", n_vazias,
            [{"coluna": c, "linhas do destino": n} for c, n in vazias.items()][:MAX_EXEMPLOS]))

    fora = "FROM _ad WHERE rid NOT IN (SELECT rid FROM _ac)"
    if n_fora := _um(con, f"SELECT count(*) {fora}"):
        chave = f"COALESCE({', '.join(f'k{i}' for i in range(len(keys)))}, NULL)" if keys else "NULL"
        avisos.append(Aviso(
            "SEM_CORRESPONDENCIA", INFO,
            f"{numero(n_fora)} de {numero(_um(con, 'SELECT count(*) FROM _ad'))} linha(s) do "
            "destino não têm correspondência na origem e não mudaram.", n_fora,
            [{"chave": k or "(sem chave)", "linhas do destino": n} for k, n in con.execute(
                f"SELECT {chave}, count(*) {fora} GROUP BY 1 ORDER BY 2 DESC, 1 "
                f"LIMIT {MAX_EXEMPLOS}").fetchall()]))
    return ambiguas, vazias, avisos


def _contar(
    con: duckdb.DuckDBPyConnection, sel: list[str], condicoes: list[str], de: str
) -> tuple[dict[str, int], int]:
    """({coluna: linhas}, linhas com ao menos uma coluna) que atendem à condição da coluna."""
    if not sel:
        return {}, 0
    row = con.execute(
        "SELECT " + ", ".join(f"count(*) FILTER ({x})" for x in condicoes)
        + f", count(*) FILTER ({' OR '.join(condicoes)}) {de}").fetchone() or ()
    return {c: n for c, n in zip(sel, row) if n}, row[-1]


def _um(con: duckdb.DuckDBPyConnection, sql: str, params: Sequence[Any] = ()) -> int:
    row = con.execute(sql, list(params)).fetchone()
    return int(row[0]) if row else 0


def aplicar_no_destino(
    con: duckdb.DuckDBPyConnection, columns: Sequence[str], *, table_destino: str, result: str
) -> None:
    """Grava as colunas atribuídas na própria base de destino, criando as que faltam.

    `result` já traz o valor final de cada célula (modo de escrita aplicado); as linhas sem
    correspondência não são tocadas. `columns` são as mesmas de `atribuir`, na mesma ordem. Chame
    numa transação: quem lê não pode ver a coluna vazia.
    """
    if not columns:
        return
    existing = _columns(con, table_destino)
    # Pelo lugar, depois das três da linha: uma coluna da planilha chamada "matched_key" tem outro nome ali.
    no_resultado = [d[0] for d in con.execute(f'SELECT * FROM "{result}" LIMIT 0').description][3:]
    sets = ", ".join(f'"{c}" = r."{n}"' for c, n in zip(columns, no_resultado))
    for c in columns:
        if c not in existing:
            con.execute(f'ALTER TABLE "{table_destino}" ADD COLUMN "{c}" VARCHAR')
    con.execute(
        f'UPDATE "{table_destino}" SET {sets} FROM "{result}" r '
        f'WHERE "{table_destino}".rowid = r.dest_row_id'
    )
