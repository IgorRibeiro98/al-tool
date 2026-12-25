"""O que a lista de atribuições e o resultado mostram: títulos, bases, contagens, erros e exclusão."""

from __future__ import annotations

import json
import threading
import time
from pathlib import Path
from typing import Any

import pytest
from cenario import Cenario

from altool.engine import atribuicao as motor
from altool.services import atribuicoes, colunas_valor, retroativo
from altool.services.atribuicoes import AtribuicaoService
from altool.services.jobs import JobWorker, process_pending_once, recuperar_interrompidos
from altool.services.keys import KeysService

LIVRO = [["Nota", "CFOP", "Situação", None, "Nº", "Nª"],
         ["1", "1101", "Normal", "x", "a", "b"], ["2", "1556", "Cancelada", "y", "c", "d"]]
RAZAO = [["Nota", "Valor"], ["1", 10], ["2", 20], ["3", 30]]


class Copias(Cenario):
    """Uma fiscal que manda colunas para uma contábil, pela nota."""

    def __init__(self, tmp_path: Path) -> None:
        super().__init__(tmp_path)
        self.keys = KeysService(self.store)
        self.svc = AtribuicaoService(self.store, self.data, self.keys)
        self.fiscal = self.base("FISCAL", LIVRO, nome="Livro", periodo="11/2025")
        self.contabil = self.base("CONTABIL", RAZAO, nome="Razão", periodo="11/2025")
        self._uma_hora_antes("ingest_jobs")
        lados = [self.keys.create_key(nome="k", base_tipo=t, base_subtipo="x", columns=["nota"])["id"]
                 for t in ("CONTABIL", "FISCAL")]
        self.par = self.keys.create_pair(nome="p", contabil_key_id=lados[0], fiscal_key_id=lados[1])

    def criar(self, *colunas: str, **extra: Any) -> int:
        return int(self.svc.create_run({
            "baseOrigemId": self.fiscal, "baseDestinoId": self.contabil,
            "selectedColumns": list(colunas or ("cfop",)),
            "keysPairs": [{"keysPairId": self.par["id"]}], **extra})["id"])

    def processar(self) -> None:
        assert process_pending_once(self.store, "atribuicao_runs", self.svc.process)

    def copiar(self, *colunas: str, **extra: Any) -> int:
        run = self.criar(*colunas, **extra)
        self.svc.start_run(run)
        self.processar()
        assert self.run(run)["status"] == "DONE", self.run(run)["erro"]
        return run

    def run(self, run_id: int) -> dict[str, Any]:
        """Como a lista a mostra."""
        return next(r for r in self.svc.list_runs(page_size=100)["data"] if r["id"] == run_id)

    def titulos(self, run_id: int) -> list[str]:
        return [x["titulo"] for x in self.svc.results(run_id)["colunas"] if x["tipo"] == "copiada"]

    def reler(self, base: int, linhas: list[list]) -> None:
        """Outra planilha na mesma base, uma hora depois do que já foi feito."""
        self._uma_hora_antes("atribuicao_runs", "ingest_jobs")
        with self.store.tx() as con:
            con.execute("UPDATE avisos SET created_at=datetime(created_at, '-1 hour')")
            con.execute("UPDATE atribuicao_runs SET fotografia=json_set(fotografia, '$.quando', "
                        "datetime(json_extract(fotografia, '$.quando'), '-1 hour')) "
                        "WHERE fotografia IS NOT NULL")
            con.execute("UPDATE bases SET arquivo_caminho=? WHERE id=?",
                        (str(self.arquivo(linhas)), base))
        self.ingerir(base)

    def _uma_hora_antes(self, *tabelas: str) -> None:
        with self.store.tx() as con:
            for tabela in tabelas:
                con.execute(f"UPDATE {tabela} SET created_at=datetime(created_at, '-1 hour'), "
                            "updated_at=datetime(updated_at, '-1 hour')")

    def sem_fotografia(self) -> None:
        with self.store.tx() as con:
            con.execute("UPDATE atribuicao_runs SET fotografia=NULL")


@pytest.fixture
def c(tmp_path) -> Copias:  # type: ignore[no-untyped-def]
    return Copias(tmp_path)


# ------------------------------------------------------------------ títulos


def test_colunas_do_resultado_copiadas_depois_chaves_e_linhas_por_fim(c: Copias) -> None:
    run = c.copiar("situa__o", "cfop", keysPairs=[
        {"keysPairId": c.par["id"]}, {"keysPairId": c.par["id"], "keyIdentifier": "Pela nota"}])
    r = c.svc.results(run)
    assert r["colunas"] == [
        {"nome": "situa__o", "titulo": "Situação", "tipo": "copiada"},
        {"nome": "cfop", "titulo": "CFOP", "tipo": "copiada"},
        {"nome": "CHAVE_1", "titulo": "Chave_01", "tipo": "chave"},
        {"nome": "Pela nota", "titulo": "Pela nota", "tipo": "chave"},
        {"nome": "dest_row_id", "titulo": "Linha na base", "tipo": "linha"},
        {"nome": "orig_row_id", "titulo": "Linha na origem", "tipo": "linha"},
        {"nome": "matched_key", "titulo": "Casou por", "tipo": "linha"},
    ]
    assert r["columns"] == ["dest_row_id", "orig_row_id", "matched_key", "situa__o", "cfop",
                            "CHAVE_1", "Pela nota"]
    assert {x["nome"] for x in r["colunas"]} == set(r["data"][0])


def test_coluna_chamada_matched_key_chega_a_base_com_o_valor_dela(c: Copias) -> None:
    c.fiscal = c.base("FISCAL", [["Nota", "Matched_Key"], ["1", "z"]])
    c.copiar("matched_key")
    assert [x["matched_key"] for x in c.bases.preview(c.contabil)["rows"]] == ["z", None, None]


def test_colunas_sem_resultado_vem_vazia(c: Copias) -> None:
    assert c.svc.results(c.criar())["colunas"] == []


def test_a_chave_tem_o_seu_rotulo_mesmo_com_uma_coluna_de_mesmo_nome(c: Copias) -> None:
    c.fiscal = c.base("FISCAL", [["Nota", "Chave_1"], ["1", "z"]])
    r = c.svc.results(c.copiar("chave_1"))
    assert [(x["nome"], x["titulo"]) for x in r["colunas"][:2]] == [
        ("chave_1", "Chave_1"), ("CHAVE_1_1", "Chave_01")]


def test_coluna_sem_titulo_aparece_com_o_nome_interno(c: Copias) -> None:
    assert c.titulos(c.copiar("col_3", "cfop")) == ["col_3", "CFOP"]


def test_coluna_copiada_com_nome_de_coluna_do_resultado(c: Copias) -> None:
    """O tipo vem do lugar, e não do nome: a planilha pode ter uma coluna "matched_key"."""
    c.fiscal = c.base("FISCAL", [["Nota", "Matched_Key"], ["1", "z"]])
    colunas = c.svc.results(c.copiar("matched_key"))["colunas"]
    assert [(x["titulo"], x["tipo"]) for x in colunas] == [
        ("Matched_Key", "copiada"), ("Chave_01", "chave"), ("Linha na base", "linha"),
        ("Linha na origem", "linha"), ("Casou por", "linha")]
    assert colunas[0]["nome"] != colunas[-1]["nome"]


TROCADO = [["Nota", "CFOP", "Situação", None, "Nª", "Nº"], LIVRO[1], LIVRO[2]]


def test_o_titulo_e_o_da_coluna_copiada_mesmo_que_a_base_seja_relida(c: Copias) -> None:
    """Relida com as colunas em outra ordem, "n_" passa a ser a outra."""
    run = c.copiar("n_", "n__2")
    c.reler(c.fiscal, TROCADO)
    assert c.titulos(run) == ["Nº", "Nª"]
    assert c.run(run)["colunas"] == [{"nome": "n_", "titulo": "Nº"}, {"nome": "n__2", "titulo": "Nª"}]


def test_a_que_ainda_nao_rodou_mostra_o_que_vai_copiar(c: Copias) -> None:
    run = c.criar("n_")
    c.reler(c.fiscal, TROCADO)
    assert c.run(run)["colunas"][0]["titulo"] == "Nª"
    c.svc.start_run(run)
    c.processar()
    assert c.titulos(run) == ["Nª"]


def test_atribuicao_antiga_so_ganha_titulo_que_e_certo(c: Copias) -> None:
    run = c.copiar("n_")
    c.sem_fotografia()
    assert c.titulos(run) == ["Nº"]
    c.reler(c.fiscal, TROCADO)
    c.sem_fotografia()
    assert c.titulos(run) == ["n_"]
    # Lida no segundo em que ela foi criada, não se sabe o que veio antes.
    with c.store.tx() as con:
        con.execute("UPDATE ingest_jobs SET updated_at=(SELECT created_at FROM atribuicao_runs)")
    assert c.titulos(run) == ["n_"]


def test_base_de_origem_excluida_mantem_os_titulos(c: Copias) -> None:
    run = c.copiar("situa__o")
    antiga = c.copiar("cfop")
    with c.store.tx() as con:
        con.execute("UPDATE atribuicao_runs SET fotografia=NULL WHERE id=?", (antiga,))
    c.bases.delete_base(c.fiscal)
    assert c.titulos(run) == ["Situação"]
    assert c.titulos(antiga) == ["cfop"]


def test_o_aviso_diz_a_coluna_pelo_titulo(c: Copias) -> None:
    c.fiscal = c.base("FISCAL", [["Nota", "Situação"], ["1", "Normal"], ["1", "Cancelada"]])
    run = c.copiar("situa__o")
    ambigua = c.avisos(run, "atribuicao")[0]
    assert (ambigua["codigo"], ambigua["exemplos"][0]["coluna"]) == ("ATRIBUICAO_AMBIGUA", "Situação")


# ------------------------------------------------------------------ as bases na lista


def test_cada_base_com_periodo_e_linhas_da_epoca(c: Copias) -> None:
    run = c.copiar()
    esperado = {"excluida": False, "relida": False, "periodo": "11/2025", "periodoChave": "2025-11"}
    assert c.run(run)["base_origem"] == {
        "id": c.fiscal, "nome": "Livro", "tipo": "FISCAL", "linhas": 2, **esperado}
    assert c.run(run)["base_destino"] == {
        "id": c.contabil, "nome": "Razão", "tipo": "CONTABIL", "linhas": 3, **esperado}

    c.reler(c.fiscal, LIVRO[:2])
    c.reler(c.contabil, RAZAO[:2])
    r = c.run(run)
    assert [(b["linhas"], b["relida"]) for b in (r["base_origem"], r["base_destino"])] == [
        (2, True), (3, True)]
    # Antes de rodar, valem as linhas de hoje.
    nova = c.run(c.criar())
    assert [(b["linhas"], b["relida"]) for b in (nova["base_origem"], nova["base_destino"])] == [
        (1, False), (1, False)]


def test_antiga_com_a_origem_relida_nao_ganha_o_numero_de_hoje(c: Copias) -> None:
    run = c.copiar()
    c.reler(c.fiscal, LIVRO[:2])
    c.sem_fotografia()
    assert c.run(run)["base_origem"]["linhas"] is None


def test_base_excluida_continua_na_lista_com_o_nome(c: Copias) -> None:
    run = c.copiar()
    parada = c.criar()
    c.bases.delete_base(c.fiscal)
    c.bases.delete_base(c.contabil)
    r = c.run(run)
    assert [(b["nome"], b["tipo"], b["linhas"], b["excluida"])
            for b in (r["base_origem"], r["base_destino"])] == [
        ("Livro", "FISCAL", 2, True), ("Razão", "CONTABIL", 3, True)]
    assert c.run(parada)["base_origem"]["nome"] == "Livro"
    assert c.svc.results(run)["total"] == 2


def test_antiga_e_fotografada_ao_abrir_o_app(c: Copias) -> None:
    run = c.copiar("situa__o")
    c.sem_fotografia()
    assert retroativo.preencher(c.store, c.data) == 1
    assert retroativo.preencher(c.store, c.data) == 0
    c.bases.delete_base(c.fiscal)
    c.bases.delete_base(c.contabil)
    r = c.run(run)
    assert (r["base_origem"]["nome"], r["base_destino"]["nome"]) == ("Livro", "Razão")
    assert r["colunas"] == [{"nome": "situa__o", "titulo": "Situação"}]


@pytest.mark.parametrize("fotografada", [False, True])
@pytest.mark.parametrize("com_aviso,mexida,leitura,relida", [
    # O aviso é gravado ao fim da rodada: diz quando ela foi, mesmo exportada depois.
    (True, "14:00", "11:00", False), (True, "14:00", "13:00", True),
    # No mesmo segundo, não se sabe o que veio antes.
    (True, "14:00", "12:00", None), (False, None, "12:00", None),
    (False, "14:00", "10:00", None), (False, "14:00", "14:00", None),
    # Nunca exportada: a última mudança foi o fim da rodada.
    (False, None, "11:00", False), (False, None, "13:00", True),
    # Exportada às 14:00 e sem aviso, só se sabe que rodou entre as 10:00 e as 14:00.
    (False, "14:00", "09:00", False), (False, "14:00", "11:00", None),
    (False, "14:00", "13:00", None), (False, "14:00", "15:00", True),
])
def test_antiga_so_diz_que_a_copia_se_perdeu_se_e_certo(
    c: Copias, com_aviso: bool, mexida: str | None, leitura: str, relida: bool | None,
    fotografada: bool,
) -> None:
    """Criada às 10:00 e rodada ao meio-dia."""
    run = c.copiar()
    with c.store.tx() as con:
        con.execute("UPDATE atribuicao_runs SET fotografia=NULL, created_at='2026-01-05 10:00:00', "
                    "updated_at=?, export_status=?",
                    (f"2026-01-05 {mexida or '12:00'}:00", "READY" if mexida else None))
        con.execute("UPDATE avisos SET created_at='2026-01-05 12:00:00'")
        if not com_aviso:
            con.execute("DELETE FROM avisos")
        con.execute("UPDATE ingest_jobs SET updated_at=?", (f"2026-01-05 {leitura}:00",))
    if fotografada:
        assert retroativo.preencher(c.store, c.data) == 1
    assert c.run(run)["base_destino"]["relida"] is relida


@pytest.mark.parametrize("falha,relida", [("11:00", False), ("12:00", None), ("13:00", None)])
def test_antiga_nao_diz_que_a_copia_esta_la_se_uma_leitura_falhou_depois(
    c: Copias, falha: str, relida: bool | None
) -> None:
    """A leitura que falhou pode ter trocado a tabela antes. Lida às 9:00, copiada ao meio-dia."""
    run = c.copiar()
    with c.store.tx() as con:
        con.execute("UPDATE atribuicao_runs SET fotografia=NULL, updated_at='2026-01-05 12:00:00'")
        con.execute("UPDATE avisos SET created_at='2026-01-05 12:00:00'")
        con.execute("UPDATE ingest_jobs SET updated_at='2026-01-05 09:00:00'")
        con.execute("INSERT INTO ingest_jobs (base_id, status, updated_at) VALUES (?, 'FAILED', ?)",
                    (c.contabil, f"2026-01-05 {falha}:00"))
    assert c.run(run)["base_destino"]["relida"] is relida
    assert c.run(run)["base_origem"]["relida"] is False
    with c.store.tx() as con:  # lida até o fim depois: aí é certo
        con.execute("INSERT INTO ingest_jobs (base_id, status, updated_at) "
                    "VALUES (?, 'DONE', '2026-01-05 14:00:00')", (c.contabil,))
    assert c.run(run)["base_destino"]["relida"] is True


def test_antiga_corrigida_e_relida_antes_de_rodar_nao_diz_que_a_copia_se_perdeu(c: Copias) -> None:
    run = c.criar()
    c.reler(c.fiscal, LIVRO)
    c.reler(c.contabil, RAZAO)
    c._uma_hora_antes("ingest_jobs")
    c.svc.start_run(run)
    c.processar()
    c.sem_fotografia()
    assert [x["cfop"] for x in c.bases.preview(c.contabil)["rows"]] == ["1101", "1556", None]
    assert c.run(run)["base_destino"]["relida"] is False


def _relida(c: Copias, run: int, lado: str) -> bool | None:
    return c.run(run)[f"base_{lado}"]["relida"]  # type: ignore[no-any-return]


@pytest.mark.parametrize("antiga", [False, True])
@pytest.mark.parametrize("lado", ["origem", "destino"])
def test_relida_logo_depois_da_copia(
    c: Copias, monkeypatch: pytest.MonkeyPatch, lado: str, antiga: bool
) -> None:
    """Pedida durante a cópia, a leitura vem logo depois dela, no mesmo segundo."""
    outro = {"origem": "destino", "destino": "origem"}[lado]
    base = {"origem": c.fiscal, "destino": c.contabil}[lado]
    original = atribuicoes.atribuir

    def pedir_no_meio(*a: Any, **k: Any) -> Any:
        c.bases.enqueue_ingest(base, reler=True)
        return original(*a, **k)

    monkeypatch.setattr(atribuicoes, "atribuir", pedir_no_meio)
    run = c.criar()
    c.svc.start_run(run)
    worker = JobWorker(c.store, [
        ("ingest_jobs", lambda j: c.bases.process_ingest(int(j["base_id"]))),
        ("atribuicao_runs", c.svc.process)], poll_interval=0.01)
    worker.start()
    try:
        limite = time.monotonic() + 20
        while [r["status"] for r in c.store.query_all(
                "SELECT status FROM atribuicao_runs UNION ALL "
                "SELECT status FROM ingest_jobs WHERE id=3")] != ["DONE", "DONE"]:
            assert time.monotonic() < limite
            time.sleep(0.01)
    finally:
        worker.stop()
    if antiga:
        c.sem_fotografia()
        assert _relida(c, run, lado) is not False
    else:
        assert _relida(c, run, lado) is True
    assert _relida(c, run, outro) is False


def test_mudar_a_base_sem_a_ler_de_novo_nao_e_relida(c: Copias) -> None:
    run = c.copiar()
    c.copiar("situa__o")
    colunas_valor.criar_manual(c.store, c.data, c.contabil, "valor", "ABS")
    with c.store.tx() as con:
        con.execute("UPDATE bases SET arquivo_caminho='sumiu.xlsx'")
    c.bases.enqueue_ingest(c.contabil, reler=True)
    assert process_pending_once(
        c.store, "ingest_jobs", lambda j: c.bases.process_ingest(int(j["base_id"])))
    assert c.store.query_one("SELECT 1 FROM ingest_jobs WHERE status='FAILED'")
    assert _relida(c, run, "destino") is False


def _pela_versao_antiga(c: Copias, base: int, linhas: list[list], *, falha: bool = False) -> None:
    """A versão antiga lê a base: tabela e colunas novas, sem `linhas`, `leituras` nem o resto."""
    antes = c.store.query_one("SELECT * FROM bases WHERE id=?", (base,))
    assert antes is not None
    c.reler(base, linhas)
    novas = ("linhas", "leituras", "versao", "tabela_vista", "leitura_vista")
    with c.store.tx() as con:
        con.execute(f"UPDATE bases SET {', '.join(f'{n}=?' for n in novas)} WHERE id=?",
                    (*(antes[n] for n in novas), base))
        if falha:  # ao criar ABS, já com a tabela trocada
            con.execute("UPDATE ingest_jobs SET status='FAILED' WHERE id=(SELECT max(id) FROM ingest_jobs)")


def _abrir(c: Copias) -> None:
    recuperar_interrompidos(c.store)
    retroativo.preencher(c.store, c.data)


@pytest.mark.parametrize("falha", [False, True])
@pytest.mark.parametrize("linhas", [RAZAO, RAZAO[:3]], ids=["mesmo número", "outro número"])
def test_base_lida_pela_versao_antiga_conta_como_relida(
    c: Copias, linhas: list[list], falha: bool
) -> None:
    _abrir(c)
    run = c.copiar()
    _pela_versao_antiga(c, c.contabil, linhas, falha=falha)
    _abrir(c)
    assert c.bases.get_base(c.contabil)["rowCount"] == len(linhas) - 1
    assert _relida(c, run, "destino") is True
    assert _relida(c, run, "origem") is False
    leituras = c.bases.get_base(c.contabil)["leituras"]
    _abrir(c)
    assert c.bases.get_base(c.contabil)["leituras"] == leituras


def test_numero_de_linhas_errado_mostra_a_leitura_que_ninguem_anotou(c: Copias) -> None:
    """Um banco que já foi e voltou antes de o app anotar a tabela: só a contagem mostra."""
    run = c.copiar()
    _pela_versao_antiga(c, c.contabil, RAZAO[:3])
    with c.store.tx() as con:
        con.execute("UPDATE bases SET tabela_vista=NULL, leitura_vista=NULL")
    _abrir(c)
    assert c.bases.get_base(c.contabil)["rowCount"] == 2
    assert _relida(c, run, "destino") is True


def test_tabela_trocada_pela_versao_antiga_sem_ler_nao_e_relida(c: Copias) -> None:
    """Gravar numa base que uma conciliação usa também troca a tabela dela, por uma cópia."""
    run = c.copiar()
    with c.store.tx() as con:  # a que falhou aqui não trocou nada
        con.execute("UPDATE bases SET arquivo_caminho='sumiu.xlsx'")
    c.bases.enqueue_ingest(c.contabil, reler=True)
    assert process_pending_once(
        c.store, "ingest_jobs", lambda j: c.bases.process_ingest(int(j["base_id"])))
    tabela = c.bases.get_base(c.contabil)["tabela_sqlite"]
    with c.data.use() as con:
        con.execute(f'CREATE TABLE "{tabela}9" AS SELECT * FROM "{tabela}"')
    with c.store.tx() as tx:
        tx.execute("UPDATE bases SET tabela_sqlite=tabela_sqlite || '9' WHERE id=?", (c.contabil,))
    _abrir(c)
    assert _relida(c, run, "destino") is False


def test_antiga_sem_nenhuma_base_abre_sem_inventar_nada(c: Copias) -> None:
    run = c.copiar()
    c.sem_fotografia()
    c.bases.delete_base(c.fiscal)
    c.bases.delete_base(c.contabil)
    assert retroativo.preencher(c.store, c.data) == 0
    r = c.run(run)
    assert (r["base_origem"], r["base_destino"]) == (None, None)
    assert r["colunas"] == [{"nome": "cfop", "titulo": "cfop"}]


def test_a_lista_conta_quantas_ha_em_cada_situacao(c: Copias) -> None:
    c.copiar()
    c.criar()
    c.criar()
    lista = c.svc.list_runs(page_size=1, status="DONE")
    assert lista["porSituacao"] == {"CREATED": 2, "DONE": 1}
    assert (lista["total"], len(lista["data"])) == (1, 1)
    assert "fotografia" not in lista["data"][0]


# ------------------------------------------------------------------ iniciar


def test_iniciar_duas_vezes_roda_uma(c: Copias, monkeypatch: pytest.MonkeyPatch) -> None:
    run = c.criar()
    assert [c.svc.start_run(run)[0] for _ in range(2)] == [200, 200]
    vezes: list[int] = []
    original = c.svc.process

    def processo(item: Any) -> None:
        vezes.append(item["id"])
        # Outra janela, com a lista de antes, pede de novo no meio da rodada.
        assert c.svc.start_run(run)[0] == 409
        original(item)

    while process_pending_once(c.store, "atribuicao_runs", processo):
        pass
    assert vezes == [run]


def test_iniciar_de_novo_esquece_o_erro_de_antes(c: Copias) -> None:
    run = c.criar()
    with c.store.tx() as con:
        con.execute("UPDATE atribuicao_runs SET status='FAILED', erro='x'")
    assert c.svc.start_run(run)[0] == 200
    assert (c.run(run)["status"], c.run(run)["erro"]) == ("PENDING", None)


def test_a_rodada_diz_em_que_etapa_esta(c: Copias, monkeypatch: pytest.MonkeyPatch) -> None:
    run = c.criar()
    c.svc.start_run(run)
    vistas: list[str] = []
    for nome in ("atribuir", "aplicar_no_destino"):
        original = getattr(atribuicoes, nome)

        def espiar(*a: Any, original: Any = original, **k: Any) -> Any:
            vistas.append(c.run(run)["pipeline_stage"])
            return original(*a, **k)

        monkeypatch.setattr(atribuicoes, nome, espiar)
    c.processar()
    assert vistas == ["casando", "gravando"]
    assert c.run(run)["pipeline_stage"] == "done"


# ------------------------------------------------------------------ por que falhou


def _erro(c: Copias, run: int) -> str:
    c.svc.start_run(run)
    c.processar()
    assert c.run(run)["status"] == "FAILED"
    return str(c.run(run)["erro"])


def test_falha_diz_a_base_que_foi_excluida(c: Copias) -> None:
    run = c.criar()
    c.bases.delete_base(c.fiscal)
    assert _erro(c, run) == 'A base "Livro" foi excluída.'


def test_falha_diz_a_coluna_que_a_base_nao_tem_mais_pelo_titulo(c: Copias) -> None:
    run = c.criar("situa__o", "cfop")
    c.reler(c.fiscal, [["Nota", "CFOP"], ["1", "1101"]])
    assert _erro(c, run) == 'A base "Livro" não tem mais esta coluna: Situação.'


def test_falha_diz_a_coluna_da_chave_que_falta(c: Copias) -> None:
    run = c.criar()
    c.reler(c.contabil, [["Documento", "Valor"], ["1", 10]])
    assert _erro(c, run) == (
        'A base "Razão" não tem a coluna Nota, que a chave "p" usa. Corrija a chave, em Regras.')


def test_erro_do_banco_de_dados_nao_aparece_em_ingles(c: Copias, monkeypatch, caplog) -> None:  # type: ignore[no-untyped-def]
    def quebrar(*_a: Any, **_k: Any) -> None:
        raise motor.duckdb.OutOfMemoryException("Out of Memory Error: fornecedor secreto")

    monkeypatch.setattr(atribuicoes, "atribuir", quebrar)
    erro = _erro(c, c.criar())
    assert erro.startswith("O app não conseguiu copiar as colunas.")
    assert "secreto" not in erro + caplog.text


@pytest.mark.parametrize("guardado", [
    'Binder Error: Referenced column "cfop" not found in FROM clause!',
    "Out of Memory Error: failed to allocate", "INTERNAL Error: x",
    "TransactionContext Error: Conflict on update!"])
def test_erro_em_ingles_de_versao_anterior_aparece_em_portugues(c: Copias, guardado: str) -> None:
    run = c.criar()
    with c.store.tx() as con:
        con.execute("UPDATE atribuicao_runs SET status='FAILED', erro=?", (guardado,))
    for r in (c.run(run), c.svc.get_run(run)):
        assert r["erro"] == "O app encontrou um erro ao copiar as colunas. Inicie de novo."
        assert r["erro_original"] == guardado


def test_erro_em_portugues_aparece_como_foi_gravado(c: Copias) -> None:
    run = c.criar()
    with c.store.tx() as con:
        con.execute("UPDATE atribuicao_runs SET status='FAILED', erro='base 1 não ingerida'")
    assert (c.run(run)["erro"], c.run(run)["erro_original"]) == ("base 1 não ingerida", None)


# ------------------------------------------------------------------ XLSX


def _na_fila(c: Copias) -> int:
    return int(c.store.query_one("SELECT count(*) n FROM atribuicao_export_jobs")["n"])


def test_perguntar_de_novo_pela_planilha_nao_gera_outra(c: Copias) -> None:
    run = c.copiar()
    assert [c.svc.export(run)[1]["status"] for _ in range(3)] == ["processing"] * 3
    assert _na_fila(c) == 1
    assert process_pending_once(c.store, "atribuicao_export_jobs", c.svc.process_export)
    assert c.svc.export(run)[1]["status"] == "ready"
    assert c.svc.download_info(run)["filename"] == f"atribuicao_{run}.xlsx"
    Path(c.svc.download_info(run)["path"]).unlink()  # apagada por fora: gera outra
    assert c.svc.export(run)[1]["status"] == "processing"


def test_a_planilha_que_falhou_diz_por_que_e_pode_ser_pedida_de_novo(c: Copias, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    run = c.copiar()
    original = atribuicoes.export_resultado_xlsx

    def cheio(_con: Any, _tabela: str, caminho: str, **_k: Any) -> None:
        Path(caminho).write_bytes(b"pela metade")
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(atribuicoes, "export_resultado_xlsx", cheio)
    c.svc.export(run)
    process_pending_once(c.store, "atribuicao_export_jobs", c.svc.process_export)
    r = c.svc.get_run(run)
    assert r["export_status"] == "FAILED"
    assert r["export_erro"] == ("Não foi possível gravar o arquivo. Veja se há espaço no disco e se "
                                "ele não está aberto em outro programa.")
    assert not list(Path(atribuicoes._export_dir()).iterdir())

    monkeypatch.setattr(atribuicoes, "export_resultado_xlsx", original)
    assert c.svc.export(run)[1]["status"] == "processing"
    assert c.svc.get_run(run)["export_erro"] is None
    process_pending_once(c.store, "atribuicao_export_jobs", c.svc.process_export)
    assert c.svc.export(run)[1]["status"] == "ready"


def test_pedir_a_planilha_na_hora_em_que_ela_falha_nao_se_perde(c: Copias, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    run = c.copiar()
    c.svc.export(run)
    original, pedidos = c.svc._set_export, []

    def cheio(*_a: Any, **_k: Any) -> None:
        raise OSError(28, "No space left on device")

    def no_meio(run_id: int, status: str, progress: float | None) -> None:
        if status == "FAILED":
            pedidos.append(threading.Thread(target=c.svc.export, args=(run,)))
            pedidos[0].start()
            pedidos[0].join(timeout=0.3)  # numa transação só, ele espera o fim dela
        original(run_id, status, progress)

    monkeypatch.setattr(atribuicoes, "export_resultado_xlsx", cheio)
    monkeypatch.setattr(c.svc, "_set_export", no_meio)
    process_pending_once(c.store, "atribuicao_export_jobs", c.svc.process_export)
    pedidos[0].join()
    assert c.svc.get_run(run)["export_status"] == "PENDING"
    fila = c.store.query_all("SELECT status FROM atribuicao_export_jobs ORDER BY id")
    assert [j["status"] for j in fila] == ["FAILED", "PENDING"]


def test_planilha_interrompida_com_o_app_fechado(c: Copias) -> None:
    run = c.copiar()
    c.svc.export(run)
    with c.store.tx() as con:
        con.execute("UPDATE atribuicao_export_jobs SET status='RUNNING'")
    recuperar_interrompidos(c.store)
    assert c.svc.get_run(run)["export_status"] == "FAILED"
    assert c.svc.export(run)[1]["status"] == "processing"


# ------------------------------------------------------------------ excluir


@pytest.mark.parametrize("status", ["PENDING", "RUNNING"])
def test_na_fila_ou_rodando_nao_e_excluida(c: Copias, status: str) -> None:
    run = c.criar()
    with c.store.tx() as con:
        con.execute("UPDATE atribuicao_runs SET status=?", (status,))
    codigo, corpo = c.svc.delete(run)
    assert codigo == 409 and "Espere" in corpo["error"]
    assert c.run(run)["status"] == status


def test_excluir_apaga_o_resultado_e_a_planilha_e_nao_o_que_foi_gravado_na_base(c: Copias) -> None:
    run, outra = c.copiar(), c.copiar()
    for r in (run, outra):
        c.svc.export(r)
        process_pending_once(c.store, "atribuicao_export_jobs", c.svc.process_export)
    c.svc.export(run)
    planilha, fica = (Path(c.svc.download_info(r)["path"]) for r in (run, outra))
    assert c.svc.delete(run) == (200, {"success": True, "failedFiles": 0})

    assert (planilha.exists(), fica.exists()) == (False, True)
    assert c.svc.get_run(run) is None
    assert [x["cfop"] for x in c.bases.preview(c.contabil)["rows"]] == ["1101", "1556", None]
    with c.data.use() as con:
        assert not con.execute("SELECT 1 FROM information_schema.tables WHERE table_name=?",
                               (f"atribuicao_result_{run}",)).fetchone()
    for tabela, coluna in (("atribuicao_run_keys", "atribuicao_run_id"),
                           ("atribuicao_export_jobs", "atribuicao_run_id")):
        assert not c.store.query_all(f"SELECT 1 FROM {tabela} WHERE {coluna}=?", (run,))


def test_excluir_nao_apaga_arquivo_fora_da_pasta_do_app(c: Copias, tmp_path) -> None:  # type: ignore[no-untyped-def]
    run = c.copiar()
    fora = tmp_path / "meu.xlsx"
    fora.write_bytes(b"x")
    with c.store.tx() as con:
        con.execute("UPDATE atribuicao_runs SET arquivo_exportado=?", (str(fora),))
    assert c.svc.delete(run)[0] == 200
    assert fora.exists()


def test_excluida_enquanto_a_planilha_esperava_a_vez(c: Copias) -> None:
    run = c.copiar()
    c.svc.export(run)
    c.svc.delete(run)
    assert not process_pending_once(c.store, "atribuicao_export_jobs", c.svc.process_export)


# ------------------------------------------------------------------ a tela do resultado


def test_a_chave_continua_com_o_nome_que_tinha_quando_rodou(c: Copias) -> None:
    run = c.copiar("cfop")
    outra = c.criar("cfop")
    assert [k["nome"] for k in c.svc.get_run(run)["keys"]] == ["p"]
    c.keys.update_pair(c.par["id"], {"nome": "Pela nota"})
    assert [k["nome"] for k in c.svc.get_run(run)["keys"]] == ["p"]
    assert [k["nome"] for k in c.svc.get_run(outra)["keys"]] == ["Pela nota"]  # ainda vai rodar
    c.svc.delete(outra)
    c.keys.delete_pair(c.par["id"])
    assert [k["nome"] for k in c.svc.get_run(run)["keys"]] == ["p"]


def test_atribuicao_antiga_usa_o_nome_de_hoje_da_chave(c: Copias) -> None:
    run = c.copiar("cfop")
    c.sem_fotografia()
    assert [k["nome"] for k in c.svc.get_run(run)["keys"]] == ["p"]
    c.keys.delete_pair(c.par["id"])
    assert [k["nome"] for k in c.svc.get_run(run)["keys"]] == [None]


def _de_valores(c: Copias) -> int:
    """Uma fiscal com dinheiro escrito à brasileira, copiada para a contábil."""
    c.fiscal = c.base("FISCAL", [["Nota", "Total", "CFOP"], ["0001", "1.234,50", "1101"],
                                 ["2", "20", "50%_"], ["3", "s/ valor", "1556"]], nome="Livro B")
    with c.store.tx() as con:
        con.execute("UPDATE base_columns SET is_monetary=1 WHERE base_id=? AND sqlite_name='total'",
                    (c.fiscal,))
    return c.copiar("total", "cfop")


def test_o_resultado_diz_o_que_e_dinheiro_e_o_numero_de_cada_celula(c: Copias) -> None:
    run = _de_valores(c)
    r = c.svc.results(run)
    assert r["monetarias"] == ["total"]
    assert r["numeros"]["total"] == [1234.5, 20.0, None]
    c.bases.delete_base(c.fiscal)
    assert c.svc.results(run)["monetarias"] == ["total"]


@pytest.mark.parametrize(("busca", "linhas"), [
    ("1.234,50", [0]), ("1234,5", [0]),  # o valor, como quer que se escreva
    ("1556", [2]), ("0001", [0]),  # a chave guarda "1", sem os zeros
    ("%", [1]), ("_", [1]), ("0%_", [1]),  # não são curingas
    ("PELA nota", [0, 1, 2]), ("CHAVE_1", []),  # o nome da chave, e não o do app
    ("s/ VALOR", [2]), ("nada disso", []), ("  ", [0, 1, 2]),
])
def test_a_busca_acha_o_que_a_tela_mostra(c: Copias, busca: str, linhas: list[int]) -> None:
    c.keys.update_pair(c.par["id"], {"nome": "Pela Nota"})
    run = _de_valores(c)
    r = c.svc.results(run, search=busca)
    assert [x["dest_row_id"] for x in r["data"]] == linhas
    assert r["total"] == len(linhas)


def test_a_busca_por_numero_acha_a_linha_como_a_tela_a_conta(c: Copias) -> None:
    """A tela conta da linha 1. Só o número inteiro: "1" não traz a 10, a 11…"""
    muitas = [["Nota", "Cor"], *([f"N{x}", "azul"] for x in "abcdefghijkl")]
    c.fiscal, c.contabil = c.base("FISCAL", muitas), c.base("CONTABIL", muitas)
    run = c.copiar("cor")
    assert [x["dest_row_id"] for x in c.svc.results(run, search="1")["data"]] == [0]
    assert [x["dest_row_id"] for x in c.svc.results(run, search="12")["data"]] == [11]


def test_copia_nao_muda_conciliacao_feita_e_reler_traz_o_arquivo_de_volta(c: Copias) -> None:
    """O que a tela de nova atribuição promete antes de gravar na base."""
    antes = c.bases.preview(c.contabil)
    foto = {"base_a": {"tabela": c.store.query_one(
        "SELECT tabela_sqlite t FROM bases WHERE id=?", (c.contabil,))["t"]}, "base_b": None}
    with c.store.tx() as con:
        con.execute("INSERT INTO jobs_conciliacao (nome, status, fotografia) VALUES ('x','DONE',?)",
                    (json.dumps(foto),))
    c.copiar("cfop")
    assert c.bases.preview(c.contabil)["rows"] != antes["rows"]
    with c.data.ler() as con:
        colunas = [d[0] for d in con.execute(
            f'SELECT * FROM "{foto["base_a"]["tabela"]}" LIMIT 0').description]
    assert colunas == antes["columns"]
    c.ingerir(c.contabil)
    assert c.bases.preview(c.contabil)["rows"] == antes["rows"]


# ------------------------------------------------------------------ criar com o que a tela mostrou

NOTA = {"contabil": ["nota"], "fiscal": ["nota"]}


def _mudar_chave(c: Copias, contabil: str, fiscal: str) -> None:
    c.keys.update_key(c.par["contabil_key_id"], {"columns": [contabil]})
    c.keys.update_key(c.par["fiscal_key_id"], {"columns": [fiscal]})


def _com_chave(c: Copias, colunas: dict[str, list[str]] = NOTA) -> dict[str, Any]:
    return {"keysPairs": [{"keysPairId": c.par["id"], "colunas": colunas}]}


def _quantas(c: Copias) -> int:
    return int(c.svc.list_runs()["total"])


def test_chave_que_mudou_desde_que_a_tela_a_mostrou_nao_cria(c: Copias) -> None:
    _mudar_chave(c, "valor", "cfop")
    with pytest.raises(atribuicoes.Recusada) as e:
        c.criar("cfop", **_com_chave(c))
    assert e.value.dados == {"codigo": "CHAVES_MUDARAM", "chaves": [
        {"id": c.par["id"], "nome": "p", "colunas": {"contabil": ["valor"], "fiscal": ["cfop"]}}]}
    assert str(e.value) == 'A chave "p" mudou em Regras. Confira e copie de novo.'
    assert _quantas(c) == 0
    c.criar("cfop")  # quem não manda as colunas fica como antes


def test_chave_excluida_desde_que_a_tela_a_mostrou_nao_cria(c: Copias) -> None:
    c.keys.delete_pair(c.par["id"])
    with pytest.raises(atribuicoes.Recusada) as e:
        c.criar("cfop", **_com_chave(c))
    assert e.value.dados["chaves"] == [{"id": c.par["id"], "nome": None, "colunas": None}]
    assert "foi excluída" in str(e.value)
    assert _quantas(c) == 0


def test_roda_com_as_colunas_da_chave_que_a_tela_mostrou(c: Copias) -> None:
    """Entre a criação e a rodada a chave pode mudar em outra janela."""
    run = c.criar("cfop", **_com_chave(c))
    _mudar_chave(c, "valor", "cfop")
    c.svc.start_run(run)
    c.processar()
    assert [x["cfop"] for x in c.svc.results(run)["data"]] == ["1101", "1556"]


def test_corrigir_a_chave_nao_salva_a_que_ja_foi_criada_e_o_erro_diz(c: Copias) -> None:
    run = c.criar("cfop", **_com_chave(c))
    c.reler(c.contabil, [["Documento", "Valor"], ["1", 10]])
    assert _erro(c, run).endswith("usa. Corrija a chave, em Regras, e faça outra cópia.")


def test_coluna_que_a_base_relida_nao_tem_mais_nao_cria(c: Copias) -> None:
    c.reler(c.fiscal, [["Nota", "CFOP"], ["1", "1101"]])
    with pytest.raises(atribuicoes.Recusada) as e:
        c.criar("situa__o", "cfop")
    assert e.value.dados == {"codigo": "COLUNAS_SUMIRAM", "base": c.fiscal, "colunas": ["situa__o"]}
    assert 'A base "Livro" não tem mais' in str(e.value)
    c.reler(c.contabil, [["Documento"], ["1"]])
    with pytest.raises(atribuicoes.Recusada) as e:
        c.criar("cfop", **_com_chave(c))
    assert e.value.dados == {"codigo": "COLUNAS_SUMIRAM", "base": c.contabil, "colunas": ["nota"]}
    assert _quantas(c) == 0


@pytest.mark.parametrize("status", ["PENDING", "RUNNING"])
@pytest.mark.parametrize("lado", ["fiscal", "contabil"])
def test_base_que_passou_a_ser_lida_de_novo_nao_cria_ate_terminar(
    c: Copias, lado: str, status: str
) -> None:
    base = getattr(c, lado)
    c.bases.enqueue_ingest(base, reler=True)
    with c.store.tx() as con:
        con.execute("UPDATE ingest_jobs SET status=? WHERE status='PENDING'", (status,))
    with pytest.raises(atribuicoes.Recusada) as e:
        c.criar("cfop", **_com_chave(c))
    nome = {"fiscal": "Livro", "contabil": "Razão"}[lado]
    assert str(e.value) == f'A base "{nome}" está sendo lida de novo. Espere terminar, confira e copie de novo.'
    assert e.value.dados == {"codigo": "BASE_SENDO_LIDA", "base": base}
    assert _quantas(c) == 0
    with c.store.tx() as con:
        con.execute("UPDATE ingest_jobs SET status='PENDING' WHERE status='RUNNING'")
    c.ingerir(base)
    assert c.criar("cfop", **_com_chave(c))


def test_a_coluna_que_falta_aparece_pelo_titulo_que_outra_base_lhe_da(c: Copias) -> None:
    c.base("FISCAL", LIVRO)
    c.reler(c.fiscal, [["Nota", "CFOP"], ["1", "1101"]])
    with pytest.raises(atribuicoes.Recusada, match="não tem mais esta coluna: Situação"):
        c.criar("situa__o")


def _de_todo_tipo(c: Copias, tipo: str) -> int:
    """Uma base com cada tipo de coluna em que a lista dela e a tabela podem diferir."""
    base = c.base(tipo, [["Nota", "Valor", "Multa"], ["1", "10", "1"], ["2", "20", "2"]])
    c.bases.definir_coluna_valor(base, "valor")
    c.bases.definir_coluna_valor(base, "multa")  # ABS e Inverter de Valor saem da lista
    colunas_valor.criar_manual(c.store, c.data, base, "nota", "ABS")
    colunas_valor.criar_manual(c.store, c.data, base, "nota", "INVERTER")
    outra = c.base("FISCAL" if tipo == "CONTABIL" else "CONTABIL", LIVRO)
    c.copiar("cfop", baseOrigemId=outra, baseDestinoId=base)
    with c.store.tx() as con:  # na lista e não na tabela
        con.execute("INSERT INTO base_columns (base_id, col_index, excel_name, sqlite_name) "
                    "VALUES (?, 99, 'Sumida', 'sumida')", (base,))
    return base


@pytest.mark.parametrize(("tipo", "inverter"), [("CONTABIL", "inverter_a_"), ("FISCAL", "inverter_")])
def test_o_que_a_tela_diz_que_serve_o_app_aceita(c: Copias, tipo: str, inverter: str) -> None:
    """A tela olha as colunas da tabela, que pode ter outras além das da lista, e vice-versa."""
    base = _de_todo_tipo(c, tipo)
    if tipo == "CONTABIL":
        c.contabil = base
    else:
        c.fiscal = base
    tela = c.bases.preview(base)
    listadas = {x["sqlite_name"] for x in tela["colunas"]}
    assert set(tela["columns"]) - listadas == {"abs_valor", f"{inverter}valor"}
    assert listadas - set(tela["columns"]) == {"sumida"}
    assert {"nota", "abs_multa", f"{inverter}multa", "abs_nota", "inverter_nota", "cfop"} <= listadas

    fora = {"CONTABIL": "fiscal", "FISCAL": "contabil"}[tipo]
    for coluna in [*tela["columns"], "sumida"]:
        chave = {"contabil": [coluna], "fiscal": [coluna], fora: ["nota"]}
        _mudar_chave(c, chave["contabil"][0], chave["fiscal"][0])
        pedidos = [{"colunas": ["nota"], **_com_chave(c, chave)}]
        if tipo == "FISCAL":
            pedidos.append({"colunas": [coluna]})
        else:  # a contábil também pode ser a origem
            pedidos.append({"colunas": [coluna], "baseOrigemId": base, "baseDestinoId": c.fiscal})
        for pedido in pedidos:
            colunas = pedido.pop("colunas")
            if coluna in tela["columns"]:
                assert c.criar(*colunas, **pedido)
            else:
                with pytest.raises(atribuicoes.Recusada) as e:
                    c.criar(*colunas, **pedido)
                assert e.value.dados["colunas"] == ["sumida"]


def test_chave_pela_abs_da_coluna_de_valor_de_antes_copia(c: Copias) -> None:
    c.contabil = _de_todo_tipo(c, "CONTABIL")
    c.fiscal = c.base("FISCAL", [["Total", "Situação"], ["10", "Normal"], ["20", "Cancelada"]])
    c.bases.definir_coluna_valor(c.fiscal, "total")
    _mudar_chave(c, "abs_valor", "total")
    c.copiar("situa__o", **_com_chave(c, {"contabil": ["abs_valor"], "fiscal": ["total"]}))
    assert [x["situa__o"] for x in c.bases.preview(c.contabil)["rows"]] == ["Normal", "Cancelada"]


def test_o_mesmo_envio_de_novo_devolve_a_que_ja_existe(c: Copias) -> None:
    """A resposta da primeira pode ter se perdido."""
    run = c.criar("cfop", identificador="a1")
    c.keys.update_key(c.par["contabil_key_id"], {"columns": ["valor"]})
    assert c.criar("cfop", identificador="a1", **_com_chave(c)) == run
    assert c.criar("cfop", identificador="b2") != run
    assert c.criar("cfop") != c.criar("cfop")
    assert _quantas(c) == 4


# ------------------------------------------------------------------ o que a tela diz


def test_letra_da_coluna_como_na_planilha(c: Copias) -> None:
    """`col_index` conta da zero, a partir da primeira coluna lida."""
    linhas = [["x", "Nota", "Valor", "CFOP", "Valor"], ["x", "1", "10", "1101", "11"]]
    base = c.base("FISCAL", linhas, header_coluna_inicial=2)
    assert [(x["excel_name"], x["letra"]) for x in c.bases.get_columns(base)] == [
        ("Nota", "B"), ("Valor", "C"), ("CFOP", "D"), ("Valor", "E")]
    c.bases.definir_coluna_valor(base, "valor")
    assert [x["letra"] for x in c.bases.get_columns(base) if x["derivada"]] == [None, None]


def test_coluna_que_o_app_criou_nao_tem_letra(c: Copias) -> None:
    """A planilha não a tem, mesmo com um título igual ao nome interno, como o de "cfop"."""
    base = c.base("CONTABIL", [["nota", "Valor"], ["1", "10"]])
    colunas_valor.criar_manual(c.store, c.data, base, "valor", "ABS")
    c.copiar("cfop", baseDestinoId=base)
    assert [(x["sqlite_name"], x["letra"]) for x in c.bases.get_columns(base)] == [
        ("nota", "A"), ("valor", "B"), ("abs_valor", None), ("cfop", None)]


def test_coluna_criada_pela_versao_antiga_perde_a_letra_so_quando_e_certo(c: Copias) -> None:
    """Ao ler, as colunas são gravadas em sequência: a que foge dela entrou depois, e é do app."""
    planilha = [["Valor", "abs_valor"], ["-1", "1"]]
    certa, duvida = c.base("CONTABIL", RAZAO), c.base("CONTABIL", RAZAO)
    c.base("CONTABIL", planilha)
    colunas_valor.criar_manual(c.store, c.data, certa, "valor", "ABS")
    c.copiar("cfop", baseDestinoId=certa)
    ultima = c.base("CONTABIL", planilha)  # exportada pelo app e importada: a planilha a tem
    colunas_valor.criar_manual(c.store, c.data, ultima, "valor", "INVERTER")
    with c.store.tx() as con:
        con.execute("UPDATE base_columns SET do_app=0")
    c.store.bootstrap()

    def letras(base: int) -> list[str | None]:
        return [x["letra"] for x in c.bases.get_columns(base)]

    assert letras(certa) == ["A", "B", None, None]
    assert letras(duvida) == ["A", "B"]
    # Nada foi gravado entre a leitura e a cópia: não dá para saber, e fica como está.
    assert letras(ultima) == ["A", "B", "C"]


def test_copiadas_de_mesmo_titulo_dizem_a_coluna_da_planilha(c: Copias) -> None:
    c.fiscal = c.base("FISCAL", [["Nota", "Valor", "CFOP", "Valor"], ["1", "10", "1101", "11"]])
    run = c.copiar("valor", "valor_2", "cfop")
    assert c.titulos(run) == ["Valor, coluna B", "Valor, coluna D", "CFOP"]
    c.bases.delete_base(c.fiscal)
    assert c.titulos(run) == ["Valor, coluna B", "Valor, coluna D", "CFOP"]


@pytest.mark.parametrize(("busca", "linhas"), [
    ("03/05/2024", [0]), ("03/05", [0, 1]), ("05/2024", [0]), ("2024-05-03", [0]),
    ("04/05/2023 10:30", [2]), ("2023-05-04 10:30", [2]), ("00:00", [1]),  # como está guardado
    ("1.034,00", [0]), ("1.034", [0, 2]), ("1034", [0, 2]), ("1034,00", [0]), ("20,00", [1]),
    ("\u22121.034.567,80", [2]), ("-1.034.567,8", [2]), ("0,00", [1, 3]),
])
def test_a_busca_acha_data_e_dinheiro_como_a_tela_escreve(
    c: Copias, busca: str, linhas: list[int]
) -> None:
    quatro = [[x] for x in "abcd"]
    c.contabil = c.base("CONTABIL", [["Nota"], *quatro])
    c.fiscal = c.base("FISCAL", [["Nota", "Emissão", "Total"], [
        "a", "2024-05-03", "1034"], ["b", "2022-05-03 00:00:00", "20"],
        ["c", "2023-05-04 10:30:00", "-1034567.8"], ["d", "s/ data", "0"]])
    with c.store.tx() as con:
        con.execute("UPDATE base_columns SET is_monetary=1 WHERE base_id=? AND sqlite_name='total'",
                    (c.fiscal,))
    run = c.copiar("emiss_o", "total")
    assert [x["dest_row_id"] for x in c.svc.results(run, search=busca)["data"]] == linhas


def _achadas(c: Copias, valores: list[str], *buscas: str, dinheiro: bool = False) -> list[list[int]]:
    """As linhas que cada busca acha numa cópia da coluna `x`, com um valor em cada."""
    letras = "abcdefghijkl"[:len(valores)]
    c.contabil = c.base("CONTABIL", [["Nota"], *([x] for x in letras)])
    c.fiscal = c.base("FISCAL", [["Nota", "X"], *([a, b] for a, b in zip(letras, valores))])
    with c.store.tx() as con:
        con.execute("UPDATE base_columns SET is_monetary=? WHERE base_id=? AND sqlite_name='x'",
                    (int(dinheiro), c.fiscal))
    run = c.copiar("x")
    return [[x["dest_row_id"] for x in c.svc.results(run, search=b)["data"]] for b in buscas]


def test_a_busca_acha_o_sinal_de_menos_como_esta_guardado(c: Copias) -> None:
    guardados = ["A \u2212 B1", "A - B1", "\u22125,00"]
    assert _achadas(c, guardados, "A \u2212 B1", "A - B1", "\u22125") == [[0, 1], [1], [2]]


def test_a_busca_arredonda_como_a_tela(c: Copias) -> None:
    """O navegador sobe a metade, contada no número como ele se escreve: 1.005 é "1,01"."""
    valores = ["0.125", "-0.125", "1.005", "1234.625", "2.675", "-0.005", "0.004"]
    assert _achadas(c, valores, "0,13", "0,12", "1,01", "1.234,63", "2,68", "-0,01", "0,00",
                    dinheiro=True) == [[0, 1], [], [2], [3], [4], [5], [6]]


@pytest.mark.parametrize("busca", [
    "3", "03", "03/", "/05", "05/2024", "4 1", "2024 10:3", "10:30", "2024 10:30:07",
    ".", ",", "-", "1.", ".0", ".034", "4,5", ",5", ",50", "034", "-1", "-1.0", "1.034.567,80", "7,8",
    "2.034.", "999", "s/ d", "s/", "/", "x 1",
])
def test_a_busca_so_deixa_de_olhar_como_a_tela_escreve_quando_nao_ha_o_que_achar(
    c: Copias, busca: str
) -> None:
    na_tela = {"2024-05-03": "03/05/2024", "2024-05-03 10:30:07": "03/05/2024 10:30:07",
               "1034.5": "1.034,50", "-1034567.8": "-1.034.567,80", "2034999": "2.034.999,00",
               "s/ data": "s/ data", "x 12": "x 12"}
    esperadas = [i for i, par in enumerate(na_tela.items()) if any(busca in t for t in par)]
    linha = [int(busca) - 1] if busca.isdecimal() and int(busca) <= len(na_tela) else []
    assert _achadas(c, list(na_tela), busca, dinheiro=True) == [sorted({*esperadas, *linha})]


def test_a_busca_acha_a_linha_com_ponto_de_milhar(c: Copias) -> None:
    muitas = [["Nota", "Cor"], *([f"N{'x' * (n % 7)}{chr(65 + n % 26)}{chr(65 + n // 26 % 26)}"
                                  f"{chr(65 + n // 676)}", "azul"] for n in range(1100))]
    c.fiscal, c.contabil = c.base("FISCAL", muitas), c.base("CONTABIL", muitas)
    run = c.copiar("cor")
    for busca in ("1.034", "1034"):
        assert [x["dest_row_id"] for x in c.svc.results(run, search=busca)["data"]] == [1033]


def test_diz_as_colunas_que_a_base_ganhou(c: Copias) -> None:
    """Mesmo sem nenhum par, a cópia que grava cria as colunas, vazias."""
    c.contabil = c.base("CONTABIL", [["Nota", "CFOP"], ["9", "x"]])
    gravou = c.copiar("cfop", "situa__o")
    assert c.run(gravou)["linhas"] == 0
    assert c.svc.get_run(gravou)["colunas_criadas"] == ["situa__o"]
    assert "situa__o" in c.bases.preview(c.contabil)["columns"]
    assert c.svc.get_run(c.copiar("cfop", updateOriginalBase=False))["colunas_criadas"] == []
    c.sem_fotografia()
    assert c.svc.get_run(gravou)["colunas_criadas"] is None  # de antes: não se sabe


# ------------------------------------------------------------------ a base sem os dados dela


@pytest.mark.parametrize("lado", ["origem", "destino"])
def test_base_sem_a_tabela_diz_para_ler_de_novo(c: Copias, lado: str) -> None:
    run = c.criar()
    base, nome = {"origem": (c.fiscal, "Livro"), "destino": (c.contabil, "Razão")}[lado]
    tabela = c.store.query_one("SELECT tabela_sqlite t FROM bases WHERE id=?", (base,))["t"]
    with c.data.use() as con:
        con.execute(f'DROP TABLE "{tabela}"')
    c.svc.start_run(run)
    c.processar()
    r = c.run(run)
    assert r["status"] == "FAILED"
    assert r["erro"] == (f'Os dados da base "{nome}" não estão mais no app. Leia a base de novo, em '
                         "Bases, e tente outra vez.")
