"""Coluna de valor da base: `ABS` e `Inverter` criadas pelo app, sem ação do usuário."""

from __future__ import annotations

import json
from typing import Any

import pytest
from cenario import Cenario
from fastapi.testclient import TestClient

from altool.api.app import create_app
from altool.services.atribuicoes import AtribuicaoService
from altool.services.jobs import process_pending_once
from altool.services.keys import KeysService

CAB = ["Nota", "Valor"]


@pytest.fixture
def c(tmp_path, monkeypatch) -> Cenario:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("EXPORT_DIR", str(tmp_path / "exports"))
    return Cenario(tmp_path)


def _colunas(c: Cenario, base_id: int) -> dict[str, dict[str, Any]]:
    """{título: coluna} do que a tela lista."""
    return {x["excel_name"]: x for x in c.bases.get_columns(base_id)}


def _valores(c: Cenario, base_id: int, titulo: str) -> list[Any]:
    nome = _colunas(c, base_id)[titulo]["sqlite_name"]
    tabela = c.bases.get_base(base_id)["tabela_sqlite"]
    with c.data.use() as con:
        return [r[0] for r in con.execute(f'SELECT "{nome}" FROM "{tabela}" ORDER BY rowid').fetchall()]


# --------------------------------------------------------------- criar as colunas


def test_cria_abs_e_inverter_na_base_a(c: Cenario) -> None:
    a = c.base("CONTABIL", [CAB, [1, "-45,96"], [2, "1.234,50"], [3, None], [4, 0]])
    base = c.bases.definir_coluna_valor(a, "valor")
    assert base["coluna_valor"] == "valor"
    assert _valores(c, a, "ABS") == ["45.96", "1234.5", None, "0.0"]
    assert _valores(c, a, "Inverter") == ["-45.96", "1234.5", None, "0.0"]


def test_inverter_na_base_b_troca_o_sinal(c: Cenario) -> None:
    b = c.base("FISCAL", [CAB, [1, "-45,96"], [2, "1.234,50"], [3, None], [4, 0]])
    c.bases.definir_coluna_valor(b, "valor")
    assert _valores(c, b, "ABS") == ["45.96", "1234.5", None, "0.0"]
    assert _valores(c, b, "Inverter") == ["45.96", "-1234.5", None, "0.0"]


def test_colunas_ficam_monetarias(c: Cenario) -> None:
    a = c.base("CONTABIL", [CAB, [1, 10.5]])
    c.bases.definir_coluna_valor(a, "valor")
    assert {t: x["is_monetary"] for t, x in _colunas(c, a).items()} == {
        "Nota": 0, "Valor": 1, "ABS": 1, "Inverter": 1}


def test_valor_ilegivel_continua_visivel(c: Cenario) -> None:
    """Vazio contaria como zero ao conciliar pela ABS; o texto original gera aviso."""
    a = c.base("CONTABIL", [CAB, [1, "abc"], [2, 10]])
    c.bases.definir_coluna_valor(a, "valor")
    assert _valores(c, a, "ABS") == ["abc", "10.0"]


def test_definir_de_novo_nao_duplica(c: Cenario) -> None:
    a = c.base("CONTABIL", [CAB, [1, 10]])
    for _ in range(2):
        c.bases.definir_coluna_valor(a, "valor")
    assert list(_colunas(c, a)) == ["Nota", "Valor", "ABS", "Inverter"]


def test_trocar_coluna_de_valor_recalcula(c: Cenario) -> None:
    a = c.base("CONTABIL", [["Nota", "Valor", "ICMS"], [1, -10, -2]])
    c.bases.definir_coluna_valor(a, "valor")
    c.bases.definir_coluna_valor(a, "icms")
    assert list(_colunas(c, a)) == ["Nota", "Valor", "ICMS", "ABS", "Inverter"]
    assert _valores(c, a, "ABS") == ["2.0"]
    c.bases.definir_coluna_valor(a, "valor")
    assert _valores(c, a, "ABS") == ["10.0"]


def test_nome_ja_usado(c: Cenario) -> None:
    a = c.base("CONTABIL", [["Valor", "ABS", "inverter "], [-10, "do Excel", "também"]])
    c.bases.definir_coluna_valor(a, "valor")
    assert _valores(c, a, "ABS") == ["do Excel"]
    assert _valores(c, a, "ABS (AL-Tool)") == ["10.0"]
    assert _valores(c, a, "Inverter (AL-Tool)") == ["-10.0"]


def test_nome_interno_ja_usado(c: Cenario) -> None:
    a = c.base("CONTABIL", [["Valor", "ABS Valor"], [-10, "do Excel"]])
    c.bases.definir_coluna_valor(a, "valor")
    assert _valores(c, a, "ABS Valor") == ["do Excel"]
    assert _valores(c, a, "ABS") == ["10.0"]


def test_colunas_manuais_nao_mudam(c: Cenario) -> None:
    """A `INVERTER` manual troca o sinal também na Base A, e pode estar em uso."""
    a = c.base("CONTABIL", [CAB, [1, -10]])
    c.bases.create_derived(a, "valor", "INVERTER")
    c.bases.definir_coluna_valor(a, "valor")
    assert _valores(c, a, "inverter_valor") == ["10.0"]
    assert _valores(c, a, "Inverter") == ["-10.0"]
    c.bases.create_derived(a, "valor", "INVERTER")
    assert _valores(c, a, "Inverter") == ["-10.0"]


def test_a_copia_em_segundo_plano_diz_a_coluna_que_fez(c: Cenario, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """A tela leva a pessoa até a coluna nova, e o nome depende do que já existe na planilha."""
    monkeypatch.setattr("altool.services.bases._DERIVED_SYNC_MAX", 0)
    a = c.base("CONTABIL", [["Valor", "ABS Valor"], [-10, "do Excel"]])

    def copiar(coluna: str) -> tuple[str, str | None]:
        assert c.bases.create_derived(a, coluna, "ABS")["background"] is True
        process_pending_once(c.store, "derived_column_jobs", c.bases.process_derived)
        job = c.bases.list_derived_jobs(a)[0]
        return job["status"], job["target_column"]

    assert copiar("valor") == ("DONE", "abs_valor_2")
    assert _valores(c, a, "abs_valor_2") == ["10.0"]
    # De novo, a cópia é a mesma.
    assert copiar("valor") == ("DONE", "abs_valor_2")
    assert list(_colunas(c, a)) == ["Valor", "ABS Valor", "abs_valor_2"]
    assert copiar("sumiu") == ("FAILED", None)


def test_coluna_inexistente(c: Cenario) -> None:
    a = c.base("CONTABIL", [CAB, [1, 10]])
    with pytest.raises(ValueError, match="sumiu"):
        c.bases.definir_coluna_valor(a, "sumiu")


# ------------------------------------------------------------------------ sugestão


def test_sugestoes(c: Cenario) -> None:
    a = c.base("CONTABIL", [
        ["Nota", "Alíquota", "Data", "Valor do ICMS", "Texto", "Quase"],
        *[[i, 17.5, "2025-01-02", "1.234,56", "x", "abc" if i < 5 else "1,5"] for i in range(20)]])
    assert c.bases.sugerir_colunas_valor(a) == ["valor_do_icms", "al_quota"]
    c.bases.definir_coluna_valor(a, "valor_do_icms")
    assert c.bases.sugerir_colunas_valor(a) == ["valor_do_icms", "al_quota"]


# ------------------------------------------------------------------ aplicar sempre


def test_importar_com_base_de_referencia(c: Cenario) -> None:
    jan = c.base("CONTABIL", [CAB, [1, -10]])
    c.bases.definir_coluna_valor(jan, "valor")
    fev = c.base("CONTABIL", [CAB, [1, -20]], reference_base_id=jan)
    assert c.bases.get_base(fev)["coluna_valor"] == "valor"
    assert _valores(c, fev, "ABS") == ["20.0"]


def test_referencia_com_coluna_que_nao_existe_avisa(c: Cenario) -> None:
    jan = c.base("CONTABIL", [CAB, [1, -10]])
    c.bases.definir_coluna_valor(jan, "valor")
    fev = c.base("CONTABIL", [["Nota", "Montante"], [1, -20]], reference_base_id=jan)
    assert c.bases.get_base(fev)["coluna_valor"] is None
    assert "COLUNA_VALOR_AUSENTE" in {a["codigo"] for a in c.avisos(fev, "base")}
    # Escolhida outra, ele deixa de valer; os da leitura continuam.
    c.bases.definir_coluna_valor(fev, "montante")
    assert {a["codigo"] for a in c.avisos(fev, "base")} == {"LINHAS_LIDAS"}


def _dinheiro(c: Cenario, base_id: int) -> dict[str, int]:
    """{nome interno: marca}, com as que o app criou."""
    return {x["sqlite_name"]: x["is_monetary"] for x in c.bases.get_columns(base_id)}


def _modelo(c: Cenario) -> int:
    """Com a coluna de valor e mais duas de dinheiro."""
    jan = c.base("CONTABIL", [["Nota", "Valor", "ICMS", "Desconto"], [1, -10, 2, 3]])
    c.bases.definir_coluna_valor(jan, "valor")
    c.marcar_monetaria(jan, "icms", "desconto")
    return jan


def test_a_base_nova_recebe_as_marcas_de_dinheiro_da_referencia(c: Cenario) -> None:
    fev = c.base("CONTABIL", [["Desconto", "Frete", "Nota", "ICMS", "Valor"], [3, 4, 1, 2, -20]],
                 reference_base_id=_modelo(c))
    assert _dinheiro(c, fev) == {"desconto": 1, "frete": 0, "nota": 0, "icms": 1, "valor": 1,
                                 "abs_valor": 1, "inverter_a_valor": 1}


def test_as_marcas_vao_pelo_titulo_a_todas_que_o_tem(c: Cenario) -> None:
    """Pelo nome interno, "ICMS" repetido marcaria só a primeira, e "Icms" iria por engano."""
    fev = c.base("CONTABIL", [["ICMS", "Nota", "ICMS", "Desconto (R$)"], [2, 1, 2, 3]],
                 reference_base_id=_modelo(c))
    assert _dinheiro(c, fev) == {"icms": 1, "nota": 0, "icms_2": 1, "desconto__r__": 0}
    mar = c.base("CONTABIL", [["Icms", "Nota"], [2, 1]], reference_base_id=_modelo(c))
    assert _dinheiro(c, mar) == {"icms": 0, "nota": 0}


@pytest.mark.parametrize("como", ["na leitura", "na tela da base"])
def test_as_colunas_do_app_nao_marcam_as_da_planilha(c: Cenario, como: str) -> None:
    """O "ABS" da referência é do app; o da planilha nova é outra coisa, que só tem o mesmo título."""
    jan = _modelo(c)
    linhas = [["Nota", "ICMS", "ABS"], [1, 2, "freio"]]
    if como == "na leitura":
        fev = c.base("CONTABIL", linhas, reference_base_id=jan)
    else:
        fev = c.base("CONTABIL", linhas)
        r = c.bases.reuse_monetary(jan, {"targetBaseIds": [fev], "matchBy": "excel_name"})
        assert r["details"] == [{"baseId": fev, "updated": 1}]
    assert _dinheiro(c, fev) == {"nota": 0, "icms": 1, "abs": 0}


def test_a_copia_do_app_que_a_pessoa_desmarcou_nao_volta_pelo_titulo(c: Cenario) -> None:
    """O "ABS" da referência veio da planilha dela, e o daqui é do app."""
    jan = c.base("CONTABIL", [["Nota", "ABS"], [1, 2]])
    c.marcar_monetaria(jan, "abs")
    fev = c.base("CONTABIL", [CAB, [1, -20]])
    c.bases.definir_coluna_valor(fev, "valor")
    c.bases.patch_column(fev, _colunas(c, fev)["ABS"]["id"], False)
    c.bases.reuse_monetary(jan, {"targetBaseIds": [fev], "matchBy": "excel_name"})
    assert _dinheiro(c, fev) == {"nota": 0, "valor": 1, "abs_valor": 0, "inverter_a_valor": 1}


@pytest.mark.parametrize("caso", ["excluída", "nunca lida", "sem marcas"])
def test_referencia_que_nao_tem_o_que_dar_nao_impede_a_leitura(c: Cenario, caso: str) -> None:
    if caso == "nunca lida":
        [nova] = c.bases.create_bases([{"tipo": "CONTABIL", "arquivo_caminho": "x.csv"}])
        jan = nova["id"]
    else:
        jan = _modelo(c) if caso == "excluída" else c.base("CONTABIL", [CAB, [1, -10]])
    if caso == "excluída":
        c.bases.delete_base(jan)
    fev = c.base("CONTABIL", [CAB, [1, -20]], reference_base_id=jan)
    assert _dinheiro(c, fev) == {"nota": 0, "valor": 0}
    assert {a["codigo"] for a in c.avisos(fev, "base")} == {"LINHAS_LIDAS"}


def test_reimportar_mantem_a_coluna_de_valor(c: Cenario) -> None:
    a = c.base("CONTABIL", [CAB, [1, -10]])
    c.bases.definir_coluna_valor(a, "valor")
    c.ingerir(a)
    assert _valores(c, a, "ABS") == ["10.0"]


def _conciliar(c: Cenario, a: int, b: int, valor: tuple[str, str] = ("valor", "valor"), **k: Any) -> int:
    return c.conciliar(a, b, chaves=[(["nota"], ["nota"])], valor=valor, **k)


def test_conciliar_garante_abs(c: Cenario) -> None:
    a, b = c.base("CONTABIL", [CAB, [1, -10]]), c.base("FISCAL", [CAB, [1, -10]])
    job = _conciliar(c, a, b)
    assert (_valores(c, a, "ABS"), _valores(c, a, "Inverter")) == (["10.0"], ["-10.0"])
    assert (_valores(c, b, "ABS"), _valores(c, b, "Inverter")) == (["10.0"], ["10.0"])
    cab, linha = c.exportar(job)["Base_A.xlsx"]
    assert (linha[cab.index("ABS")], linha[cab.index("Inverter")]) == (10, -10)


def test_conciliar_nao_troca_a_coluna_escolhida(c: Cenario) -> None:
    cab = ["Nota", "Valor", "ICMS"]
    a, b = c.base("CONTABIL", [cab, [1, -10, -2]]), c.base("FISCAL", [CAB, [1, -10]])
    c.bases.definir_coluna_valor(a, "icms")
    _conciliar(c, a, b)
    assert c.bases.get_base(a)["coluna_valor"] == "icms"


def test_conciliar_pela_abs_em_base_nova(c: Cenario) -> None:
    """A configuração usa `abs_valor`; a base do mês seguinte ainda não a tem."""
    a, b = c.base("CONTABIL", [CAB, [1, -10]]), c.base("FISCAL", [CAB, [1, 10]])
    job = _conciliar(c, a, b, valor=("abs_valor", "abs_valor"))
    assert c.situacao(job) == {"A": [("01_Conciliado", "Conciliado")],
                               "B": [("01_Conciliado", "Conciliado")]}
    assert c.bases.get_base(a)["coluna_valor"] == "valor"


def test_export_antigo_nao_muda(c: Cenario) -> None:
    cab = ["Nota", "Valor", "ICMS"]
    a, b = c.base("CONTABIL", [cab, [1, -10, -2], [2, 5, 1]]), c.base("FISCAL", [CAB, [1, -10]])
    c.marcar_monetaria(a, "icms")  # o formato segue o atual; aqui interessam os valores
    job = _conciliar(c, a, b)
    antes = c.exportar(job)
    c.bases.definir_coluna_valor(a, "icms")
    assert c.exportar(job) == antes


def test_atribuicao_no_valor_recalcula(c: Cenario) -> None:
    """Senão a ABS continuaria com o valor de antes. O job já feito não muda."""
    a, b = c.base("CONTABIL", [CAB, [1, -99]]), c.base("FISCAL", [CAB, [1, -10]])
    job = _conciliar(c, a, b)
    antes = c.exportar(job)
    keys = KeysService(c.store)
    ids = [keys.create_key(nome="k", base_tipo=t, base_subtipo="x", columns=["nota"])["id"]
           for t in ("CONTABIL", "FISCAL")]
    par = keys.create_pair(nome="p", contabil_key_id=ids[0], fiscal_key_id=ids[1])
    atrib = AtribuicaoService(c.store, c.data, keys)
    run = atrib.create_run({"baseOrigemId": a, "baseDestinoId": b, "selectedColumns": ["valor"],
                            "keysPairs": [{"keysPairId": par["id"]}]})
    atrib.process(c.store.query_one("SELECT * FROM atribuicao_runs WHERE id=?", (run["id"],)))
    assert (_valores(c, b, "ABS"), _valores(c, b, "Inverter")) == (["99.0"], ["99.0"])
    assert c.exportar(job) == antes


# ----------------------------------------------------------------------------- API


def test_api(c: Cenario) -> None:
    a = c.base("CONTABIL", [CAB, [1, "-1,5"]])
    api = TestClient(create_app(store=c.store, data=c.data))
    url = f"/api/bases/{a}/coluna-valor"
    assert api.get(url).json() == {"coluna": None, "sugestoes": ["valor"]}
    r = api.put(url, json={"coluna": "valor"})
    assert (r.status_code, r.json()["data"]["coluna_valor"]) == (200, "valor")
    assert api.get(url).json()["coluna"] == "valor"
    assert api.put(url, json={"coluna": "sumiu"}).status_code == 400
    assert api.put(url, json={}).status_code == 400
    assert api.put("/api/bases/999/coluna-valor", json={"coluna": "valor"}).status_code == 404
    assert api.get("/api/bases/999/coluna-valor").status_code == 404
    assert "ABS" in json.dumps(api.get(f"/api/bases/{a}/columns").json())
