"""`versao`: o número que muda junto com as colunas ou a tabela da base.

A tela mostra a lista de colunas, a marca de "valor" e as linhas da mesma versão, ou espera.
"""

from __future__ import annotations

from collections.abc import Callable
from contextlib import contextmanager
from typing import Any

import pytest
from cenario import Cenario
from fastapi.testclient import TestClient

from altool.api.app import create_app
from altool.services import versoes
from altool.services.atribuicoes import AtribuicaoService
from altool.services.jobs import process_pending_once, recuperar_interrompidos
from altool.services.keys import KeysService

CAB = ["Nota", "Valor", "ICMS"]
CHAVE = [(["nota"], ["nota"])]


@pytest.fixture
def c(tmp_path) -> Cenario:  # type: ignore[no-untyped-def]
    return Cenario(tmp_path)


def _api(c: Cenario) -> TestClient:
    return TestClient(create_app(store=c.store, data=c.data))


def _coluna(c: Cenario, base_id: int, nome: str) -> dict[str, Any]:
    return next(x for x in c.bases.get_columns(base_id) if x["sqlite_name"] == nome)


def _versao(c: Cenario, base_id: int) -> int:
    """A mesma nos três lugares de onde a tela a lê."""
    base, previa = c.bases.get_base(base_id), c.bases.preview(base_id)
    [na_lista] = [b for b in c.bases.list_bases(page_size=50)["data"] if b["id"] == base_id]
    assert base and previa and base["versao"] == previa["versao"] == na_lista["versao"]
    return int(base["versao"])


def _copiar_em_segundo_plano(c: Cenario, base_id: int, coluna: str) -> dict[str, Any]:
    assert c.bases.create_derived(base_id, coluna, "ABS")["background"] is True
    process_pending_once(c.store, "derived_column_jobs", c.bases.process_derived)
    return c.bases.list_derived_jobs(base_id)[0]


def _criar_atribuicao(
    c: Cenario, origem: int, destino: int, colunas: list[str], *, grava: bool = True
) -> AtribuicaoService:
    keys = KeysService(c.store)
    ids = [keys.create_key(nome="k", base_tipo=t, base_subtipo="x", columns=["nota"])["id"]
           for t in ("CONTABIL", "FISCAL")]
    par = keys.create_pair(nome="p", contabil_key_id=ids[0], fiscal_key_id=ids[1])
    atrib = AtribuicaoService(c.store, c.data, keys)
    run = atrib.create_run({
        "baseOrigemId": origem, "baseDestinoId": destino, "selectedColumns": colunas,
        "updateOriginalBase": grava, "keysPairs": [{"keysPairId": par["id"]}]})
    atrib.start_run(run["id"])
    return atrib


def _atribuir(c: Cenario, origem: int, destino: int, colunas: list[str]) -> None:
    atrib = _criar_atribuicao(c, origem, destino, colunas)
    c._rodar("atribuicao_runs", atrib.process)


# ------------------------------------------------------------------- o que a muda


def _em_segundo_plano(c: Cenario, a: int, b: int, monkeypatch: Any) -> None:
    monkeypatch.setattr("altool.services.bases._DERIVED_SYNC_MAX", 0)
    assert _copiar_em_segundo_plano(c, b, "icms")["status"] == "DONE"


Mudanca = Callable[[Cenario, int, int, Any], Any]
MUDANCAS: dict[str, Mudanca] = {
    "marca de dinheiro": lambda c, a, b, _: c.bases.patch_column(
        b, _coluna(c, b, "icms")["id"], True),
    "marcas de outra base": lambda c, a, b, _: (
        c.marcar_monetaria(a, "icms"),
        c.bases.reuse_monetary(a, {"targetBaseIds": [b], "matchBy": "excel_name"})),
    "coluna de valor": lambda c, a, b, _: c.bases.definir_coluna_valor(b, "valor"),
    "cópia": lambda c, a, b, _: c.bases.create_derived(b, "icms", "INVERTER"),
    "cópia em segundo plano": _em_segundo_plano,
    "nova leitura": lambda c, a, b, _: c.ingerir(b),
    "conciliação que escolhe a coluna de valor": lambda c, a, b, _: c.conciliar(
        a, b, chaves=CHAVE, valor=("valor", "valor")),
    "atribuição que cria coluna": lambda c, a, b, _: _atribuir(c, a, b, ["conta"]),
    "atribuição que só troca valores": lambda c, a, b, _: _atribuir(c, a, b, ["icms"]),
}


@pytest.mark.parametrize("mudanca", MUDANCAS)
def test_muda_com_as_colunas_e_com_a_tabela(c: Cenario, mudanca: str, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    a = c.base("CONTABIL", [[*CAB, "Conta"], [1, "10,50", "2,5", "111"]])
    b = c.base("FISCAL", [CAB, [1, "10,50", "1,5"]])
    antes = _versao(c, b)
    MUDANCAS[mudanca](c, a, b, monkeypatch)
    assert _versao(c, b) > antes


def test_abrir_o_app_muda_a_versao(c: Cenario) -> None:
    """Ele pode ter sido fechado depois de mudar a tabela e antes de anotar a versão."""
    a = c.base("CONTABIL", [CAB, [1, 10, 2]])
    antes = _versao(c, a)
    recuperar_interrompidos(c.store)
    assert _versao(c, a) == antes + 1


def test_nome_e_periodo_nao_mudam_a_versao(c: Cenario) -> None:
    a = c.base("CONTABIL", [CAB, [1, 10, 2]])
    antes = _versao(c, a)
    c.bases.patch_base(a, {"nome": "Outro", "periodo": "12/2025"})
    assert _versao(c, a) == antes


def test_a_marca_de_dinheiro_soma_um_e_diz_a_versao(c: Cenario) -> None:
    """Se somou só um, nada mais mudou, e a tela não busca as linhas de novo."""
    a = c.base("CONTABIL", [CAB, [1, 10, 2]])
    api = _api(c)
    antes = _versao(c, a)
    r = api.patch(f"/api/bases/{a}/columns/{_coluna(c, a, 'valor')['id']}",
                  json={"is_monetary": 1}).json()
    assert (r["data"]["is_monetary"], r["data"]["versao"]) == (1, antes + 1)
    assert _versao(c, a) == antes + 1


# ---------------------------------------------------------------- nunca pela metade


def test_as_colunas_ja_nascem_com_as_marcas_da_referencia(c: Cenario, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    modelo = c.base("CONTABIL", [CAB, [1, 10, 2]])
    c.marcar_monetaria(modelo, "icms")
    a = c.base("CONTABIL", [CAB, [1, 10, 2]], reference_base_id=modelo)
    antes = _versao(c, a)
    vistas = []
    mudou = versoes.mudou

    def contar(tx: Any, *args: Any) -> None:
        mudou(tx, *args)
        vistas.append(args[0])

    limpar = versoes.limpar

    def olhar(*args: Any) -> Any:  # logo depois da transação que põe as colunas na lista
        assert _coluna(c, a, "icms")["is_monetary"] == 1
        vistas.append("olhei")
        return limpar(*args)

    monkeypatch.setattr(versoes, "mudou", contar)
    monkeypatch.setattr(versoes, "limpar", olhar)
    c.ingerir(a)
    assert vistas == [a, "olhei"]
    assert _versao(c, a) == antes + 1


def test_a_previa_traz_colunas_linhas_e_coluna_de_valor(c: Cenario) -> None:
    a = c.base("CONTABIL", [CAB, [1, -10, 2], [2, 5, 1]])
    c.bases.definir_coluna_valor(a, "valor")
    previa = c.bases.preview(a)
    assert previa is not None
    assert (previa["coluna_valor"], previa["linhas"]) == ("valor", 2)
    assert previa["colunas"] == c.bases.get_columns(a)


def test_a_previa_nao_mistura_versoes(c: Cenario, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """A base muda depois de a lista de colunas ser lida, e antes das linhas."""
    a = c.base("CONTABIL", [CAB, [1, -10, 2]])
    ler, feito = c.data.ler, []

    @contextmanager
    def atrasada():  # type: ignore[no-untyped-def]
        if not feito:
            feito.append(True)
            c.bases.definir_coluna_valor(a, "valor")
        with ler() as cur:
            yield cur

    monkeypatch.setattr(c.data, "ler", atrasada)
    previa = c.bases.preview(a)
    assert previa is not None
    assert previa["coluna_valor"] == "valor"
    assert [x["excel_name"] for x in previa["colunas"]] == [*CAB, "ABS", "Inverter"]
    assert previa["rows"][0]["abs_valor"] == "10.0"
    assert previa["versao"] == c.bases.get_base(a)["versao"]  # type: ignore[index]


def test_a_coluna_de_valor_muda_junto_com_abs_e_inverter(c: Cenario, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    a = c.base("CONTABIL", [CAB, [1, -10, 2]])
    c.bases.definir_coluna_valor(a, "valor")
    tx, vistos = c.store.tx, []

    @contextmanager
    def espiada():  # type: ignore[no-untyped-def]
        with tx() as con:
            yield con
        vistos.append((c.bases.coluna_valor(a)["coluna"],  # type: ignore[index]
                       {x["sqlite_name"] for x in c.bases.get_columns(a) if x["derivada"]}))

    monkeypatch.setattr(c.store, "tx", espiada)
    c.bases.definir_coluna_valor(a, "icms")
    assert vistos
    for coluna, derivadas in vistos:
        assert derivadas == {f"abs_{coluna}", f"inverter_a_{coluna}"}


# -------------------------------------------------------- o que ainda vai mudar a base


def _pode_mudar(c: Cenario, base_id: int) -> bool:
    base = c.bases.get_base(base_id)
    [na_lista] = [b for b in c.bases.list_bases(page_size=50)["data"] if b["id"] == base_id]
    assert base and base["pode_mudar"] == na_lista["pode_mudar"]
    return bool(base["pode_mudar"])


def test_a_conciliacao_em_curso_pode_mudar_a_base(c: Cenario) -> None:
    a, b = (c.base(t, [CAB, [1, 10, 2]]) for t in ("CONTABIL", "FISCAL"))
    c.conciliar(a, b, chaves=CHAVE, valor=("valor", "valor"))
    assert _pode_mudar(c, a) is False
    c.concil.create_job({"configConciliacaoId": 1, "nome": "outra"})
    assert _pode_mudar(c, a) is True
    c._rodar("jobs_conciliacao", c.concil.process)
    assert _pode_mudar(c, a) is False


@pytest.mark.parametrize("grava", [True, False])
def test_a_atribuicao_em_curso_pode_mudar_a_base_se_grava_nela(c: Cenario, grava: bool) -> None:
    a = c.base("CONTABIL", [[*CAB, "Conta"], [1, 10, 2, "111"]])
    b = c.base("FISCAL", [CAB, [1, 10, 2]])
    atrib = _criar_atribuicao(c, a, b, ["conta"], grava=grava)
    assert _pode_mudar(c, b) is grava
    c._rodar("atribuicao_runs", atrib.process)
    assert _pode_mudar(c, b) is False


# ---------------------------------------------------------------- cópias de colunas


def test_a_copia_diz_se_ja_existia(c: Cenario, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """Quem abre a tela depois não sabe quais colunas havia antes do pedido."""
    a = c.base("CONTABIL", [CAB, [1, -10, 2]])
    assert c.bases.create_derived(a, "valor", "ABS")["jaExistia"] is False
    assert c.bases.create_derived(a, "valor", "ABS")["jaExistia"] is True
    monkeypatch.setattr("altool.services.bases._DERIVED_SYNC_MAX", 0)
    assert [_copiar_em_segundo_plano(c, a, n)["ja_existia"] for n in ("valor", "icms")] == [1, 0]


def test_apagar_o_trabalho_de_copia_que_terminou(c: Cenario, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setattr("altool.services.bases._DERIVED_SYNC_MAX", 0)
    a, outra = c.base("CONTABIL", [CAB, [1, -10, 2]]), c.base("CONTABIL", [CAB, [1, 1, 1]])
    api = _api(c)
    url = f"/api/bases/{a}/columns/derived/jobs"
    antiga, copiada, nova = (
        _copiar_em_segundo_plano(c, a, n)["id"] for n in ("sumiu", "icms", "sumiu"))
    c.bases.create_derived(a, "valor", "ABS")
    pendente = c.bases.list_derived_jobs(a)[0]["id"]

    assert api.delete(f"{url}/{pendente}").status_code == 409
    assert api.delete(f"/api/bases/{outra}/columns/derived/jobs/{nova}").status_code == 404
    # A falha mais velha da mesma cópia apareceria no lugar da que saiu.
    assert api.delete(f"{url}/{nova}").json() == {"success": True}
    assert [j["id"] for j in api.get(url).json()["jobs"]] == [pendente, copiada]
    assert antiga not in (pendente, copiada)
    assert api.delete(f"{url}/{nova}").status_code == 404


# -------------------------------------------------------------- base de referência


def test_referencia_a_base_que_nao_existe_e_recusada(c: Cenario) -> None:
    a, modelo = (c.base("CONTABIL", [CAB, [1, 10, 2]]) for _ in range(2))
    api = _api(c)
    assert api.patch(f"/api/bases/{a}", json={"reference_base_id": modelo}).status_code == 200
    c.bases.delete_base(modelo)
    r = api.patch(f"/api/bases/{a}", json={"reference_base_id": modelo, "nome": "x"})
    assert (r.status_code, r.json()) == (404, {"error": "A base escolhida não existe mais."})
    r = api.post(f"/api/bases/{modelo}/reuse-monetary", json={"targetBaseIds": [a]})
    assert (r.status_code, r.json()) == (404, {"error": "A base escolhida não existe mais."})
    assert c.bases.get_base(a)["nome"] != "x"  # type: ignore[index]
    # A referência que já ficou para trás não impede renomear, e pode ser tirada.
    assert api.patch(f"/api/bases/{a}", json={"nome": "y"}).status_code == 200
    assert api.patch(f"/api/bases/{a}", json={"reference_base_id": None}).status_code == 200
