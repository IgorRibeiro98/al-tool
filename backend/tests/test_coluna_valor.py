"""Coluna de valor da base: `ABS` e `Inverter` criadas pelo app, sem ação do usuário."""

from __future__ import annotations

import json
from typing import Any

import pytest
from cenario import Cenario
from fastapi.testclient import TestClient

from altool.api.app import create_app
from altool.services import colunas_valor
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


@pytest.mark.parametrize(("la", "aqui", "herdada"), [
    # "Valor R$" e "Valor R%" dão o mesmo nome interno.
    (["Nota", "Valor R$"], ["Nota", "Valor R%", "Valor R$"], "Valor R$"),
    (["Nota", "Valor R$"], ["Nota", "Valor R%"], None),
    (["Nota", "Valor"], ["Nota", "X", " VALOR "], " VALOR "),
    (["Nota", "Valor"], ["Nota", "Valor", "Valor"], None),
    (["Nota", "Valor", "Valor"], ["Nota", "Valor"], None),
    (["Nota", "Valor", "Valor"], ["Nota", "Valor", "Valor"], None),
    (["Nota", "", "Fim"], ["Nota", "", "Fim"], ""),
    (["Nota", "", "Fim"], ["Outra", "", "Fim"], None),
    (["Nota", "", "Fim"], ["", "Nota", "Fim"], None),
])
def test_a_coluna_de_valor_da_referencia_vale_pelo_titulo(
    c: Cenario, la: list[str], aqui: list[str], herdada: str | None
) -> None:
    jan = c.base("CONTABIL", [la, list(range(1, len(la) + 1))], ext="csv")
    c.bases.definir_coluna_valor(jan, c.bases.get_columns(jan)[1]["sqlite_name"])
    fev = c.base("CONTABIL", [aqui, list(range(1, len(aqui) + 1))], ext="csv", reference_base_id=jan)
    escolhida = c.bases.get_base(fev)["coluna_valor"]
    titulos = {x["sqlite_name"]: x["excel_name"] for x in c.bases.get_columns(fev)}
    assert titulos.get(escolhida) == herdada
    avisos = [a["mensagem"] for a in c.avisos(fev, "base") if a["codigo"] == "COLUNA_VALOR_AUSENTE"]
    assert len(avisos) == (herdada is None)
    if herdada is None:
        assert "ABS" not in titulos.values()
        assert (la[1] or "Sem título, coluna B") in avisos[0]


def test_a_coluna_de_valor_sem_titulo_segue_o_lugar_e_nao_o_nome(c: Cenario) -> None:
    """Uma sem título que entra antes leva o `col_2`; e a tabela pode começar em outra coluna."""
    jan = c.base("CONTABIL", [["Nota", "Data", "", "Fim"], [1, 2, 30, 4]], ext="csv")
    c.bases.definir_coluna_valor(jan, "col_2")
    com_outra = c.base("CONTABIL", [["Nota", "Data", "", "", "Fim"], [1, 2, 9, 30, 4]], ext="csv",
                       reference_base_id=jan)
    assert c.bases.get_base(com_outra)["coluna_valor"] is None
    deslocada = c.base("CONTABIL", [["", "Nota", "Data", "", "Fim"], ["", 1, 2, 30, 4]], ext="csv",
                       reference_base_id=jan, header_coluna_inicial=2)
    assert c.bases.get_base(deslocada)["coluna_valor"] == "col_3"
    assert _valores(c, deslocada, "ABS") == ["30.0"]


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


def _copiar(
    c: Cenario, como: str, modelo: int, linhas: list[list], **campos: Any
) -> dict[str, int]:
    """As marcas de uma base nova com `linhas`, vindas de `modelo` por um dos dois caminhos."""
    if como == "na leitura":
        nova = c.base("CONTABIL", linhas, ext="csv", reference_base_id=modelo, **campos)
    else:
        nova = c.base("CONTABIL", linhas, ext="csv", **campos)
        c.bases.reuse_monetary(modelo, {"targetBaseIds": [nova], "matchBy": "excel_name"})
    return _dinheiro(c, nova)


DOIS_CAMINHOS = pytest.mark.parametrize("como", ["na leitura", "na tela da base"])


@DOIS_CAMINHOS
@pytest.mark.parametrize("cabecalho", [
    ["Data", "", "Valor", "", "Saldo"],
    ["Valor", "Nota", "Valor", "valor "],
    ["", "Valor", "", "Valor", "Col 2"],
], ids=["sem título", "título repetido", "os dois"])
def test_o_mesmo_arquivo_fica_com_as_mesmas_marcas(c: Cenario, como: str, cabecalho: list[str]) -> None:
    """Qualquer que seja o conjunto marcado: nenhuma se perde e nenhuma vai parar em outra coluna."""
    linhas = [cabecalho, list(range(1, len(cabecalho) + 1))]
    modelo, nova = c.base("CONTABIL", linhas, ext="csv"), c.base("CONTABIL", linhas, ext="csv")
    c.bases.patch_base(nova, {"reference_base_id": modelo})
    nomes = list(_dinheiro(c, modelo))

    def marcar(base_id: int, quais: set[str]) -> None:
        for col in c.bases.get_columns(base_id):
            c.bases.patch_column(base_id, col["id"], col["sqlite_name"] in quais)

    for n in range(2 ** len(nomes)):
        quais = {nome for i, nome in enumerate(nomes) if n >> i & 1}
        marcar(modelo, quais)
        if como == "na leitura":
            c.ingerir(nova)
        else:
            marcar(nova, set())
            c.bases.reuse_monetary(modelo, {"targetBaseIds": [nova], "matchBy": "excel_name"})
        assert {nome for nome, marca in _dinheiro(c, nova).items() if marca} == quais


@DOIS_CAMINHOS
def test_coluna_sem_titulo_so_vale_entre_planilhas_de_mesmos_titulos(c: Cenario, como: str) -> None:
    jan = c.base("CONTABIL", [["Nota", "", "Valor", "", "Fim"], [1, 2, 3, 4, 5]])
    c.marcar_monetaria(jan, "col_3")
    # Aqui a quarta tem título, ainda que ele seja o nome interno da de lá.
    assert _copiar(c, como, jan, [["Nota", "", "Valor", "col_3", "Fim"], [1, 2, 3, 4, 5]]) == {
        "nota": 0, "col_1": 0, "valor": 0, "col_3": 0, "fim": 0}
    # Duas sem título, como lá, mas em outros lugares.
    assert _copiar(c, como, jan, [["", "Nota", "", "Valor"], [1, 2, 3, 4]]) == {
        "col_0": 0, "nota": 0, "col_2": 0, "valor": 0}
    # No mesmo lugar, mas um título mudou: nada diz que a coluna é a mesma.
    assert _copiar(c, como, jan, [["Nota", " ", "Conta", " ", "Fim"], [1, 2, 3, 4, 5]]) == {
        "nota": 0, "col_1": 0, "conta": 0, "col_3": 0, "fim": 0}
    assert _copiar(c, como, jan, [["Nota ", " ", "Valor", " ", "Fim"], [1, 2, 3, 4, 5]]) == {
        "nota": 0, "col_1": 0, "valor": 0, "col_3": 1, "fim": 0}


@DOIS_CAMINHOS
def test_a_sem_titulo_que_andou_nao_da_a_marca_a_outra(c: Cenario, como: str) -> None:
    jan = c.base("CONTABIL", [["Nota", "Data", "", "", "CFOP", "ICMS"], [1, 2, 3, 4, 5, 6]])
    c.marcar_monetaria(jan, "col_3", "icms")
    # "Serie" entrou, e o `col_3` daqui é a primeira sem título. A com título continua recebendo.
    fev = _copiar(c, como, jan, [["Nota", "Data", "Serie", "", "", "CFOP", "ICMS"], [1] * 7])
    assert {nome for nome, marca in fev.items() if marca} == {"icms"}


@DOIS_CAMINHOS
def test_com_os_mesmos_titulos_vale_o_lugar_e_nao_o_nome_interno(c: Cenario, como: str) -> None:
    jan = c.base("CONTABIL", [["Nota", "", "", "Fim"], [1, 2, 3, 4]])
    c.marcar_monetaria(jan, "col_2")
    # A tabela começa na coluna B: `col_2`, aqui, é a primeira sem título.
    assert _copiar(c, como, jan, [["", "Nota", "", "", "Fim"], ["", 1, 2, 3, 4]],
                   header_coluna_inicial=2) == {"nota": 0, "col_2": 0, "col_3": 1, "fim": 0}


def test_a_copia_pelo_nome_interno_nao_muda(c: Cenario) -> None:
    jan = c.base("CONTABIL", [["Nota", "", "Fim"], [1, 2, 3]])
    c.marcar_monetaria(jan, "col_1")
    fev = c.base("CONTABIL", [["Outra", "", "Fim"], [1, 2, 3]])
    c.bases.reuse_monetary(jan, {"targetBaseIds": [fev], "matchBy": "sqlite_name"})
    assert _dinheiro(c, fev) == {"outra": 0, "col_1": 1, "fim": 0}


def test_sem_titulo_nenhum_guardado_nao_ha_o_que_copiar(c: Cenario) -> None:
    """Base antiga: ter o mesmo número de colunas não prova que são as mesmas."""
    jan, fev = (c.base("CONTABIL", [cab, [1, 2]]) for cab in (["Nota", "Valor"], ["Valor", "Nota"]))
    c.marcar_monetaria(jan, "valor")
    with c.store.tx() as tx:
        tx.execute("UPDATE base_columns SET excel_name=NULL")
    c.bases.reuse_monetary(jan, {"targetBaseIds": [fev], "matchBy": "excel_name"})
    assert _dinheiro(c, fev) == {"valor": 0, "nota": 0}


@DOIS_CAMINHOS
def test_titulo_repetido_vale_pela_ordem_ou_por_todas(c: Cenario, como: str) -> None:
    jan = c.base("CONTABIL", [["Documento", "Documento", "ICMS", "ICMS", "Base"], [1, 2, 3, 4, 5]])
    c.marcar_monetaria(jan, "documento_2", "icms", "icms_2", "base")
    # As mesmas vezes: a segunda com a segunda, onde quer que esteja.
    assert _copiar(c, como, jan, [["Documento", "X", "Documento"], [1, 2, 3]]) == {
        "documento": 0, "x": 0, "documento_2": 1}
    # Vezes diferentes: não dá para saber qual é qual, e só passa o que vale para todas de lá.
    assert _copiar(c, como, jan, [["Documento", "ICMS", "Base", "Base"], [1, 2, 3, 4]]) == {
        "documento": 0, "icms": 1, "base": 1, "base_2": 1}


@DOIS_CAMINHOS
def test_espaco_nas_pontas_e_maiusculas_nao_mudam_o_titulo(c: Cenario, como: str) -> None:
    jan = c.base("CONTABIL", [["Nota", "ICMS ", "RETENÇÃO", "Líquido"], [1, 2, 3, 4]])
    c.marcar_monetaria(jan, *_dinheiro(c, jan))
    # O acento conta.
    assert list(_copiar(c, como, jan, [["Icms", "\u00a0retenção", "Liquido"], [1, 2, 3]]).values()) == [1, 1, 0]


@pytest.mark.parametrize("cabecalho, marcada, chave", [
    (["Data", "Nota", "", "Histórico", "Retenções", "", "Valor"], "col_5", "col_2"),
    (["Data", "Nota", "Documento", "Histórico", "Retenções", "Documento", "Valor"], "documento_2", "documento"),
], ids=["sem título", "título repetido"])
def test_a_referencia_nao_muda_a_conciliacao(  # type: ignore[no-untyped-def]
        c: Cenario, cabecalho: list[str], marcada: str, chave: str) -> None:
    """A chave que virasse dinheiro leria a nota em branco como 0, e juntaria as que não têm nota."""
    linhas = [cabecalho, ["01/12", "a", "", "h", 0, 1, 15], ["02/12", "b", "", "h", 0, 2, 40],
              ["03/12", "c", "77", "h", 0, 3, 9]]
    jan = c.base("CONTABIL", linhas)
    c.marcar_monetaria(jan, marcada)
    fiscal = c.base("FISCAL", [["Nota", "Valor"], ["", 55], ["77", 9]])
    situacoes = [
        c.situacao(c.conciliar(a, fiscal, chaves=[([chave], ["nota"])], valor=("valor", "valor")))
        for a in (c.base("CONTABIL", linhas), c.base("CONTABIL", linhas, reference_base_id=jan))]
    sem_nota, achada = ("03_Não Encontrado", "Sem chave"), ("01_Conciliado", "Conciliado")
    assert situacoes == [{"A": [sem_nota, sem_nota, achada], "B": [sem_nota, achada]}] * 2


@DOIS_CAMINHOS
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


# ------------------------------------------------------------- a derivada em outra base


APP = {"do_app": 1, "derivada": None}
DA_PLANILHA = {"do_app": 0, "derivada": None}


@pytest.mark.parametrize("coluna,lado,listadas,valor,esperado", [
    ("abs_valor", "a", {"valor": DA_PLANILHA, "abs_valor": {"do_app": 1, "derivada": "ABS"}}, "valor", ("valor", "ABS")),
    ("inverter_a_valor", "a", {"valor": DA_PLANILHA, "inverter_a_valor": {"do_app": 1, "derivada": "INVERTER"}}, "valor", ("valor", "MESMO")),
    ("inverter_valor", "a", {"valor": DA_PLANILHA, "inverter_valor": APP}, None, ("valor", "INVERTER")),
    ("inverter_valor", "b", {"valor": DA_PLANILHA, "inverter_valor": {"do_app": 1, "derivada": "INVERTER"}}, "valor", ("valor", "INVERTER")),
    ("inverter_a_vista", "b", {"a_vista": DA_PLANILHA, "inverter_a_vista": APP}, None, ("a_vista", "INVERTER")),
    ("abs_valor_2", "b", {"valor": DA_PLANILHA, "abs_valor_2": APP}, None, ("valor", "ABS")),
    ("abs_da_nota", "a", {"abs_da_nota": DA_PLANILHA}, None, ("abs_da_nota", None)),  # veio da planilha
    ("abs_valor", "a", {}, None, ("valor", "ABS")),  # base da regra excluída: vale o prefixo
    ("nota", "a", {}, None, ("nota", None)),
    ("inverter_a_valor", "a", {}, None, ("valor", "MESMO")),
    # Cópia de botão sempre troca o sinal: na Base A, é a da coluna "a_x", e não a `Inverter`.
    ("inverter_a_vista", "a", {"a_vista": DA_PLANILHA, "vista": DA_PLANILHA, "inverter_a_vista": APP},
     None, ("a_vista", "INVERTER")),
    # Sem a coluna de valor para dizer a fonte, o efeito continua o da marca.
    ("inverter_a_valor", "a", {"valor": DA_PLANILHA, "inverter_a_valor": {"do_app": 1, "derivada": "INVERTER"}},
     None, ("valor", "MESMO")),
    # Só a fonte com o número existe: o `_2` é do título repetido.
    ("abs_valor_2", "a", {"valor_2": DA_PLANILHA, "abs_valor_2": APP}, None, ("valor_2", "ABS")),
])
def test_de_onde_sai_a_derivada(coluna, lado, listadas, valor, esperado) -> None:  # type: ignore[no-untyped-def]
    assert colunas_valor.origem(coluna, lado, listadas, valor) == esperado


def test_a_derivada_equivalente_em_outra_base(c: Cenario) -> None:
    cab = ["Nota", "Total", "Outro"]
    a, b = c.base("CONTABIL", [cab, [1, -10.5, 2]]), c.base("FISCAL", [cab, [1, -10.5, 2]])
    de = lambda base, lado, efeito, valor=None: colunas_valor.derivada_de(  # noqa: E731
        c.store, base, lado, "total", efeito, valor)
    assert de(a, "a", "ABS", "total") == ("abs_total", None)  # `garantir` vai criar
    assert de(b, "b", "INVERTER", "total") == ("inverter_total", None)
    c.bases.definir_coluna_valor(a, "outro")  # a base já tem outra coluna de valor
    assert de(a, "a", "ABS", "total") == ("abs_total", "ABS")
    assert de(a, "a", "INVERTER", "total") == ("inverter_total", "INVERTER")
    assert de(a, "a", "MESMO", "total") == ("total", None)  # nunca `inverter_total`, que troca o sinal
    for op in ("ABS", "INVERTER"):
        nome, _ = colunas_valor.criar_manual(c.store, c.data, a, "total", op)
        # Sem marca, o nome não prova os valores: quem pede passa por `criar_manual`, que confere.
        assert de(a, "a", op, "total") == (nome, op)
        antes = _versao(c, a)
        assert colunas_valor.criar_manual(
            c.store, c.data, a, "total", op, refazer=False) == (nome, True)
        assert _versao(c, a) == antes
    assert de(a, "a", "MESMO", "total") == ("total", None)


def test_a_inverter_da_base_a_que_ja_existe_vale_como_o_mesmo_valor(c: Cenario) -> None:
    a = c.base("CONTABIL", [CAB, [1, -10]])
    de = lambda efeito: colunas_valor.derivada_de(c.store, a, "a", "valor", efeito, "valor")  # noqa: E731
    assert de("MESMO") == ("inverter_a_valor", None)  # `garantir` vai criar
    c.bases.definir_coluna_valor(a, "valor")
    assert de("MESMO") == ("inverter_a_valor", None)
    assert de("INVERTER") == ("inverter_valor", "INVERTER")


def test_o_nome_previsto_que_e_da_planilha_nao_serve(c: Cenario) -> None:
    a = c.base("CONTABIL", [["Valor", "ABS Valor"], [-10, "do Excel"]])
    de = lambda: colunas_valor.derivada_de(c.store, a, "a", "valor", "ABS", "valor")  # noqa: E731
    assert de() == ("abs_valor", "ABS")
    c.bases.definir_coluna_valor(a, "valor")
    assert de() == ("abs_valor_2", None)


COPIA_2 = {"total": DA_PLANILHA, "total_2": DA_PLANILHA}
MARCADA = {"do_app": 1, "derivada": "INVERTER"}


@pytest.mark.parametrize("coluna,lado,copia", [
    ("abs_total_2", "a", APP), ("inverter_total_2", "b", APP), ("abs_total_2", "a", None),
    # Só a do app é `inverter_a_`: aqui, a marcada sem coluna de valor para dizer a fonte.
    ("inverter_a_total_2", "a", MARCADA), ("inverter_a_total_2", "a", None),
])
@pytest.mark.parametrize("ocupado", [DA_PLANILHA, APP, None], ids=["planilha", "app", "livre"])
def test_copia_de_nome_ambiguo(coluna, lado, copia, ocupado) -> None:  # type: ignore[no-untyped-def]
    """`abs_total_2` pode ser a cópia de `total_2`, ou a de `total` que achou o nome ocupado, e
    o ocupante nem precisa estar na lista."""
    listadas = dict(COPIA_2)
    if copia:
        listadas[coluna] = copia
    if ocupado:
        listadas[coluna.removesuffix("_2")] = ocupado
    assert colunas_valor.origem(coluna, lado, listadas, None) == (coluna, None)


@pytest.mark.parametrize("op,ocupado", [("ABS", "ABS Total"), ("INVERTER", "Inverter Total")])
def test_a_copia_ambigua_nao_serve_a_nenhuma_das_fontes(c: Cenario, op: str, ocupado: str) -> None:
    b = c.base("FISCAL", [["Total", "Total", ocupado], [-10, -20, "do Excel"]])
    nome, _ = colunas_valor.criar_manual(c.store, c.data, b, "total", op)
    assert nome == f"{op.lower()}_total_2"
    for fonte in ("total", "total_2"):
        # Só pode vir com a operação a criar, que confere os valores; nunca como a que já existe.
        assert colunas_valor.derivada_de(c.store, b, "b", fonte, op, None) == (
            f"{op.lower()}_{fonte}", op)


# ------------------------------------------------------- um botão não regrava a cópia de outra


@pytest.mark.parametrize("op,ocupado,sinal", [
    ("ABS", "ABS Total", ["10.0", "20.0"]), ("INVERTER", "Inverter Total", ["-10.0", "20.0"])])
def test_a_copia_de_outra_coluna_nao_e_regravada(
    c: Cenario, op: str, ocupado: str, sinal: list[str]
) -> None:
    b = c.base("FISCAL", [["Total", "Total", ocupado], [10, -20, "do Excel"]])
    primeira, _ = colunas_valor.criar_manual(c.store, c.data, b, "total", op)
    segunda, _ = colunas_valor.criar_manual(c.store, c.data, b, "total_2", op)
    assert primeira == f"{op.lower()}_total_2"
    assert segunda != primeira
    assert [_valores(c, b, primeira), _valores(c, b, segunda)] == [[sinal[0]], [sinal[1]]]


def test_a_coluna_da_planilha_com_o_nome_da_copia_nao_e_regravada(c: Cenario) -> None:
    a = c.base("CONTABIL", [["Valor", "abs_valor"], [-10, "do Excel"]])
    nome, _ = colunas_valor.criar_manual(c.store, c.data, a, "valor", "ABS")
    assert nome == "abs_valor_2"
    assert _valores(c, a, "abs_valor") == ["do Excel"]


@pytest.mark.parametrize("cabecalho,coluna,op,nome,depois", [
    (["Valor"], "valor", "ABS", "abs_valor", "30.0"),
    (["Valor"], "valor", "INVERTER", "inverter_valor", "30.0"),
    # Na Base A, a cópia de botão da coluna "A Valor" não é a `Inverter` de "Valor".
    (["A Valor", "Valor"], "a_valor", "INVERTER", "inverter_a_valor", "30.0"),
    (["Valor", "ABS Valor"], "valor", "ABS", "abs_valor_2", "30.0"),
])
def test_a_copia_velha_e_refeita_com_o_mesmo_nome(
    c: Cenario, cabecalho: list[str], coluna: str, op: str, nome: str, depois: str
) -> None:
    a = c.base("CONTABIL", [cabecalho, [-10] * len(cabecalho)])
    assert colunas_valor.criar_manual(c.store, c.data, a, coluna, op) == (nome, False)
    tabela = c.bases.get_base(a)["tabela_sqlite"]
    with c.data.use() as con:
        con.execute(f'UPDATE "{tabela}" SET "{coluna}" = \'-30\'')
    assert colunas_valor.criar_manual(c.store, c.data, a, coluna, op) == (nome, True)
    assert _valores(c, a, nome) == [depois]


def _versao(c: Cenario, base_id: int) -> int:
    return int(c.store.query_one("SELECT versao FROM bases WHERE id=?", (base_id,))["versao"])


def _atribuir(c: Cenario, origem_id: int, destino_id: int, coluna: str) -> None:
    """Uma atribuição de verdade, pela chave `nota`."""
    keys = KeysService(c.store)
    ids = [keys.create_key(nome="k", base_tipo=t, base_subtipo="x", columns=["nota"])["id"]
           for t in ("CONTABIL", "FISCAL")]
    par = keys.create_pair(nome="p", contabil_key_id=ids[0], fiscal_key_id=ids[1])
    atrib = AtribuicaoService(c.store, c.data, keys)
    run = atrib.create_run({"baseOrigemId": origem_id, "baseDestinoId": destino_id,
                            "selectedColumns": [coluna], "keysPairs": [{"keysPairId": par["id"]}]})
    atrib.process(c.store.query_one("SELECT * FROM atribuicao_runs WHERE id=?", (run["id"],)))


def test_a_coluna_trazida_por_atribuicao_nao_vale_como_derivada(c: Cenario) -> None:
    a, b = c.base("CONTABIL", [CAB, [1, -99]]), c.base("FISCAL", [CAB, [1, -10]])
    c.bases.definir_coluna_valor(a, "valor")
    _atribuir(c, a, b, "abs_valor")
    assert _valores(c, b, "abs_valor") == ["99.0"]
    # Nem a que já existe, nem a prevista: o nome está ocupado por outra coisa.
    assert colunas_valor.derivada_de(c.store, b, "b", "valor", "ABS", "valor") == ("abs_valor", "ABS")
    assert colunas_valor.criar_manual(
        c.store, c.data, b, "valor", "ABS", refazer=False) == ("abs_valor_2", False)
    assert _valores(c, b, "abs_valor") == ["99.0"]
    assert _valores(c, b, "abs_valor_2") == ["10.0"]


@pytest.mark.parametrize("refazer", [True, False])
def test_o_nome_ocupado_fora_da_lista_tambem_deixa_a_copia_ambigua(c: Cenario, refazer: bool) -> None:
    """A `ABS` da escolha anterior sai da lista e continua na tabela, ocupando `abs_total`."""
    cab = ["Nota", "Total", "Total", "Outro"]
    a = c.base("CONTABIL", [["Nota", "Total"], [1, -30]])
    b = c.base("FISCAL", [cab, [1, -10, -20, 5]])
    c.bases.definir_coluna_valor(b, "total")
    c.bases.definir_coluna_valor(b, "outro")
    _atribuir(c, a, b, "total")
    primeira, _ = colunas_valor.criar_manual(c.store, c.data, b, "total", "ABS")
    assert primeira == "abs_total_2"
    for fonte in ("total", "total_2"):
        assert colunas_valor.derivada_de(c.store, b, "b", fonte, "ABS", None) == (f"abs_{fonte}", "ABS")
    segunda, _ = colunas_valor.criar_manual(
        c.store, c.data, b, "total_2", "ABS", refazer=refazer)
    assert segunda != primeira
    assert [_valores(c, b, primeira), _valores(c, b, segunda)] == [["30.0"], ["20.0"]]


@pytest.mark.parametrize("refazer", [True, False])
def test_so_o_botao_refaz_a_copia_velha(c: Cenario, refazer: bool) -> None:
    """Mesmo a de um título repetido: sem nada em `abs_total`, o `_2` não é número de desempate."""
    a = c.base("CONTABIL", [["Total", "Total"], [-10, -20]])
    nome, _ = colunas_valor.criar_manual(c.store, c.data, a, "total_2", "ABS")
    assert nome == "abs_total_2"
    tabela = c.bases.get_base(a)["tabela_sqlite"]
    with c.data.use() as con:
        con.execute(f'UPDATE "{tabela}" SET "total_2" = \'-30\'')
    novo, _ = colunas_valor.criar_manual(c.store, c.data, a, "total_2", "ABS", refazer=refazer)
    assert (novo == nome) is refazer
    assert _valores(c, a, novo) == ["30.0"]
    assert _valores(c, a, nome) == (["30.0"] if refazer else ["20.0"])


def test_a_prevista_de_um_titulo_repetido_continua_valendo(c: Cenario) -> None:
    """O nome dela é ambíguo, mas de uma prevista se sabe a fonte."""
    a = c.base("CONTABIL", [["Total", "Total"], [-10, -20]])
    de = lambda fonte, efeito: colunas_valor.derivada_de(  # noqa: E731
        c.store, a, "a", fonte, efeito, "total_2")
    assert de("total_2", "ABS") == ("abs_total_2", None)
    assert de("total_2", "MESMO") == ("inverter_a_total_2", None)
    assert de("total", "ABS") == ("abs_total", "ABS")
