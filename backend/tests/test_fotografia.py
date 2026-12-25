"""Um job feito não muda quando a base ou a configuração mudam depois."""

from __future__ import annotations

import pytest
from cenario import Cenario

from altool.services import versoes
from altool.services.jobs import INTERROMPIDO, recuperar_interrompidos

CAB = ["Nota", "Valor"]


def _tabelas(c: Cenario, base_id: int) -> set[str]:
    with c.data.use() as con:
        return set(versoes._tabelas(con, base_id))


@pytest.fixture
def feito(tmp_path, monkeypatch):  # type: ignore[no-untyped-def]
    monkeypatch.setenv("EXPORT_DIR", str(tmp_path / "exports"))
    c = Cenario(tmp_path)
    a = c.base("CONTABIL", [CAB, [1, 10], [2, 20.5]])
    b = c.base("FISCAL", [CAB, [1, 10], [2, 20], [3, 30]])
    job = c.conciliar(a, b, chaves=[(["nota"], ["nota"])], valor=("valor", "valor"), limite=1.0)
    return c, a, b, job, c.exportar(job)


def _trocar_arquivo(c: Cenario, base_id: int, linhas: list[list]) -> None:
    with c.store.tx() as con:
        con.execute("UPDATE bases SET arquivo_caminho=? WHERE id=?", (str(c.arquivo(linhas)), base_id))
    c.ingerir(base_id)


def test_reimportar_nao_altera_export_antigo(feito) -> None:  # type: ignore[no-untyped-def]
    c, a, _b, job, antes = feito
    _trocar_arquivo(c, a, [CAB, [2, 20.5], [1, 10], [9, 9]])
    assert _tabelas(c, a) == {f"base_{a}_v1", f"base_{a}_v2"}
    assert c.exportar(job) == antes


def test_trocar_configuracao_nao_altera_export_antigo(feito) -> None:  # type: ignore[no-untyped-def]
    c, _a, _b, job, antes = feito
    outra = c.base("CONTABIL", [CAB, [7, 1], [8, 2]])
    with c.store.tx() as con:
        con.execute("UPDATE configs_conciliacao SET base_contabil_id=?, limite_diferenca_imaterial=0", (outra,))
    assert c.exportar(job) == antes


def test_excluir_a_base_nao_altera_export_antigo(feito) -> None:  # type: ignore[no-untyped-def]
    c, a, _b, job, antes = feito
    c.bases.delete_base(a)
    assert c.exportar(job) == antes
    c.concil.delete(job)
    assert _tabelas(c, a) == set()


def test_formato_monetario_ainda_pode_ser_corrigido(feito) -> None:  # type: ignore[no-untyped-def]
    c, a, _b, job, _antes = feito
    c.marcar_monetaria(a, "valor")
    assert c.exportar(job)["Base_A.xlsx"][2][1] == 20.5


def test_versao_sem_uso_e_apagada(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    a = c.base("CONTABIL", [CAB, [1, 10]])
    c.ingerir(a)
    assert _tabelas(c, a) == {f"base_{a}_v2"}


def test_excluir_job_libera_versao(feito) -> None:  # type: ignore[no-untyped-def]
    c, a, _b, job, _antes = feito
    c.ingerir(a)
    c.concil.delete(job)
    assert _tabelas(c, a) == {f"base_{a}_v2"}


def test_falha_na_importacao_mantem_a_versao_atual(feito) -> None:  # type: ignore[no-untyped-def]
    c, a, _b, _job, _antes = feito
    with pytest.raises(AssertionError, match="Nenhuma coluna"):
        _trocar_arquivo(c, a, [[None], ["x"]])
    assert c.bases.get_base(a)["tabela_sqlite"] == f"base_{a}_v1"
    assert c.bases.get_base(a)["rowCount"] == 2


def test_alterar_a_base_em_uso_copia_antes(feito) -> None:  # type: ignore[no-untyped-def]
    c, a, _b, job, antes = feito
    with c.data.use() as con:
        with versoes.alterar(c.store, con, a) as nova:
            con.execute(f"UPDATE \"{nova}\" SET valor = '999'")
        with c.store.tx() as tx:
            versoes.mudou(tx, a, nova)
        with versoes.alterar(c.store, con, a) as outra:
            assert nova == f"base_{a}_v2" == outra
    assert c.exportar(job) == antes


def test_job_antigo_sem_fotografia_avisa(feito) -> None:  # type: ignore[no-untyped-def]
    c, _a, _b, job, antes = feito
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET fotografia=NULL")
    assert c.exportar(job) == antes
    assert [x["codigo"] for x in c.avisos(job)] == ["JOB_SEM_FOTOGRAFIA"]


def test_a_api_nao_devolve_a_fotografia(feito) -> None:  # type: ignore[no-untyped-def]
    c, *_, job, _antes = feito
    assert "fotografia" not in c.concil.get_with_metrics(job)["job"]
    assert "fotografia" not in c.concil.list_jobs()["data"][0]


def test_running_vira_failed_ao_abrir(feito) -> None:  # type: ignore[no-untyped-def]
    c, a, *_ = feito
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET status='RUNNING', export_status='EXPORT_BUILT_A'")
        con.execute("INSERT INTO ingest_jobs (base_id, status) VALUES (?, 'PENDING')", (a,))
    assert recuperar_interrompidos(c.store) == 1
    job = c.store.query_one("SELECT * FROM jobs_conciliacao")
    assert (job["status"], job["erro"], job["export_status"]) == ("FAILED", INTERROMPIDO, "FAILED")
    assert c.store.query_one("SELECT status FROM ingest_jobs ORDER BY id DESC")["status"] == "PENDING"
