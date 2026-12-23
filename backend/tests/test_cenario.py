"""O próprio montador de cenários."""

from __future__ import annotations

import pytest
from cenario import Cenario


def test_cenario_minimo(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    a = c.base("CONTABIL", [["Nota", "Valor"], [1, 10]])
    b = c.base("FISCAL", [["Nota", "Valor"], [1, 10]])
    job = c.conciliar(a, b, chaves=[(["nota"], ["nota"])], valor=("valor", "valor"))
    assert [x["status"] for x in c.linhas(job)] == ["01_Conciliado", "01_Conciliado"]


def test_job_que_falha_mostra_o_erro(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    a = c.base("CONTABIL", [["Nota", "Valor"], [1, 10]])
    with pytest.raises(AssertionError, match="ingest_jobs: "):
        c.base("FISCAL", [], ext="txt", texto="")
    with pytest.raises(ValueError, match="nao_existe"):
        c.conciliar(a, a, chaves=[(["nao_existe"], ["nota"])], valor=("valor", "valor"))
