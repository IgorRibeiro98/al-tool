"""Coluna de valor da base e as colunas que o app deriva dela.

A ata pede `ABS` e `Inverter` em todas as bases, sempre. `ABS` é o valor sem sinal; `Inverter`
mantém o valor na Base A (contábil) e troca o sinal na Base B (fiscal).

`base_columns.derivada` marca as colunas criadas aqui ("ABS"/"INVERTER"). As manuais, criadas
pelos botões da tela, têm o título igual ao nome interno e continuam do usuário.

Nada é apagado da tabela: uma conciliação antiga ou uma chave pode usar a coluna.
"""

from __future__ import annotations

import re
import sqlite3
from collections.abc import Iterable, Mapping, Sequence
from typing import Any

import duckdb

from ..engine.data_store import DuckDBStore
from ..engine.db import colunas_da_tabela
from ..engine.sql_valores import ilegivel_sql, usa_ponto_milhar, valor_sql, vazio_sql
from ..metadata.store import MetadataStore
from . import versoes

ABS = "ABS"
INVERTER = "INVERTER"
MESMO = "MESMO"  # o valor como está: a `Inverter` da Base A
_TITULOS = {ABS: "ABS", INVERTER: "Inverter"}
# Na Base A o nome é outro de propósito: `inverter_x` já é a coluna manual, que troca o sinal
# também na A. Uma configuração que a usa não pode receber outra coisa com o mesmo nome.
_PREFIXO_INVERTER = {"CONTABIL": "inverter_a_", "FISCAL": "inverter_"}
# Os começos de nome de uma derivada ou cópia; o mais comprido antes do que ele contém.
_PREFIXOS = ("abs_", "inverter_a_", "inverter_")

_AMOSTRA = 10_000
_NOMES_PROVAVEIS = ("valor", "montante")


def _tabela(store: MetadataStore, base_id: int) -> str:
    row = store.query_one("SELECT tabela_sqlite FROM bases WHERE id=?", (base_id,))
    if row is None or not row["tabela_sqlite"]:
        raise ValueError("base não ingerida")
    return str(row["tabela_sqlite"])


def _tipo(store: MetadataStore, base_id: int) -> str:
    row = store.query_one("SELECT tipo FROM bases WHERE id=?", (base_id,))
    return str(row["tipo"]) if row else "FISCAL"


def _listadas(store: MetadataStore, base_id: int) -> dict[str, dict[str, Any]]:
    return {str(r["sqlite_name"]): dict(r) for r in store.query_all(
        "SELECT * FROM base_columns WHERE base_id=? ORDER BY col_index", (base_id,))}


def _expressao(ref: str, op: str, *, troca_sinal: bool, ponto_milhar: bool) -> str:
    """Número como texto. Um valor ilegível fica como está, para não virar zero ao conciliar."""
    n = valor_sql(ref, ponto_milhar=ponto_milhar)
    n = f"abs({n})" if op == ABS else (f"0.0 - {n}" if troca_sinal else f"0.0 + {n}")
    return (f"COALESCE(CAST({n} AS VARCHAR), "
            f"CASE WHEN {ilegivel_sql(ref, ponto_milhar=ponto_milhar)} THEN {ref} END)")


def _expressoes(
    con: duckdb.DuckDBPyConnection, tabela: str, coluna: str, tipo: str
) -> dict[str, str]:
    """{"ABS": sql, "INVERTER": sql} a partir do que `coluna` tem agora em `tabela`."""
    pm = usa_ponto_milhar(con, tabela, coluna)
    return {op: _expressao(f'"{coluna}"', op, troca_sinal=tipo != "CONTABIL", ponto_milhar=pm)
            for op in (ABS, INVERTER)}


def _difere(con: duckdb.DuckDBPyConnection, tabela: str, coluna: str, expr: str) -> bool:
    return con.execute(
        f'SELECT 1 FROM "{tabela}" WHERE '
        f"CASE WHEN \"{coluna}\" = '-0.0' THEN '0.0' ELSE \"{coluna}\" END "
        f"IS DISTINCT FROM {expr} LIMIT 1").fetchone() is not None


def _alvo(
    con: duckdb.DuckDBPyConnection, tabela: str, listadas: dict[str, dict[str, Any]],
    nome: str, expr: str, *, derivada: str | None, copia_de: tuple[str, str] | None = None,
) -> tuple[str, bool]:
    """A coluna para guardar `expr`, e se falta gravar: `nome`, ou `nome_2`… se ele é de outra coisa.

    Só serve uma coluna existente se já tem esses valores, ou se é do mesmo dono (`derivada`).
    Cópia de botão não tem marca: o dono é a coluna e a operação (`copia_de`) que o nome diz. Sem
    `copia_de`, nenhuma é regravada.
    """
    existentes = colunas_da_tabela(con, tabela)
    n, alvo = 1, nome
    while alvo in existentes:
        col = listadas.get(alvo)
        if col is None or col["derivada"] or col["excel_name"] == alvo:  # não veio da planilha
            if not _difere(con, tabela, alvo, expr):
                return alvo, False
            if col is not None and col["derivada"] == derivada and (derivada or copia_de and (
                    # "b": cópia de botão troca o sinal nos dois lados, e `inverter_a_x` é a de `a_x`.
                    origem(alvo, "b", listadas, None) == copia_de
                    # No primeiro nome, o `_2` de um título repetido só seria número de desempate
                    # se o nome sem ele estivesse ocupado, na lista ou fora dela.
                    or alvo == nome != _sem_numero(nome) and _sem_numero(nome) not in existentes)):
                return alvo, True
        n += 1
        alvo = f"{nome}_{n}"
    return alvo, True


def _gravar(con: duckdb.DuckDBPyConnection, tabela: str, valores: dict[str, str]) -> None:
    """Grava {coluna: sql} em `tabela`, criando antes as que faltam."""
    if not valores:
        return
    existentes = colunas_da_tabela(con, tabela)
    for nome in valores:
        if nome not in existentes:
            con.execute(f'ALTER TABLE "{tabela}" ADD COLUMN "{nome}" VARCHAR')
    sets = ", ".join(f'"{nome}" = {expr}' for nome, expr in valores.items())
    con.execute(f'UPDATE "{tabela}" SET {sets}')


def _gravar_na_base(
    store: MetadataStore, con: duckdb.DuckDBPyConnection, base_id: int, tabela: str,
    valores: dict[str, str],
) -> str:
    """Grava {coluna: sql} na base, tudo de uma vez. Devolve a tabela para `versoes.mudou`."""
    sobrescreve = not colunas_da_tabela(con, tabela).isdisjoint(valores)
    with versoes.alterar(store, con, base_id, sobrescreve=sobrescreve) as tabela:
        _gravar(con, tabela, valores)
    return tabela


def _listar(
    tx: sqlite3.Connection, base_id: int, nome: str, titulo: str, derivada: str | None
) -> None:
    """Põe a coluna na lista da base, já como monetária."""
    if derivada:
        tx.execute("UPDATE base_columns SET excel_name=?, derivada=?, is_monetary=1 "
                   "WHERE base_id=? AND sqlite_name=?", (titulo, derivada, base_id, nome))
    tx.execute(
        "INSERT INTO base_columns (base_id, col_index, excel_name, sqlite_name, is_monetary, do_app, "
        "derivada) SELECT ?, (SELECT coalesce(max(col_index), 0) + 1 FROM base_columns WHERE "
        "base_id=?), ?, ?, 1, 1, ? WHERE NOT EXISTS "
        "(SELECT 1 FROM base_columns WHERE base_id=? AND sqlite_name=?)",
        (base_id, base_id, titulo, nome, derivada, base_id, nome))


def criar_manual(
    store: MetadataStore, data: DuckDBStore, base_id: int, coluna: str, op: str, *,
    refazer: bool = True,
) -> tuple[str, bool]:
    """Botão da tela: `abs_x` ou `inverter_x`, esta sempre com o sinal trocado.

    Com `refazer`, a cópia velha desta coluna é refeita no lugar. Sem ele, nada é regravado: só
    serve a que já tem esses valores. Devolve o nome da cópia e se ela já estava na lista da base.
    """
    nome = f"{op.lower()}_{coluna}"
    with data.use() as con:
        listadas = _listadas(store, base_id)
        if coluna not in listadas:
            raise ValueError(f"coluna inexistente na base: {coluna}")
        tabela = _tabela(store, base_id)
        expr = _expressao(f'"{coluna}"', op, troca_sinal=True,
                          ponto_milhar=usa_ponto_milhar(con, tabela, coluna))
        nome, falta = _alvo(con, tabela, listadas, nome, expr, derivada=None,
                            copia_de=(coluna, op) if refazer else None)
        if falta:
            tabela = _gravar_na_base(store, con, base_id, tabela, {nome: expr})
        if falta or nome not in listadas:
            with store.tx() as tx:
                _listar(tx, base_id, nome, nome, None)
                versoes.mudou(tx, base_id, tabela)
    return nome, nome in listadas


def _fonte(coluna: str, listadas: dict[str, dict[str, Any]]) -> str:
    """De `abs_x` ou `inverter_x` chega a `x`, para não derivar uma derivada."""
    for prefixo in _PREFIXOS:
        resto = coluna.removeprefix(prefixo)
        if resto != coluna and resto in listadas:
            return resto
    return coluna


def origens_possiveis(coluna: str) -> set[str]:
    """`coluna` e as de que ela pode ter sido derivada, só pelo nome (`inverter_x_2` → `x`).

    Como `_fonte`, para quando não há uma base para dizer quais colunas existem.
    """
    return {nome.removeprefix(prefixo)
            for nome in (coluna, _sem_numero(coluna))
            for prefixo in ("", *_PREFIXOS)}


def pode_ser_derivada(coluna: str, listadas: Mapping[str, Mapping[str, Any]]) -> bool:
    """Pelo nome: `coluna` é `abs_x`, `inverter_x` ou `inverter_a_x`, e a base tem a `x`?"""
    return coluna.startswith(_PREFIXOS) and not (
        origens_possiveis(coluna) - {coluna}).isdisjoint(listadas)


def _sem_numero(coluna: str) -> str:
    """`coluna` sem o `_2`, `_3`… do fim."""
    return re.sub(r"_\d+$", "", coluna)


def origem(
    coluna: str, lado: str, listadas: Mapping[str, Mapping[str, Any]], coluna_valor: str | None
) -> tuple[str, str | None]:
    """De que coluna `coluna` sai, e como: ABS, INVERTER (sinal trocado) ou MESMO.

    `listadas` e `coluna_valor` são os da base em que ela está. (`coluna`, None) se não é derivada,
    ou se o nome não diz de qual das duas ela saiu. Com a base da regra excluída (`listadas` vazia),
    no lado A `inverter_a_x` é lida pelo prefixo, como MESMO de `x`.
    """
    col = listadas.get(coluna)
    if col is not None and not col["do_app"]:
        return coluna, None
    marca = col["derivada"] if col is not None else None
    if marca == INVERTER and lado == "a":
        marca = MESMO
    if marca and coluna_valor:
        return coluna_valor, marca
    # Na lista e sem marca é cópia de botão, que troca o sinal também na Base A: ali,
    # `inverter_a_x` é a cópia da coluna `a_x`.
    copia = col is not None and not marca
    efeitos = {"abs_": ABS, "inverter_": INVERTER}
    if lado == "a" and not copia:
        efeitos["inverter_a_"] = MESMO

    def fontes(nome: str) -> list[tuple[str, str]]:
        return [(nome.removeprefix(p), marca or efeitos[p])
                for p in _PREFIXOS if p in efeitos and nome.startswith(p)]

    achadas, sem_numero = fontes(coluna), _sem_numero(coluna)
    inteiras = [x for x in achadas if x[0] in listadas]
    cortadas = [x for x in fontes(sem_numero) if x[0] in listadas and sem_numero != coluna]
    # O `_2` é do título repetido (`total_2`) ou da cópia de `total`, que achou o nome ocupado,
    # talvez por uma coluna fora da lista? Havendo as duas, quem decide é a pessoa.
    if inteiras and cortadas:
        return coluna, None
    if inteiras or cortadas:
        return (inteiras or cortadas)[0]
    return achadas[0] if achadas else (coluna, None)


def derivada_de(
    store: MetadataStore, base_id: int, lado: str, fonte: str, efeito: str, valor: str | None
) -> tuple[str, str | None]:
    """A derivada de `fonte` com esse `efeito` nesta base: o nome e o que falta criar.

    Só valem as marcadas pelo app e as previstas: o nome de uma cópia não prova os valores dela.
    A operação é a que falta pedir a `criar_manual`, ou None. `valor` é a coluna de valor da
    rodada neste lado, já com o nome que tem nesta base.
    """
    listadas = _listadas(store, base_id)
    escolhida = atual(store, base_id)
    for nome, col in listadas.items():
        if col["derivada"] and origem(nome, lado, listadas, escolhida) == (fonte, efeito):
            return nome, None
    if valor and _fonte(valor, listadas) == fonte:
        # Das previstas se sabe a fonte: só com ela, o nome não é ambíguo.
        for nome in sorted(previstas(store, base_id, valor) - listadas.keys()):
            if origem(nome, lado, {fonte: listadas.get(fonte, {})}, None) == (fonte, efeito):
                return nome, None
    if efeito == MESMO:  # a própria fonte: `inverter_x` trocaria o sinal
        return fonte, None
    return f"{efeito.lower()}_{fonte}", efeito


def definir(store: MetadataStore, data: DuckDBStore, base_id: int, coluna: str) -> None:
    """Define a coluna de valor da base e cria `ABS` e `Inverter` a partir dela."""
    with data.use() as con:
        listadas = _listadas(store, base_id)
        coluna = _fonte(coluna, listadas)
        if coluna not in listadas:
            raise ValueError(f"coluna inexistente na base: {coluna}")
        tabela, tipo = _tabela(store, base_id), _tipo(store, base_id)
        expressoes = _expressoes(con, tabela, coluna, tipo)
        nomes = {ABS: f"abs_{coluna}", INVERTER: _PREFIXO_INVERTER.get(tipo, "inverter_") + coluna}
        faltam: dict[str, str] = {}
        for op, expr in expressoes.items():
            nomes[op], falta = _alvo(con, tabela, listadas, nomes[op], expr, derivada=op)
            if falta:
                faltam[nomes[op]] = expr
        tabela = _gravar_na_base(store, con, base_id, tabela, faltam)
        with store.tx() as tx:  # uma só: a lista nunca aparece com a marca nova e as colunas de antes
            _escolher(store, tx, base_id, coluna, nomes)
            versoes.mudou(tx, base_id, tabela)


def _escolher(
    store: MetadataStore, tx: sqlite3.Connection, base_id: int, coluna: str, nomes: dict[str, str]
) -> None:
    """Anota a coluna de valor e põe na lista as derivadas dela (`nomes`)."""
    # As da escolha anterior saem da lista, mas continuam na tabela.
    tx.execute("DELETE FROM base_columns WHERE base_id=? AND derivada IS NOT NULL "
               "AND sqlite_name NOT IN (?, ?)", (base_id, *nomes.values()))
    tx.execute("UPDATE base_columns SET is_monetary=1 WHERE base_id=? AND sqlite_name=?",
               (base_id, coluna))
    tx.execute("UPDATE bases SET coluna_valor=?, updated_at=datetime('now') WHERE id=?",
               (coluna, base_id))
    # O aviso pede para escolher, e isso acabou de ser feito.
    tx.execute("DELETE FROM avisos WHERE escopo='base' AND escopo_id=? "
               "AND codigo='COLUNA_VALOR_AUSENTE'", (base_id,))
    usados = [str(x["excel_name"] or "") for x in _listadas(store, base_id).values()
              if x["sqlite_name"] not in nomes.values()]
    for op, nome in nomes.items():
        _listar(tx, base_id, nome, titulo(op, usados), op)


def titulo(op: str, usados: Iterable[str]) -> str:
    """O título da coluna do app, sem repetir um dos `usados` pela planilha."""
    t = _TITULOS[op]
    return f"{t} (AL-Tool)" if t.casefold() in {u.strip().casefold() for u in usados} else t


def atual(store: MetadataStore, base_id: int) -> str | None:
    row = store.query_one("SELECT coluna_valor FROM bases WHERE id=?", (base_id,))
    return row["coluna_valor"] if row else None


def garantir(
    store: MetadataStore, data: DuckDBStore, base_id: int, coluna: str | None
) -> None:
    """Ao conciliar: se ninguém escolheu a coluna de valor, é a da conciliação."""
    listadas = _listadas(store, base_id)
    if coluna and atual(store, base_id) is None and _fonte(coluna, listadas) in listadas:
        definir(store, data, base_id, coluna)


def previstas(store: MetadataStore, base_id: int, coluna: str | None) -> set[str]:
    """As colunas que `garantir` ainda vai criar, com os nomes que terão."""
    listadas = _listadas(store, base_id)
    if not coluna or atual(store, base_id) is not None:
        return set()
    fonte = _fonte(coluna, listadas)
    if fonte not in listadas:
        return set()
    prefixo = _PREFIXO_INVERTER.get(_tipo(store, base_id), "inverter_")
    return {f"abs_{fonte}", f"{prefixo}{fonte}"}


def recalcular(
    store: MetadataStore, con: duckdb.DuckDBPyConnection, base_id: int, tabela: str,
    alteradas: list[str],
) -> None:
    """Refaz `ABS` e `Inverter` se a coluna de valor, ou uma delas, está entre as `alteradas`.

    Chame dentro do mesmo `versoes.alterar` que gravou as alteradas em `tabela`.
    """
    coluna = atual(store, base_id)
    derivadas = {x["derivada"]: nome for nome, x in _listadas(store, base_id).items()
                 if x["derivada"]}
    if not coluna or not {coluna, *derivadas.values()} & set(alteradas):
        return
    expressoes = _expressoes(con, tabela, coluna, _tipo(store, base_id))
    _gravar(con, tabela, {nome: expressoes[op] for op, nome in derivadas.items()
                          if _difere(con, tabela, nome, expressoes[op])})


def sugerir(store: MetadataStore, data: DuckDBStore, base_id: int) -> list[str]:
    """Colunas que parecem dinheiro, para escolher a de valor; as de nome mais provável antes."""
    with data.use() as con:
        tabela = _tabela(store, base_id)
        listadas = _listadas(store, base_id)
        cols = [n for n in listadas if _fonte(n, listadas) == n]
        boas = parecem_dinheiro(con, tabela, cols)
    return sorted(boas, key=lambda c: not any(p in c for p in _NOMES_PROVAVEIS))


def parecem_dinheiro(
    con: duckdb.DuckDBPyConnection, tabela: str, colunas: Sequence[str]
) -> list[str]:
    """Das `colunas`, as que numa amostra têm 95% de números e algum com centavos.

    Alíquota, peso e quantidade também passam: serve para sugerir, não para decidir.
    """
    if not colunas:
        return []
    partes = []
    for c in colunas:
        ref = f't."{c}"'
        n = valor_sql(ref)
        partes.append(f"count(*) FILTER (NOT {vazio_sql(ref)}), count({n}), "
                      f"{tem_centavos_sql(n)}")
    r = con.execute(f'SELECT {", ".join(partes)} FROM (SELECT * FROM "{tabela}" '
                    f"WHERE {na_amostra_sql(con, tabela)}) t").fetchone() or ()
    return [c for i, c in enumerate(colunas) if parece_dinheiro(*r[3 * i:3 * i + 3])]


def na_amostra_sql(con: duckdb.DuckDBPyConnection, tabela: str) -> str:
    """Condição que deixa umas 10 mil linhas, espalhadas; a tabela com menos de 20 mil vai inteira."""
    total = con.execute(f'SELECT count(*) FROM "{tabela}"').fetchone()[0]  # type: ignore[index]
    return f"rowid % {max(1, total // _AMOSTRA)} = 0"


def tem_centavos_sql(n: str) -> str:
    """Agregado: algum dos números `n` não é inteiro."""
    return f"COALESCE(bool_or({n} <> trunc({n})), false)"


def parece_dinheiro(preenchidas: int, numeros: int, centavos: bool) -> bool:
    """O critério, com as contagens de uma coluna e o `tem_centavos_sql` dela."""
    return bool(preenchidas and numeros >= 0.95 * preenchidas and centavos)
