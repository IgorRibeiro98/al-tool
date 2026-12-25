"""Quem muda a coluna de valor muda junto a `ABS` e a `Inverter`: ninguém vê, nem encontra ao abrir
o app de novo, uma com os números novos e a outra com os de antes."""

from __future__ import annotations

import shutil
import sys
import threading
from collections.abc import Callable
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest
from cenario import Cenario

from altool.engine.data_store import DuckDBStore
from altool.metadata.store import MetadataStore
from altool.services import colunas_valor
from altool.services.atribuicoes import AtribuicaoService
from altool.services.bases import BasesService
from altool.services.jobs import process_pending_once, recuperar_interrompidos
from altool.services.keys import KeysService

CAB = ["Nota", "Valor"]
CHAVE = [(["nota"], ["nota"])]
NA_PROPRIA_TABELA_E_NA_COPIA = pytest.mark.parametrize(
    "em_uso", [False, True], ids=["na própria tabela", "numa cópia, porque há conciliação"])


def _bases(c: Cenario, *, em_uso: bool, n: int = 3) -> tuple[int, int]:
    """Contábil e fiscal com as mesmas notas e outros valores. A fiscal tem coluna de valor."""
    a, b = (c.base(tipo, [CAB, *([i, f"-{i}.{centavos}"] for i in range(1, n + 1))], ext="csv")
            for tipo, centavos in (("CONTABIL", "75"), ("FISCAL", "25")))
    c.bases.definir_coluna_valor(b, "valor")
    if em_uso:
        c.conciliar(a, b, chaves=CHAVE, valor=("valor", "valor"))
    return a, b


def _atribuicao(c: Cenario, a: int, b: int, colunas: list[str]) -> Callable[[], dict[str, Any]]:
    """Deixa a atribuição na fila. Chamar roda, e devolve como ela ficou."""
    keys = KeysService(c.store)
    ids = [keys.create_key(nome="k", base_tipo=t, base_subtipo="x", columns=["nota"])["id"]
           for t in ("CONTABIL", "FISCAL")]
    par = keys.create_pair(nome="p", contabil_key_id=ids[0], fiscal_key_id=ids[1])
    atrib = AtribuicaoService(c.store, c.data, keys)
    run = atrib.create_run({"baseOrigemId": a, "baseDestinoId": b, "selectedColumns": colunas,
                            "keysPairs": [{"keysPairId": par["id"]}]})

    def rodar() -> dict[str, Any]:
        atrib.start_run(run["id"])
        assert process_pending_once(c.store, "atribuicao_runs", atrib.process)
        return atrib.get_run(run["id"])  # type: ignore[return-value]

    return rodar


def _valores(bases: BasesService, base_id: int) -> list[float]:
    """Os da coluna de valor de uma base fiscal, depois de conferir que ABS e Inverter são deles."""
    previa = bases.preview(base_id)
    assert previa is not None, "a base aponta para uma tabela que não existe"
    assert len(previa["rows"]) == min(previa["linhas"], 50)
    nome = {x["derivada"]: x["sqlite_name"] for x in previa["colunas"]}
    valores = [float(r[previa["coluna_valor"]]) for r in previa["rows"]]
    assert [float(r[nome["ABS"]]) for r in previa["rows"]] == [abs(v) for v in valores]
    assert [float(r[nome["INVERTER"]]) for r in previa["rows"]] == [-v for v in valores]
    return valores


def _tabelas(c: Cenario) -> set[str]:
    with c.data.use() as con:
        return {n for (n,) in con.execute("SELECT table_name FROM information_schema.tables "
                                          "WHERE table_name LIKE 'base_%'").fetchall()}


# ------------------------------------------------------------- olhar em qualquer momento


class _Espia:
    """A conexão, chamando `passo` depois de cada comando."""

    def __init__(self, con: Any, passo: Callable[[], None]) -> None:
        self._con, self._passo = con, passo

    def __getattr__(self, nome: str) -> Any:
        feito = getattr(self._con, nome)
        if nome not in ("execute", "begin", "commit", "rollback"):
            return feito

        def comando(*args: Any) -> Any:
            r = feito(*args)
            self._passo()
            return r

        return comando


def _a_cada_passo(c: Cenario, monkeypatch: Any, passo: Callable[[], None]) -> None:
    """`passo` roda depois de cada comando ao DuckDB e de cada transação dos metadados."""
    use, tx = c.data.use, c.store.tx
    olhando = threading.Event()

    def olhar() -> None:
        if olhando.is_set():  # quem olha também passa por aqui
            return
        olhando.set()
        try:
            passo()
        finally:
            olhando.clear()

    @contextmanager
    def usar():  # type: ignore[no-untyped-def]
        with use() as con:
            yield _Espia(con, olhar)

    @contextmanager
    def gravar():  # type: ignore[no-untyped-def]
        with tx() as con:
            yield con
        olhar()

    monkeypatch.setattr(c.data, "use", usar)
    monkeypatch.setattr(c.store, "tx", gravar)


def _em_outra_thread(fazer: Callable[[], Any]) -> Any:
    saida: list[Any] = []

    def tentar() -> None:
        try:
            saida.append(fazer())
        except BaseException as erro:  # sem isto, a falha ficaria só na thread
            saida.append(erro)

    t = threading.Thread(target=tentar)
    t.start()
    t.join()
    if isinstance(saida[0], BaseException):
        raise saida[0]
    return saida[0]


@NA_PROPRIA_TABELA_E_NA_COPIA
def test_quem_le_durante_a_atribuicao(tmp_path, em_uso: bool) -> None:  # type: ignore[no-untyped-def]
    """Sem combinar nada com ela: outra thread lê sem parar, do começo ao fim."""
    c = Cenario(tmp_path)
    a, b = _bases(c, em_uso=em_uso, n=60_000)
    rodar = _atribuicao(c, a, b, ["valor"])
    antes, fim, vistos = _valores(c.bases, b), threading.Event(), []

    def ler() -> None:
        while not fim.is_set():
            vistos.append(_valores(c.bases, b))

    leitor = threading.Thread(target=lambda: vistos.append(_tentar(ler)))
    leitor.start()
    try:
        assert rodar()["status"] == "DONE"
    finally:
        fim.set()
        leitor.join()
    assert vistos.pop() is None
    depois = _valores(c.bases, b)
    assert depois[0] == -1.75 != antes[0]
    assert len(vistos) > 5 and all(v in (antes, depois) for v in vistos)


def _tentar(fazer: Callable[[], None]) -> BaseException | None:
    try:
        fazer()
    except BaseException as erro:
        return erro
    return None


@NA_PROPRIA_TABELA_E_NA_COPIA
def test_quem_le_a_cada_passo_da_atribuicao(tmp_path, monkeypatch, em_uso: bool) -> None:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    a, b = _bases(c, em_uso=em_uso)
    rodar = _atribuicao(c, a, b, ["valor"])
    vistos: list[list[float]] = []
    _a_cada_passo(c, monkeypatch,
                  lambda: vistos.append(_em_outra_thread(lambda: _valores(c.bases, b))))
    assert rodar()["status"] == "DONE"
    assert (vistos[0], vistos[-1]) == ([-1.25, -2.25, -3.25], [-1.75, -2.75, -3.75])
    assert vistos == sorted(vistos, reverse=True), "voltou ao de antes"


@pytest.mark.skipif(sys.platform == "win32",
                    reason="o Windows não deixa copiar o banco que o DuckDB mantém aberto")
@NA_PROPRIA_TABELA_E_NA_COPIA
def test_o_app_fechado_em_qualquer_passo_da_atribuicao(  # type: ignore[no-untyped-def]
        tmp_path, monkeypatch, em_uso: bool) -> None:
    """Copiar os arquivos dos bancos num momento é o mesmo que matar o app nele."""
    c = Cenario(tmp_path, em_arquivo=True)
    a, b = _bases(c, em_uso=em_uso)
    rodar = _atribuicao(c, a, b, ["valor"])
    mortes: list[Path] = []
    ultimo: list[dict[str, bytes]] = [{}]

    def matar() -> None:
        arquivos = {f.name: f.read_bytes() for f in c.bancos.iterdir()}
        if arquivos != ultimo[0]:
            mortes.append(tmp_path / f"morte_{len(mortes)}")
            shutil.copytree(c.bancos, mortes[-1])
        ultimo[0] = arquivos

    _a_cada_passo(c, monkeypatch, matar)
    assert rodar()["status"] == "DONE"

    achados = []
    for pasta in mortes:
        store = MetadataStore(pasta / "meta.sqlite3")
        store.bootstrap()
        recuperar_interrompidos(store)
        data = DuckDBStore(str(pasta / "dados.duckdb"))
        achados.append(_valores(BasesService(store, data), b))
        data.close()
        store.close()
    assert len(achados) > 3
    assert (achados[0], achados[-1]) == ([-1.25, -2.25, -3.25], [-1.75, -2.75, -3.75])
    assert all(v in (achados[0], achados[-1]) for v in achados)


# ------------------------------------------------------------------- falha no meio


@NA_PROPRIA_TABELA_E_NA_COPIA
def test_falha_entre_o_valor_e_a_abs_deixa_a_base_como_estava(  # type: ignore[no-untyped-def]
        tmp_path, monkeypatch, em_uso: bool) -> None:
    c = Cenario(tmp_path)
    a, b = _bases(c, em_uso=em_uso)
    rodar = _atribuicao(c, a, b, ["valor"])
    antes, tabelas = c.bases.preview(b), _tabelas(c)

    def falhar(*_: Any, **__: Any) -> None:
        raise RuntimeError("sem espaço em disco")

    with monkeypatch.context() as m:
        m.setattr(colunas_valor, "recalcular", falhar)
        run = rodar()
    assert (run["status"], run["erro"]) == ("FAILED", "sem espaço em disco")
    assert c.bases.preview(b) == antes
    assert _valores(c.bases, b) == [-1.25, -2.25, -3.25]
    assert _tabelas(c) == tabelas

    assert rodar()["status"] == "DONE"
    assert _valores(c.bases, b) == [-1.75, -2.75, -3.75]


def test_a_copia_que_sobrou_de_um_app_fechado_sai_na_seguinte(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    a, b = _bases(c, em_uso=True)
    with c.data.use() as con:
        con.execute(f'CREATE TABLE "base_{b}_v7" AS SELECT 1 AS x')
    assert _atribuicao(c, a, b, ["valor"])()["status"] == "DONE"
    assert _tabelas(c) == {f"base_{a}_v1", f"base_{b}_v1", f"base_{b}_v2"}


def test_criar_colunas_nao_copia_a_tabela_em_uso(tmp_path) -> None:  # type: ignore[no-untyped-def]
    """Colunas a mais não mudam a conciliação que a usa, e a cópia custa memória e disco."""
    c = Cenario(tmp_path)
    _a, b = _bases(c, em_uso=True)
    tabelas = _tabelas(c)
    c.bases.definir_coluna_valor(b, "nota")
    c.bases.create_derived(b, "valor", "INVERTER")
    assert _tabelas(c) == tabelas


# --------------------------------------------------------------- quem é a ABS da base


def test_atribuir_por_cima_da_abs_nao_a_separa_do_valor(tmp_path) -> None:  # type: ignore[no-untyped-def]
    """A tela oferece a ABS da origem, que tem o mesmo nome da do destino."""
    c = Cenario(tmp_path)
    a, b = _bases(c, em_uso=False)
    c.bases.definir_coluna_valor(a, "valor")
    assert _atribuicao(c, a, b, ["abs_valor"])()["status"] == "DONE"
    assert _valores(c.bases, b) == [-1.25, -2.25, -3.25]


def test_a_abs_continua_sendo_a_mesma_coluna(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """A planilha tem uma `abs_valor` que passa a ser igual à ABS: mesmo assim ela é da pessoa."""
    c = Cenario(tmp_path)
    a = c.base("CONTABIL", [CAB, [1, "-99"]])
    b = c.base("FISCAL", [[*CAB, "abs_valor"], [1, "-10", "99.0"]])
    c.bases.definir_coluna_valor(b, "valor")
    antes = [(x["excel_name"], x["sqlite_name"]) for x in c.bases.get_columns(b)]
    assert ("ABS", "abs_valor_2") in antes
    rodar = _atribuicao(c, a, b, ["valor"])
    _a_cada_passo(c, monkeypatch, lambda: _em_outra_thread(lambda: _valores(c.bases, b)))
    assert rodar()["status"] == "DONE"
    assert _valores(c.bases, b) == [-99.0]
    assert [(x["excel_name"], x["sqlite_name"]) for x in c.bases.get_columns(b)] == antes


@NA_PROPRIA_TABELA_E_NA_COPIA
def test_definir_de_novo_conserta_as_duas_de_uma_vez(tmp_path, monkeypatch, em_uso: bool) -> None:  # type: ignore[no-untyped-def]
    """Uma versão antiga do app podia deixar a ABS para trás. A pessoa escolhe a coluna de novo."""
    c = Cenario(tmp_path)
    _a, b = _bases(c, em_uso=em_uso)
    tabela = c.bases.get_base(b)["tabela_sqlite"]  # type: ignore[index]
    with c.data.use() as con:
        con.execute(f"""UPDATE "{tabela}" SET valor = '-7'""")
    pares: list[tuple[str, str]] = []

    def olhar() -> None:
        [linha, *_] = c.bases.preview(b)["rows"]  # type: ignore[index]
        pares.append((linha["abs_valor"], linha["inverter_valor"]))

    _a_cada_passo(c, monkeypatch, lambda: _em_outra_thread(olhar))
    c.bases.definir_coluna_valor(b, "valor")
    assert set(pares) == {("1.25", "1.25"), ("7.0", "7.0")}
    assert _em_outra_thread(lambda: _valores(c.bases, b)) == [-7.0] * 3
