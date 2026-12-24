"""Leituras da tela não esperam quem está com a trava, e não veem gravação pela metade.

Sem pausas: ou a trava está com o próprio teste, ou a leitura roda no meio de um comando de
quem grava (`_espiar`). Leitura que trava vira lista vazia, e a suíte segue.
"""

from __future__ import annotations

import zipfile
from contextlib import contextmanager
from threading import Event, Thread
from typing import Any, Callable

import pytest

from altool.engine.data_store import DuckDBStore
from altool.services import conciliacoes
from altool.services.atribuicoes import AtribuicaoService
from altool.services.jobs import process_pending_once
from altool.services.keys import KeysService
from altool.services.maintenance import MaintenanceService
from altool.services.verificacao import ColunasAusentes
from cenario import Cenario

CAB = ["Nota", "Valor"]
CHAVE = [(["nota"], ["nota"])]
VALOR = ("valor", "valor")
PRAZO = 5


def _em_thread(f: Callable[[], Any]) -> list[Any]:
    """[resultado], [exceção] ou [] se travou."""
    out: list[Any] = []

    def rodar() -> None:
        try:
            out.append(f())
        except Exception as e:  # o teste confere o que voltou
            out.append(e)

    t = Thread(target=rodar, daemon=True)
    t.start()
    t.join(PRAZO)
    return out


class _Espiao:
    """A conexão de quem grava, avisando depois de cada comando."""

    def __init__(self, con: Any, depois: Callable[[str], None]) -> None:
        self._con, self._depois = con, depois

    def execute(self, sql: str, *args: Any) -> Any:
        r = self._con.execute(sql, *args)
        self._depois(sql)
        return r

    def __getattr__(self, nome: str) -> Any:
        return getattr(self._con, nome)


def _espiar(data: DuckDBStore, comando: str, leitura: Callable[[], Any]) -> list[list[Any]]:
    """Roda `leitura` em outra thread logo depois do 1º comando que começa com `comando`."""
    vistas: list[list[Any]] = []

    def depois(sql: str) -> None:
        if not vistas and sql.startswith(comando):
            vistas.append(_em_thread(leitura))

    data._con = _Espiao(data._con, depois)  # type: ignore[assignment]
    return vistas


@pytest.fixture
def c(tmp_path, monkeypatch) -> Cenario:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("EXPORT_DIR", str(tmp_path / "exports"))
    return Cenario(tmp_path)


def _bases(c: Cenario) -> tuple[int, int]:
    return (c.base("CONTABIL", [CAB, [1, 10], [2, 5]]),
            c.base("FISCAL", [CAB, [1, 10], [3, 7]]))


def _job(c: Cenario) -> int:
    a, b = _bases(c)
    return c.conciliar(a, b, chaves=CHAVE, valor=VALOR)


def _atribuicao(c: Cenario) -> tuple[AtribuicaoService, int, int]:
    """Atribuição de `conta`, coluna que o destino ainda não tem, pronta para rodar."""
    a = c.base("CONTABIL", [["Nota", "Conta"], [1, "111"]])
    b = c.base("FISCAL", [CAB, [1, 10]])
    keys = KeysService(c.store)
    ids = [keys.create_key(nome="k", base_tipo=t, base_subtipo="x", columns=["nota"])["id"]
           for t in ("CONTABIL", "FISCAL")]
    par = keys.create_pair(nome="p", contabil_key_id=ids[0], fiscal_key_id=ids[1])
    atrib = AtribuicaoService(c.store, c.data, keys)
    run = atrib.create_run({"baseOrigemId": a, "baseDestinoId": b, "selectedColumns": ["conta"],
                            "keysPairs": [{"keysPairId": par["id"]}]})
    atrib.start_run(run["id"])
    return atrib, run["id"], b


def _rodar_atribuicao(c: Cenario, atrib: AtribuicaoService, run_id: int) -> None:
    assert process_pending_once(c.store, "atribuicao_runs", atrib.process)
    assert atrib.get_run(run_id)["status"] == "DONE"  # type: ignore[index]


# ------------------------------------------------------------------ sem esperar


def test_ler_nao_espera_quem_esta_com_a_trava() -> None:
    data = DuckDBStore(None)
    with data.use() as con:
        con.execute("CREATE TABLE t AS SELECT 7 AS x")

        def ler() -> int:
            with data.ler() as cur:
                return cur.execute("SELECT x FROM t").fetchone()[0]  # type: ignore[index]

        assert _em_thread(ler) == [7]


def test_ler_so_le() -> None:
    data = DuckDBStore(None)
    with data.ler() as cur, pytest.raises(Exception, match="read-only"):
        cur.execute("CREATE TABLE t (x INTEGER)")


def test_ler_tem_uma_foto_so_do_banco() -> None:
    """Excluída no meio da leitura, a tabela continua lá até a leitura terminar."""
    data = DuckDBStore(None)
    with data.use() as con:
        con.execute("CREATE TABLE t AS SELECT 7 AS x")
    with data.ler() as cur:
        assert cur.execute("SELECT count(*) FROM t").fetchone() == (1,)
        with data.use() as con:
            con.execute("DROP TABLE t")
        assert cur.execute("SELECT x FROM t").fetchall() == [(7,)]


def test_telas_abrem_durante_uma_rodada(c: Cenario) -> None:
    atrib, run_id, b = _atribuicao(c)
    _rodar_atribuicao(c, atrib, run_id)
    job = _job(c)
    with c.data.use():
        [res] = _em_thread(lambda: c.concil.resultado(job))
        [det] = _em_thread(lambda: c.concil.get_with_metrics(job))
        [previa] = _em_thread(lambda: c.bases.preview(b))
        [base] = _em_thread(lambda: c.bases.get_base(b))
        [atribuido] = _em_thread(lambda: atrib.results(run_id))
    assert res["total"] == 4
    assert det["metrics"]["totalRows"] == 4
    assert len(previa["rows"]) == 1
    assert base["rowCount"] == 1
    assert atribuido["total"] == 1


def test_criar_conciliacao_nao_espera_a_rodada_que_esta_em_curso(c: Cenario) -> None:
    """Faltando coluna, a conferência olha a tabela: era aí que o pedido ficava preso."""
    a, b = _bases(c)
    outra = c.base("FISCAL", [["NF", "Valor"], [1, 10]])
    cfg = c.configs.create_conciliacao(
        nome="cfg", base_contabil_id=a, base_fiscal_id=b,
        chaves_contabil={"CHAVE_1": ["nota"]}, chaves_fiscal={"CHAVE_1": ["nota"]},
        coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="valor")
    with c.data.use():
        [erro] = _em_thread(lambda: c.concil.create_job(
            {"configConciliacaoId": cfg["id"], "basesFiscais": [outra]}))
    assert isinstance(erro, ColunasAusentes)


def test_resultado_abre_durante_uma_exportacao(c: Cenario, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    job = _job(c)
    rodando, seguir = Event(), Event()
    exportar = conciliacoes.export_zip

    def parado(*args: Any, **kwargs: Any) -> None:
        avisar = kwargs["progress"]

        def progresso(codigo: str, pct: float) -> None:
            avisar(codigo, pct)
            if not rodando.is_set():
                rodando.set()
                seguir.wait(PRAZO * 2)

        exportar(*args, **{**kwargs, "progress": progresso})

    monkeypatch.setattr(conciliacoes, "export_zip", parado)
    c.concil.exportar(job)
    t = Thread(target=process_pending_once,
               args=(c.store, "export_jobs", c.concil.process_export), daemon=True)
    t.start()
    try:
        assert rodando.wait(PRAZO)
        visto = _em_thread(lambda: c.concil.resultado(job))
    finally:
        seguir.set()
        t.join(PRAZO)
    assert not t.is_alive()
    assert visto and visto[0]["total"] == 4
    info = c.concil.download_info(job)
    assert info is not None
    with zipfile.ZipFile(info["path"]) as zf:
        assert zf.testzip() is None
        assert len(zf.namelist()) == 3


def test_excluir_com_leitura_aberta(c: Cenario) -> None:
    linhas = [[i, 10] for i in range(3000)]  # mais que um lote do DuckDB
    a, b = c.base("CONTABIL", [CAB, *linhas]), c.base("FISCAL", [CAB, *linhas])
    job = c.conciliar(a, b, chaves=CHAVE, valor=VALOR)
    with c.data.ler() as cur:
        cur.execute(f'SELECT * FROM "conciliacao_result_{job}"')
        primeiras = cur.fetchmany(1)
        c.concil.delete(job)
        c.bases.delete_base(a)
        assert len(primeiras) + len(cur.fetchall()) == 6000
        # Consulta nova, depois de excluir: a foto da leitura ainda tem as tabelas.
        for tabela, n in ((f"conciliacao_result_{job}", 6000), (f"base_{a}_v1", 3000)):
            assert cur.execute(f'SELECT count(*) FROM "{tabela}"').fetchone() == (n,)


# ------------------------------------------------------------------ nada pela metade


def test_conciliacao_rodando_nao_mostra_resultado(c: Cenario) -> None:
    a, b = _bases(c)
    pronto = c.conciliar(a, b, chaves=CHAVE, valor=VALOR)
    job = int(c.concil.create_job({"configConciliacaoId": 1, "nome": "outro"})["id"])
    sem_resultado = c.concil.resultado(job)
    metricas = c.concil.get_with_metrics(job)["metrics"]  # type: ignore[index]

    visto = _espiar(c.data, f'CREATE TABLE "conciliacao_result_{job}"', lambda: (
        c.concil.resultado(job), c.concil.get_with_metrics(job)["metrics"],  # type: ignore[index]
        c.concil.resultado(pronto)["total"]))  # type: ignore[index]
    assert process_pending_once(c.store, "jobs_conciliacao", c.concil.process)

    assert visto == [[(sem_resultado, metricas, 4)]]
    assert c.concil.resultado(job)["total"] == 4  # type: ignore[index]


def test_atribuicao_rodando_nao_mostra_resultado(c: Cenario) -> None:
    atrib, run_id, _b = _atribuicao(c)
    sem_resultado = atrib.results(run_id)
    visto = _espiar(c.data, f'CREATE TABLE "atribuicao_result_{run_id}"',
                    lambda: atrib.results(run_id))
    _rodar_atribuicao(c, atrib, run_id)

    assert visto == [[sem_resultado]]
    assert atrib.results(run_id)["total"] == 1  # type: ignore[index]


def test_previa_nao_mostra_coluna_atribuida_ainda_vazia(c: Cenario) -> None:
    atrib, run_id, b = _atribuicao(c)
    antes = c.bases.preview(b)
    visto = _espiar(c.data, "ALTER TABLE", lambda: c.bases.preview(b))
    _rodar_atribuicao(c, atrib, run_id)

    assert visto == [[antes]]
    assert c.bases.preview(b)["rows"][0]["conta"] == "111"  # type: ignore[index]


def test_previa_le_os_numeros_como_a_conciliacao(c: Cenario) -> None:
    """Quem mostra uma coluna como dinheiro é a tela, na hora: o número vai junto, marcada ou não."""
    a = c.base("CONTABIL", [
        ["Texto", "Valor", "Milhar", "Peso", "Infinito", "Vazia"],
        ["NF 1", "-1.234,50", "1.234", "1.234", "1E999", None],
        ["x", "abc", "5,50", "2.5", "x", None],
        [None, None, "(10,00)", None, None, None],
    ])
    previa = c.bases.preview(a)
    assert previa is not None
    assert previa["rows"][0]["valor"] == "-1.234,50"
    assert previa["numeros"] == {
        "valor": [-1234.5, None, None],
        "milhar": [1234.0, 5.5, -10.0],  # a coluna usa ponto de milhar
        "peso": [1.234, 2.5, None],
    }


def test_previa_nao_mostra_coluna_derivada_ainda_vazia(c: Cenario) -> None:
    a = c.base("CONTABIL", [CAB, [1, -10]])
    antes = c.bases.preview(a)
    visto = _espiar(c.data, "ALTER TABLE", lambda: c.bases.preview(a))
    c.bases.definir_coluna_valor(a, "valor")

    assert visto == [[antes]]
    assert c.bases.preview(a)["rows"][0]["abs_valor"] == "10.0"  # type: ignore[index]


def test_base_sendo_reimportada_mostra_a_versao_anterior(c: Cenario) -> None:
    a = c.base("CONTABIL", [CAB, [1, 10], [2, 5]])
    antes = c.bases.preview(a)
    path = c.arquivo([CAB, [9, 9]])
    with c.store.tx() as con:
        con.execute("UPDATE bases SET arquivo_caminho=? WHERE id=?", (str(path), a))
    visto = _espiar(c.data, "CREATE TABLE",
                    lambda: (c.bases.preview(a), c.bases.get_base(a)["rowCount"]))  # type: ignore[index]
    c.ingerir(a)

    assert visto == [[(antes, 2)]]
    assert c.bases.get_base(a)["rowCount"] == 1  # type: ignore[index]


# ------------------------------------------------------------------ tabela que some


def _antes_de_ler(c: Cenario, monkeypatch, acao: Callable[[], Any]) -> None:  # type: ignore[no-untyped-def]
    """`acao` acontece uma vez, depois de o app saber qual é a tabela e antes de lê-la."""
    ler, feito = c.data.ler, []

    @contextmanager
    def atrasada():  # type: ignore[no-untyped-def]
        if not feito:
            feito.append(True)
            acao()
        with ler() as cur:
            yield cur

    monkeypatch.setattr(c.data, "ler", atrasada)


def test_previa_de_base_excluida_no_meio(c: Cenario, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    a = c.base("CONTABIL", [CAB, [1, 10]])
    _antes_de_ler(c, monkeypatch, lambda: c.bases.delete_base(a))
    assert c.bases.preview(a) is None


def test_previa_de_base_reimportada_no_meio(c: Cenario, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    a = c.base("CONTABIL", [CAB, [1, 10]])
    path = c.arquivo([CAB, [9, 9]])
    with c.store.tx() as con:
        con.execute("UPDATE bases SET arquivo_caminho=? WHERE id=?", (str(path), a))
    _antes_de_ler(c, monkeypatch, lambda: c.ingerir(a))
    assert [r["nota"] for r in c.bases.preview(a)["rows"]] == ["9"]  # type: ignore[index]


def test_previa_durante_a_limpeza_completa(c: Cenario, caplog) -> None:  # type: ignore[no-untyped-def]
    """A limpeza apaga as tabelas antes dos cadastros."""
    a = c.base("CONTABIL", [CAB, [1, 10]])
    with c.data.use() as con:
        con.execute(f'DROP TABLE "base_{a}_v1"')
    assert c.bases.preview(a) is None
    assert f"base_{a}_v1" in caplog.text


def test_limpeza_de_resultados_nao_deixa_resultado_pela_metade(c: Cenario) -> None:
    cont = c.base("CONTABIL", [CAB, [1, 10]])
    meses = [c.base("FISCAL", [CAB, [1, 5]], periodo=f"2025-0{i}") for i in (1, 2)]
    job = c.conciliar(cont, meses[0], chaves=CHAVE, valor=VALOR, basesFiscais=meses)
    antes = c.concil.resultado(job)
    visto = _espiar(c.data, "DROP TABLE", lambda: c.concil.resultado(job))
    MaintenanceService(c.store, c.data).cleanup_results()

    assert visto == [[antes]]
    assert c.concil.resultado(job)["total"] == 0  # type: ignore[index]
