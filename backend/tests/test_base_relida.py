"""O que outra janela pede enquanto a base é lida de novo, conciliada ou excluída.

A base relida tem os dados do arquivo novo, e só eles; e quem mexe nas tabelas não apaga nem troca as
que outra pessoa acabou de criar ou de escolher.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from cenario import Cenario
from passos import Montagem, em_cada_passo

from altool.engine.ingest import ingest
from altool.services import versoes
from altool.services.atribuicoes import AtribuicaoService
from altool.services.jobs import process_pending_once
from altool.services.keys import KeysService
from altool.services.maintenance import MaintenanceService

CAB = ["Nota", "Valor", "ICMS"]
ANTIGO = [CAB, [1, "-1.25", "-10.5"], [2, "-2.25", "-20.5"], [3, "-3.25", "-30.5"]]
NOVO = [CAB, [7, "-70.75", "-7.5"], [8, "-80.75", "-8.5"]]
CHAVE = [(["nota"], ["nota"])]
VALOR = ("valor", "valor")
PAUSA = pytest.mark.parametrize("pausa", [False, True], ids=["de uma vez", "com pausa"])
LIVRE_E_EM_USO = pytest.mark.parametrize("em_uso", [False, True], ids=["livre", "em uso"])


# ------------------------------------------------------------------------ montar


def _bases(c: Cenario, *, em_uso: bool) -> tuple[int, int, int | None]:
    """(contábil, fiscal, a conciliação que usa as duas ou None)."""
    a, b = (c.base(tipo, ANTIGO, ext="csv") for tipo in ("CONTABIL", "FISCAL"))
    return a, b, c.conciliar(a, b, chaves=CHAVE, valor=VALOR) if em_uso else None


def _mudar_na_tabela(c: Cenario, base_id: int, coluna: str) -> None:
    """Deixa para trás o que foi copiado de `coluna`, como a versão antiga do app deixava."""
    tabela = c.bases.get_base(base_id)["tabela_sqlite"]  # type: ignore[index]
    with c.data.use() as con:
        con.execute(f"""UPDATE "{tabela}" SET "{coluna}" = '-99.5'""")


def _trocar_arquivo(c: Cenario, base_id: int, linhas: list[list]) -> Callable[[], Any]:
    """Põe a base na fila para ler outro arquivo. Chamar lê, como o app faz em segundo plano."""
    with c.store.tx() as con:
        con.execute("UPDATE bases SET arquivo_caminho=? WHERE id=?",
                    (str(c.arquivo(linhas, ext="csv")), base_id))
    c.bases.enqueue_ingest(base_id, reler=True)
    return _fila(c, "ingest_jobs", lambda r: c.bases.process_ingest(int(r["base_id"])))


def _fila(c: Cenario, fila: str, processo: Callable[[Any], None]) -> Callable[[], Any]:
    return lambda: process_pending_once(c.store, fila, processo)


# ---------------------------------------------------------------------- conferir


def _tabelas(c: Cenario) -> set[str]:
    with c.data.use() as con:
        return {n for (n,) in con.execute("SELECT table_name FROM information_schema.tables "
                                          "WHERE table_name LIKE 'base_%'").fetchall()}


def _esperadas(c: Cenario) -> set[str]:
    """As tabelas das bases e as das conciliações: nenhuma a menos, nenhuma sobrando."""
    das_bases = {str(r["tabela_sqlite"]) for r in c.store.query_all(
        "SELECT tabela_sqlite FROM bases WHERE tabela_sqlite <> ''")}
    return das_bases | {t for t in versoes._em_uso(c.store) if t.startswith("base_")}


def _conferir_base(c: Cenario, base_id: int, linhas: list[list]) -> dict[str, Any]:
    """A base tem as linhas do arquivo, e colunas de valor que são delas. Devolve a prévia."""
    previa = c.bases.preview(base_id)
    assert previa is not None, "a base aponta para uma tabela que não existe"
    assert [r["nota"] for r in previa["rows"]] == [str(x[0]) for x in linhas[1:]], "dados de outro arquivo"
    assert previa["linhas"] == len(linhas) - 1
    listadas = {x["sqlite_name"] for x in previa["colunas"]}
    assert listadas <= set(previa["columns"]), "lista uma coluna que a tabela não tem"
    derivadas = {x["derivada"]: x["sqlite_name"] for x in previa["colunas"] if x["derivada"]}
    if previa["coluna_valor"] is None:
        assert not derivadas
    else:
        valores = [float(r[previa["coluna_valor"]]) for r in previa["rows"]]
        assert [float(r[derivadas["ABS"]]) for r in previa["rows"]] == [abs(v) for v in valores]
        assert [float(r[derivadas["INVERTER"]]) for r in previa["rows"]] == [-v for v in valores]
    assert _tabelas(c) == _esperadas(c)
    return previa


def _dinheiro(c: Cenario, base_id: int) -> set[str]:
    return {x["sqlite_name"] for x in c.bases.get_columns(base_id) if x["is_monetary"]}


def _nada_restou(c: Cenario, base_id: int) -> None:
    for tabela in ("bases", "base_columns", "ingest_jobs"):
        coluna = "id" if tabela == "bases" else "base_id"
        assert not c.store.query_all(f"SELECT 1 FROM {tabela} WHERE {coluna}=?", (base_id,)), tabela
    assert _tabelas(c) == _esperadas(c)


def _sem_erro(saida: Any) -> None:
    """`ValueError` é o pedido recusado com uma explicação; outro erro é o app que se perdeu."""
    assert not isinstance(saida, Exception) or type(saida) is ValueError, repr(saida)


# ------------------------------------------------------------- a base lida de novo

Pedido = Callable[[Cenario, int, "int | None"], Any]
# {nome: (o pedido, a coluna de valor no fim)}
PEDIDOS: dict[str, tuple[Pedido, str]] = {
    "escolher": (lambda c, b, _: c.bases.definir_coluna_valor(b, "valor"), "valor"),
    "trocar": (lambda c, b, _: c.bases.definir_coluna_valor(b, "icms"), "icms"),
    "copiar uma coluna": (lambda c, b, _: c.bases.create_derived(b, "icms", "INVERTER"), "valor"),
    "refazer a ABS antiga": (lambda c, b, _: c.bases.definir_coluna_valor(b, "valor"), "valor"),
}


@PAUSA
@LIVRE_E_EM_USO
@pytest.mark.parametrize("nome", PEDIDOS)
def test_a_base_relida_tem_os_dados_do_arquivo_novo(  # type: ignore[no-untyped-def]
        tmp_path, monkeypatch, nome: str, em_uso: bool, pausa: bool) -> None:
    pedido, coluna_valor = PEDIDOS[nome]

    def montar(pasta: Path) -> Montagem:
        c = Cenario(pasta)
        _a, b, job = _bases(c, em_uso=em_uso)
        if nome != "escolher":
            c.bases.definir_coluna_valor(b, "valor")
        if nome.startswith("refazer"):
            _mudar_na_tabela(c, b, "valor")
        antes = job and c.linhas(job)

        def conferir(saida: Any) -> None:
            _sem_erro(saida)
            previa = _conferir_base(c, b, NOVO)
            assert previa["coluna_valor"] == coluna_valor, "a escolha da pessoa se perdeu"
            assert (job and c.linhas(job)) == antes

        return c, _trocar_arquivo(c, b, NOVO), lambda: pedido(c, b, job), conferir

    em_cada_passo(tmp_path, monkeypatch, montar, pausa=pausa)


def test_excluir_a_conciliacao_nao_apaga_a_tabela_recem_lida(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    def montar(pasta: Path) -> Montagem:
        c = Cenario(pasta)
        _a, b, job = _bases(c, em_uso=True)

        def conferir(saida: Any) -> None:
            assert saida["success"]
            _conferir_base(c, b, NOVO)

        return c, _trocar_arquivo(c, b, NOVO), lambda: c.concil.delete(job), conferir  # type: ignore[arg-type]

    em_cada_passo(tmp_path, monkeypatch, montar)


@pytest.mark.parametrize("escolhida", ["valor", "total"])
def test_o_arquivo_novo_nao_tem_a_coluna_de_valor(tmp_path, monkeypatch, escolhida: str) -> None:  # type: ignore[no-untyped-def]
    """O aviso para escolher fica só enquanto ninguém escolheu."""
    novo = [["Nota", "Total"], [7, "-70.75"]]

    def montar(pasta: Path) -> Montagem:
        c = Cenario(pasta)
        _a, b, _job = _bases(c, em_uso=False)
        c.bases.definir_coluna_valor(b, "valor")

        def conferir(saida: Any) -> None:
            _sem_erro(saida)
            avisos = {x["codigo"] for x in c.avisos(b, "base")}
            sem_valor = _conferir_base(c, b, novo)["coluna_valor"] is None
            assert ("COLUNA_VALOR_AUSENTE" in avisos) is sem_valor

        return (c, _trocar_arquivo(c, b, novo),
                lambda: c.bases.definir_coluna_valor(b, escolhida), conferir)

    em_cada_passo(tmp_path, monkeypatch, montar)


def test_reler_traz_de_novo_as_marcas_da_referencia(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    modelo, outra = (c.base("CONTABIL", ANTIGO, ext="csv") for _ in range(2))
    c.marcar_monetaria(modelo, "icms")
    a = c.base("CONTABIL", ANTIGO, ext="csv", reference_base_id=modelo)
    solta = c.base("CONTABIL", ANTIGO, ext="csv")
    for base_id in (a, solta):
        marcas = {x["sqlite_name"]: x["id"] for x in c.bases.get_columns(base_id)}
        c.bases.patch_column(base_id, marcas["icms"], base_id == solta)
        c.bases.patch_column(base_id, marcas["nota"], True)
        _trocar_arquivo(c, base_id, NOVO)()
    assert _dinheiro(c, a) == {"icms"}
    assert _dinheiro(c, solta) == set()
    # Trocada no meio da leitura, vale a que está gravada quando as colunas entram na lista.
    c.marcar_monetaria(outra, "valor")
    ler = _trocar_arquivo(c, a, ANTIGO)

    def e_troca(*args: Any) -> Any:
        lido = ingest(*args)
        c.bases.patch_base(a, {"reference_base_id": outra})
        return lido

    with pytest.MonkeyPatch.context() as m:
        m.setattr("altool.services.bases.ingest", e_troca)
        ler()
    assert _dinheiro(c, a) == {"valor"}


@LIVRE_E_EM_USO
@pytest.mark.parametrize("quem", ["a base", "tudo"])
def test_excluir_a_base_enquanto_ela_e_lida(tmp_path, monkeypatch, quem: str, em_uso: bool) -> None:  # type: ignore[no-untyped-def]
    def montar(pasta: Path) -> Montagem:
        c = Cenario(pasta)
        _a, b, _job = _bases(c, em_uso=em_uso)
        c.bases.definir_coluna_valor(b, "valor")
        excluir = {"a base": lambda: c.bases.delete_base(b),
                   "tudo": MaintenanceService(c.store, c.data).cleanup}[quem]

        def conferir(saida: Any) -> None:
            assert not isinstance(saida, Exception), repr(saida)
            _nada_restou(c, b)

        return c, _trocar_arquivo(c, b, NOVO), excluir, conferir

    em_cada_passo(tmp_path, monkeypatch, montar)


# ------------------------------------------------------- quem mais mexe nas tabelas


@pytest.mark.parametrize("nome", ["a leitura de outra base", "a escolha da coluna de valor"])
def test_zerar_os_dados_nao_deixa_tabela_de_base_que_nao_existe(  # type: ignore[no-untyped-def]
        tmp_path, monkeypatch, nome: str) -> None:
    def montar(pasta: Path) -> Montagem:
        c = Cenario(pasta)
        _a, b, _job = _bases(c, em_uso=False)
        ler = _trocar_arquivo(c, b, NOVO)
        outra = ler if "leitura" in nome else lambda: c.bases.definir_coluna_valor(b, "valor")

        def conferir(saida: Any) -> None:
            _sem_erro(saida)
            _nada_restou(c, b)

        return c, MaintenanceService(c.store, c.data).cleanup, outra, conferir

    em_cada_passo(tmp_path, monkeypatch, montar)


@LIVRE_E_EM_USO
def test_excluir_a_base_enquanto_a_coluna_de_valor_e_escolhida(  # type: ignore[no-untyped-def]
        tmp_path, monkeypatch, em_uso: bool) -> None:
    def montar(pasta: Path) -> Montagem:
        c = Cenario(pasta)
        _a, b, _job = _bases(c, em_uso=em_uso)
        _mudar_na_tabela(c, b, "valor")

        def escolher() -> None:
            try:
                c.bases.definir_coluna_valor(b, "valor")
            except ValueError:
                pass  # recusado: a base já não existe

        return c, escolher, lambda: c.bases.delete_base(b), lambda _: _nada_restou(c, b)

    em_cada_passo(tmp_path, monkeypatch, montar)


def test_as_sugestoes_sao_do_arquivo_que_a_base_tem(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    novo = [["Nota", "Total"], [7, "-70.75"]]

    def montar(pasta: Path) -> Montagem:
        c = Cenario(pasta)
        _a, b, _job = _bases(c, em_uso=False)
        lido: list[Any] = []

        def conferir(_: Any) -> None:
            assert lido[0]["sugestoes"] in (["valor", "icms"], ["total"]), lido[0]

        def sugerir() -> None:
            try:
                lido.append(c.bases.coluna_valor(b))
            except Exception as erro:
                lido.append({"sugestoes": repr(erro)})

        return c, sugerir, _trocar_arquivo(c, b, novo), conferir

    em_cada_passo(tmp_path, monkeypatch, montar)


# ------------------------------------------- as tabelas que uma rodada vai usar


def _refazer_e_excluir_a_outra(c: Cenario, b: int, outra: int) -> None:
    """A base passa a ter outra tabela, e a que ela tinha deixa de ser de alguém."""
    c.bases.definir_coluna_valor(b, "valor")
    c.concil.delete(outra)


RODADAS: dict[str, Pedido] = {
    "excluir a base": lambda c, b, _: c.bases.delete_base(b),
    "trocar a coluna de valor": lambda c, b, _: c.bases.definir_coluna_valor(b, "icms"),
    "refazer a ABS e excluir a outra": _refazer_e_excluir_a_outra,  # type: ignore[dict-item]
}


@pytest.mark.parametrize(("nome", "meses"), [
    ("trocar a coluna de valor", 1), *((nome, n) for nome in RODADAS if "excluir" in nome for n in (1, 2))])
def test_a_rodada_usa_as_tabelas_que_fotografou(  # type: ignore[no-untyped-def]
        tmp_path, monkeypatch, nome: str, meses: int) -> None:
    refaz = nome.startswith("refazer")

    def montar(pasta: Path) -> Montagem:
        c = Cenario(pasta)
        a, b, outra = _bases(c, em_uso=refaz)
        if refaz:
            _mudar_na_tabela(c, b, "valor")
        else:
            c.configs.create_conciliacao(
                nome="cfg", base_contabil_id=a, base_fiscal_id=b,
                chaves_contabil={"CHAVE_1": ["nota"]}, chaves_fiscal={"CHAVE_1": ["nota"]},
                coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="valor")
        corpo: dict[str, Any] = {"configConciliacaoId": 1, "nome": "job"}
        if meses == 2:
            corpo["basesFiscais"] = [b, c.base("FISCAL", ANTIGO, ext="csv")]
        job = int(c.concil.create_job(corpo)["id"])

        def conferir(saida: Any) -> None:
            _sem_erro(saida)
            feito = c.store.query_one("SELECT * FROM jobs_conciliacao WHERE id=?", (job,))
            assert feito is not None
            if nome == "excluir a base" and feito["status"] == "FAILED":
                assert "excluída" in feito["erro"], feito["erro"]
                assert _tabelas(c) == _esperadas(c)
                return
            assert feito["status"] == "DONE", feito["erro"]
            foto = json.loads(feito["fotografia"])
            for lado in ("base_a", "base_b"):
                with c.data.use() as con:
                    tem = {d[0] for d in con.execute(
                        f'SELECT * FROM "{foto[lado]["tabela"]}" LIMIT 0').description}
                assert {x["nome"] for x in foto[lado]["colunas"]} <= tem
            assert len(c.linhas(job)) == len(ANTIGO[1:]) * (1 + meses)
            if nome == "trocar a coluna de valor":
                assert _conferir_base(c, b, ANTIGO)["coluna_valor"] == "icms"

        return (c, _fila(c, "jobs_conciliacao", c.concil.process),
                lambda: RODADAS[nome](c, b, outra), conferir)

    em_cada_passo(tmp_path, monkeypatch, montar)


def test_a_atribuicao_nao_desfaz_a_copia_que_a_pessoa_refez(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """Só preenchendo os vazios, o que já tem valor fica, também o que mudou agora há pouco."""
    def montar(pasta: Path) -> Montagem:
        c = Cenario(pasta)
        a, b, _job = _bases(c, em_uso=True)
        for base in (a, b):
            c.bases.create_derived(base, "icms", "ABS")
        _mudar_na_tabela(c, b, "icms")
        keys = KeysService(c.store)
        ids = [keys.create_key(nome="k", base_tipo=t, base_subtipo="x", columns=["nota"])["id"]
               for t in ("CONTABIL", "FISCAL")]
        par = keys.create_pair(nome="p", contabil_key_id=ids[0], fiscal_key_id=ids[1])
        atrib = AtribuicaoService(c.store, c.data, keys)
        run = atrib.create_run({
            "baseOrigemId": a, "baseDestinoId": b, "selectedColumns": ["abs_icms"],
            "modeWrite": "ONLY_EMPTY", "keysPairs": [{"keysPairId": par["id"]}]})
        atrib.start_run(run["id"])

        def conferir(saida: Any) -> None:
            _sem_erro(saida)
            feito = atrib.get_run(run["id"])
            assert feito and feito["status"] == "DONE", feito
            assert {r["abs_icms"] for r in _conferir_base(c, b, ANTIGO)["rows"]} == {"99.5"}

        return (c, _fila(c, "atribuicao_runs", atrib.process),
                lambda: c.bases.create_derived(b, "icms", "ABS"), conferir)

    em_cada_passo(tmp_path, monkeypatch, montar)
