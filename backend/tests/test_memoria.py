"""Falta de memória: limite do DuckDB, gravação em partes e a mensagem para o usuário."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import duckdb
import pytest
from cenario import Cenario
from fastapi.testclient import TestClient

from altool.api.app import create_app
from altool.engine import db, texto
from altool.engine.ingest import IngestSpec, ingest
from altool.engine.uniao import Parte, unir_bases
from altool.services import versoes
from altool.services.jobs import SEM_MEMORIA, process_pending_once


@pytest.fixture
def c(tmp_path, monkeypatch) -> Cenario:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("EXPORT_DIR", str(tmp_path / "exports"))
    return Cenario(tmp_path)


def _tabela(linhas: int) -> duckdb.DuckDBPyConnection:
    con = duckdb.connect()
    con.execute(f"CREATE TABLE t AS SELECT i FROM range({linhas}) r(i)")
    return con


# ------------------------------------------------------------------ configuração
def test_limite_de_memoria_e_nucleos(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """1 GB cabe num notebook de 8 GB; o que passa disso vai para o disco, ao lado do banco."""
    monkeypatch.setattr(db.os, "cpu_count", lambda: 8)
    con = db.connect(tmp_path / "d.duckdb")
    memoria, threads, pasta = con.execute(
        "SELECT current_setting('memory_limit'), current_setting('threads'), "
        "current_setting('temp_directory')").fetchone() or ()
    assert (memoria, threads) == ("953.6 MiB", 7)  # 1 GB decimal
    # A importação depende disto para manter a ordem da planilha.
    assert con.execute("SELECT current_setting('preserve_insertion_order')").fetchone() == (True,)
    assert Path(pasta) == tmp_path / "d.duckdb.tmp"


# ------------------------------------------------------------------ partes
def test_partes_cobrem_a_tabela_sem_repetir(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setattr(db, "CELULAS_POR_PARTE", 30)
    assert list(db.partes(_tabela(25), "t", colunas=3)) == [(0, 10), (10, 20), (20, 30)]


def test_tabela_comum_vai_de_uma_vez() -> None:
    assert len(list(db.partes(_tabela(200_000), "t", colunas=30))) == 1


def test_tabela_vazia_e_linha_mais_larga_que_a_parte(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    assert list(db.partes(_tabela(0), "t", colunas=3)) == []
    monkeypatch.setattr(db, "CELULAS_POR_PARTE", 2)
    assert list(db.partes(_tabela(2), "t", colunas=5)) == [(0, 1), (1, 2)]


def _planilha() -> list[list[Any]]:
    linhas: list[list[Any]] = [["Nota", "Valor", "Data"]]
    for i in range(1, 60):
        linhas.append([None] * 3 if i % 7 == 0 else [i // 2, "abc" if i == 5 else i * 1.5, f"d{i}"])
    return linhas


def _tudo(c: Cenario) -> tuple[Any, ...]:
    a = c.base("CONTABIL", _planilha())
    b = c.base("FISCAL", _planilha()[:40])
    job = c.conciliar(a, b, chaves=[(["nota"], ["nota"]), (["data"], ["data"])],
                      valor=("valor", "valor"))
    with c.data.use() as con:
        tabelas = [con.execute(f'SELECT rowid, * FROM "{t}" ORDER BY rowid').fetchall() for t in (
            c.bases.get_base(a)["tabela_sqlite"], c.bases.get_base(b)["tabela_sqlite"],
            f"conciliacao_result_{job}")]
        colunas = con.execute(f'DESCRIBE "conciliacao_result_{job}"').fetchall()
    return tabelas, colunas, c.avisos(a, "base"), c.avisos(job)


def test_em_partes_o_resultado_e_o_mesmo(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """Conciliar em partes pequenas: mesmas linhas, na mesma ordem, e mesmos avisos."""
    inteiro = _tudo(Cenario(tmp_path))
    monkeypatch.setattr(db, "CELULAS_POR_PARTE", 40)
    assert _tudo(Cenario(tmp_path)) == inteiro


def test_importar_mantem_a_ordem_com_varios_nucleos(tmp_path) -> None:  # type: ignore[no-untyped-def]
    """Sem ORDER BY: a ordem vem da leitura, também com linhas vazias em vários blocos."""
    path = tmp_path / "a.csv"
    path.write_text("Nota;Valor\n" + "".join(
        " ; \n" if i % 1000 == 0 else f"{i};x\n" for i in range(1, 400_001)), encoding="utf-8")
    con = db.connect(tmp_path / "d.duckdb")
    con.execute("SET threads=8")
    lido = ingest(con, str(path), "t", IngestSpec(header_row=1))
    assert (lido.linhas, lido.vazias) == (399_600, 399)
    assert con.execute(
        "SELECT count(*) FROM (SELECT CAST(nota AS INT) AS n, lag(n) OVER (ORDER BY rowid) AS antes "
        "FROM t) WHERE antes >= n").fetchone() == (0,)


def test_copiar_e_unir_mantem_a_ordem_com_varios_nucleos(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    a = c.base("CONTABIL", [["Nota", "Valor"], [1, 2]])
    tabela = c.bases.get_base(a)["tabela_sqlite"]
    with c.data.use() as con:
        con.execute("SET threads=8")
        con.execute(f'INSERT INTO "{tabela}" SELECT i, i FROM range(2, 400000) r(i)')
        con.execute(f"DELETE FROM \"{tabela}\" WHERE CAST(nota AS INT) % 1000 = 0")
        ordem = con.execute(f'SELECT nota FROM "{tabela}" ORDER BY rowid').fetchall()
        with c.store.tx() as tx:  # uma conciliação usa a tabela: alterar exige a cópia
            tx.execute("INSERT INTO jobs_conciliacao (nome, status, fotografia) VALUES "
                       "('j', 'DONE', ?)", (json.dumps({"base_a": {"tabela": tabela}, "base_b": None}),))
        with versoes.alterar(c.store, con, a) as copia:
            pass
        assert copia != tabela
        unir_bases(con, [Parte(1, "a", "01", tabela), Parte(2, "b", "02", copia)], "u")
        assert con.execute(f'SELECT nota FROM "{copia}" ORDER BY rowid').fetchall() == ordem
        assert con.execute("SELECT nota FROM u ORDER BY rowid").fetchall() == ordem * 2


def test_falha_no_meio_nao_deixa_o_resultado_pela_metade(
    c: Cenario, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    a, b = c.base("CONTABIL", _planilha()), c.base("FISCAL", _planilha())
    monkeypatch.setattr("altool.engine.conciliacao.partes",
                        lambda *_, **__: [(0, 10), ("falha", 20)])
    with pytest.raises(AssertionError, match="falha"):
        c.conciliar(a, b, chaves=[(["nota"], ["nota"])], valor=("valor", "valor"))
    with c.data.use() as con:
        assert con.execute("SELECT count(*) FROM information_schema.tables "
                           "WHERE table_name LIKE 'conciliacao_result%'").fetchone() == (0,)


# ------------------------------------------------------------------ mensagem
def _sem_memoria(*_: Any, **__: Any) -> None:
    raise duckdb.OutOfMemoryException("Out of Memory Error: failed to pin block")


@pytest.mark.parametrize(("erro", "esperado"), [
    (duckdb.OutOfMemoryException("Out of Memory Error: failed to pin block"), SEM_MEMORIA),
    (duckdb.IOException('IO Error: Could not write file "d.tmp": No space left'), SEM_MEMORIA),
    (duckdb.IOException("IO Error: No files found"), "IO Error: No files found"),
])
def test_job_sem_memoria_diz_o_que_fazer(c: Cenario, erro: Exception, esperado: str) -> None:
    def falhar(_: Any) -> None:
        raise erro


    [b] = c.bases.create_bases([{"tipo": "FISCAL", "nome": "b", "subtype": "x",
                                 "arquivo_caminho": "x.xlsx"}])
    c.bases.enqueue_ingest(b["id"])
    process_pending_once(c.store, "ingest_jobs", falhar)
    job = c.store.query_one("SELECT status, erro FROM ingest_jobs")
    assert job is not None and (job["status"], job["erro"]) == ("FAILED", esperado)
    assert "Feche outros programas" in SEM_MEMORIA and "espaço" in SEM_MEMORIA


def test_pedido_da_tela_sem_memoria_diz_o_que_fazer() -> None:
    app = create_app()
    app.add_api_route("/api/teste-sem-memoria", lambda: _sem_memoria())
    resp = TestClient(app, raise_server_exceptions=False).get("/api/teste-sem-memoria")
    assert (resp.status_code, resp.json()) == (507, {"error": SEM_MEMORIA})


def test_csv_sem_memoria_nao_vira_arquivo_ilegivel(tmp_path) -> None:  # type: ignore[no-untyped-def]
    path = tmp_path / "a.csv"
    path.write_text("Nota;Valor\n1;2\n", encoding="utf-8")

    class SemMemoria:
        execute = staticmethod(_sem_memoria)

    with pytest.raises(duckdb.OutOfMemoryException):
        texto.ler_texto(SemMemoria(), str(path), "t", header_row=1, start_col=1)  # type: ignore[arg-type]
