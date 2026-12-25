"""Subtipos: nome único, e renomear leva junto as bases e as chaves que guardam o texto dele."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from altool.api.app import create_app
from altool.engine.data_store import DuckDBStore
from altool.metadata.store import MetadataStore


@pytest.fixture
def client() -> TestClient:
    store = MetadataStore(":memory:")
    store.bootstrap()
    return TestClient(create_app(store=store, data=DuckDBStore(None)))


def _criar(client: TestClient, nome: str) -> int:
    r = client.post("/api/bases/subtypes", json={"name": nome})
    assert r.status_code == 201, r.text
    return int(r.json()["data"]["id"])


def _gravado(client: TestClient, nome: str) -> int:
    """Direto no banco, como uma versão anterior do app deixou."""
    with client.app.state.store.tx() as con:  # type: ignore[attr-defined]
        return int(con.execute("INSERT INTO base_subtypes (name) VALUES (?)", (nome,)).lastrowid)


def _base(client: TestClient, subtipo: str | None) -> int:
    [b] = client.app.state.bases.create_bases(  # type: ignore[attr-defined]
        [{"tipo": "CONTABIL", "nome": "Razão", "subtype": subtipo, "arquivo_caminho": "x.csv"}])
    return int(b["id"])


def _chave(client: TestClient, subtipo: str | None) -> int:
    return int(client.post("/api/keys", json={
        "nome": "Nota", "base_tipo": "CONTABIL", "base_subtipo": subtipo, "columns": ["nota"],
    }).json()["id"])


def _subtipos(client: TestClient) -> list[tuple[str, int, int]]:
    return [(s["name"], s["bases"], s["chaves"])
            for s in client.get("/api/bases/subtypes").json()["data"]]


def _das_bases(client: TestClient, *ids: int) -> list[Any]:
    return [client.get(f"/api/bases/{i}").json()["subtype"] for i in ids]


def _das_chaves(client: TestClient, *ids: int) -> list[Any]:
    return [client.get(f"/api/keys/{i}").json()["base_subtipo"] for i in ids]


def test_a_lista_diz_quantas_bases_e_chaves_usam_cada_um_numa_consulta(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    for nome in ("Razão", "Entradas", "Sem uso"):
        _criar(client, nome)
    for subtipo in ("Razão", "Razão", "Entradas", "Outro", None):
        _base(client, subtipo)
    _chave(client, "Razão")
    _chave(client, None)

    store = client.app.state.store  # type: ignore[attr-defined]
    consultas = []
    todas = store.query_all
    monkeypatch.setattr(store, "query_all", lambda *a: consultas.append(a) or todas(*a))
    assert _subtipos(client) == [("Razão", 2, 1), ("Entradas", 1, 0), ("Sem uso", 0, 0)]
    assert len(consultas) == 1


def test_renomear_leva_junto_as_bases_e_as_chaves(client: TestClient) -> None:
    razao, _entradas = _criar(client, "Razão"), _criar(client, "Entradas")
    bases = [_base(client, s) for s in ("Razão", "Razão", "Entradas", None)]
    chaves = [_chave(client, s) for s in ("Razão", "Entradas", None)]

    r = client.put(f"/api/bases/subtypes/{razao}", json={"name": "Balancete"})

    assert r.status_code == 200, r.text
    dados = r.json()["data"]
    assert (dados["name"], dados["bases"], dados["chaves"]) == ("Balancete", 2, 1)
    assert _das_bases(client, *bases) == ["Balancete", "Balancete", "Entradas", None]
    assert _das_chaves(client, *chaves) == ["Balancete", "Entradas", None]


def test_renomear_compara_pelo_texto_como_foi_gravado(client: TestClient) -> None:
    antigo = _gravado(client, "Razão ")
    com_espaco, sem_espaco, minuscula = (_base(client, s) for s in ("Razão ", "Razão", "razão "))

    assert client.put(f"/api/bases/subtypes/{antigo}", json={"name": "Balancete"}).status_code == 200

    assert _das_bases(client, com_espaco, sem_espaco, minuscula) == ["Balancete", "Razão", "razão "]


def test_se_a_troca_falha_no_meio_nada_muda(client: TestClient) -> None:
    razao = _criar(client, "Razão")
    base, chave = _base(client, "Razão"), _chave(client, "Razão")
    with client.app.state.store.tx() as con:  # type: ignore[attr-defined]
        con.execute("CREATE TRIGGER falha BEFORE UPDATE ON keys_definitions "
                    "BEGIN SELECT RAISE(ABORT, 'disco cheio'); END")

    with pytest.raises(Exception, match="disco cheio"):
        client.put(f"/api/bases/subtypes/{razao}", json={"name": "Balancete"})

    assert _subtipos(client) == [("Razão", 1, 1)]
    assert (_das_bases(client, base), _das_chaves(client, chave)) == (["Razão"], ["Razão"])


def test_renomear_nao_mexe_na_versao_da_base(client: TestClient) -> None:
    """A versão é das colunas e da tabela: as telas não têm nada para reler."""
    razao, base = _criar(client, "Razão"), _base(client, "Razão")
    antes = client.get(f"/api/bases/{base}").json()
    client.put(f"/api/bases/subtypes/{razao}", json={"name": "Balancete"})
    depois = client.get(f"/api/bases/{base}").json()
    assert (depois["versao"], depois["tabela_sqlite"]) == (antes["versao"], antes["tabela_sqlite"])


@pytest.mark.parametrize("nome", ["Razão", "razão", "RAZÃO", "  Razão "])
def test_nome_repetido_e_recusado(client: TestClient, nome: str) -> None:
    _criar(client, "Razão")
    outro = _criar(client, "Entradas")
    frase = {"error": "Já existe um subtipo com esse nome: Razão."}

    r = client.post("/api/bases/subtypes", json={"name": nome})
    assert (r.status_code, r.json()) == (409, frase)
    r = client.put(f"/api/bases/subtypes/{outro}", json={"name": nome})
    assert (r.status_code, r.json()) == (409, frase)
    assert [s[0] for s in _subtipos(client)] == ["Razão", "Entradas"]


def test_o_nome_repetido_de_antes_tambem_conta(client: TestClient) -> None:
    _gravado(client, " razão ")
    assert client.post("/api/bases/subtypes", json={"name": "Razão"}).status_code == 409


def test_o_nome_e_gravado_sem_espaco_nas_pontas(client: TestClient) -> None:
    razao = _criar(client, "  Razão ")
    assert _subtipos(client) == [("Razão", 0, 0)]
    # O mesmo subtipo pode trocar só as maiúsculas.
    r = client.put(f"/api/bases/subtypes/{razao}", json={"name": " RAZÃO "})
    assert (r.status_code, r.json()["data"]["name"]) == (200, "RAZÃO")


@pytest.mark.parametrize("nome", ["", "   ", None, 7, ["Razão"]])
def test_sem_nome_nao_grava(client: TestClient, nome: Any) -> None:
    razao = _criar(client, "Razão")
    frase = {"error": "Dê um nome ao subtipo."}
    r = client.post("/api/bases/subtypes", json={"name": nome})
    assert (r.status_code, r.json()) == (400, frase)
    r = client.put(f"/api/bases/subtypes/{razao}", json={"name": nome})
    assert (r.status_code, r.json()) == (400, frase)
    assert _subtipos(client) == [("Razão", 0, 0)]


def test_subtipo_que_nao_existe(client: TestClient) -> None:
    assert client.put("/api/bases/subtypes/99", json={"name": "Razão"}).status_code == 404
    assert client.get("/api/bases/subtypes/99").status_code == 404


def test_excluir_deixa_o_nome_nas_bases_e_nas_chaves(client: TestClient) -> None:
    razao = _criar(client, "Razão")
    base, chave = _base(client, "Razão"), _chave(client, "Razão")
    assert client.delete(f"/api/bases/subtypes/{razao}").json() == {"success": True}
    assert _subtipos(client) == []
    assert (_das_bases(client, base), _das_chaves(client, chave)) == (["Razão"], ["Razão"])
