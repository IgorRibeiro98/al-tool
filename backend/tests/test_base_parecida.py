"""A base de que o app sugere copiar o formato: a de mesmo nome ou, sem ela, a mais nova que marcaria alguma coluna."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Iterator

import pytest
from cenario import Cenario
from fastapi.testclient import TestClient

from altool.api.app import create_app
from altool.services import colunas_valor

CAB = ["Nota", "Data", "CFOP", "ICMS", "Valor"]


@pytest.fixture
def c(tmp_path: Path) -> Iterator[Cenario]:
    cenario = Cenario(tmp_path)
    yield cenario
    cenario.store.close()
    cenario.data.close()


def _base(
    c: Cenario, periodo: str | None, *, dinheiro: list[str] | None = None,
    cab: list[str] | None = None, tipo: str = "FISCAL", **campos: Any,
) -> int:
    cab = cab or CAB
    base = c.base(tipo, [cab, [str(n) for n in range(1, len(cab) + 1)]], ext="csv",
                  **{"nome": "Livro", "periodo": periodo, **campos})
    c.marcar_monetaria(base, *(dinheiro or []))
    return base


def _nao_lida(c: Cenario, periodo: str) -> int:
    [b] = c.bases.create_bases([{
        "tipo": "FISCAL", "nome": "Livro", "periodo": periodo, "subtype": "x",
        "arquivo_caminho": str(c.arquivo([CAB, [1, 2, 3, 4, 5]], ext="csv"))}])
    return int(b["id"])


def _ler_com_falha(c: Cenario, base: int) -> None:
    c.bases.enqueue_ingest(base, reler=True)
    with c.store.tx() as tx:
        tx.execute("UPDATE ingest_jobs SET status='FAILED', erro='planilha vazia' "
                   "WHERE base_id=? AND status='PENDING'", (base,))


def _sugerida(c: Cenario, base: int) -> int | None:
    achada = c.bases.parecida(base)
    return achada["id"] if achada else None


def _copiadas(c: Cenario, de: int, para: int) -> int:
    """Quantas colunas o botão da tela mudaria: copia de verdade."""
    r = c.bases.reuse_monetary(de, {"targetBaseIds": [para], "matchBy": "excel_name"})
    return int(r["details"][0]["updated"])


# ------------------------------------------------------------------ qual delas
def test_sugere_a_do_periodo_mais_novo_que_marcaria_algo(c: Cenario) -> None:
    _base(c, "01/2030", dinheiro=["valor"])
    fev = _base(c, "02/2030", dinheiro=["valor"])
    _base(c, "03/2030")  # parecida, mas sem marca: não esconde a de fevereiro
    abril = _base(c, "04/2030")
    assert c.bases.parecida(abril) == {"id": fev, "nome": "Livro", "periodo": "02/2030"}
    c.marcar_monetaria(abril, "valor")
    assert c.bases.parecida(abril) is None  # não marcaria mais nada


def test_vale_o_periodo_e_nao_a_ordem_de_importacao_nem_a_do_texto(c: Cenario) -> None:
    fev = _base(c, "2/2030", dinheiro=["valor"])
    _base(c, "12/2029", dinheiro=["valor"])
    _base(c, "2030-01", dinheiro=["valor"])
    assert _sugerida(c, _base(c, "03/2030")) == fev


def test_no_mesmo_periodo_vale_a_importada_por_ultimo(c: Cenario) -> None:
    _base(c, "01/2030", dinheiro=["valor"])
    segunda = _base(c, "2030-01", dinheiro=["icms"])  # o mesmo mês, escrito de outro jeito
    assert _sugerida(c, _base(c, "02/2030")) == segunda


def test_periodo_que_nao_e_mes_e_ano_fica_por_ultimo(c: Cenario) -> None:
    jan = _base(c, "01/2030", dinheiro=["valor"])
    _base(c, "2030, 1º trimestre", dinheiro=["valor"])
    _base(c, "", dinheiro=["valor"])
    sem = _base(c, None, dinheiro=["valor"])
    nova = _base(c, None)  # a própria base também pode não ter período
    assert _sugerida(c, nova) == jan
    c.bases.delete_base(jan)
    assert c.bases.parecida(nova) == {"id": sem, "nome": "Livro", "periodo": None}


def test_a_marca_da_coluna_de_valor_nao_esconde_as_outras(c: Cenario) -> None:
    jan = _base(c, "01/2030", dinheiro=["icms", "valor"])
    fev = _base(c, "02/2030")
    c.bases.definir_coluna_valor(fev, "valor")
    assert _sugerida(c, fev) == jan
    assert _copiadas(c, jan, fev) == 1
    assert _sugerida(c, fev) is None


# ------------------------------------------------------------------ a de mesmo nome
def test_com_dois_clientes_de_mesmo_layout_cada_um_recebe_a_sua(c: Cenario) -> None:
    jan_a = _base(c, "01/2030", nome="Livro A", dinheiro=["valor", "icms"])
    jan_b = _base(c, "01/2030", nome="Livro B", dinheiro=["valor"])
    fev_a, fev_b = (_base(c, "02/2030", nome=f"Livro {x}") for x in "AB")
    assert (_sugerida(c, fev_a), _sugerida(c, fev_b)) == (jan_a, jan_b)
    # A de fevereiro que copiou passa a ser a mais nova com marca, mas é de outro cliente.
    c.bases.patch_base(fev_a, {"reference_base_id": jan_a})
    assert _copiadas(c, jan_a, fev_a) == 2
    assert _sugerida(c, fev_b) == jan_b


def test_com_o_mes_em_cada_nome_cada_cliente_recebe_a_sua(c: Cenario) -> None:
    """Ao importar, o nome é o do arquivo, e quase sempre traz o mês."""
    jan_a = _base(c, "01/2030", nome="A_Livro_Entradas_012030", dinheiro=["valor", "icms"])
    jan_b = _base(c, "01/2030", nome="B_Livro_Entradas_2030_01", dinheiro=["valor"])
    fev_a = _base(c, "02/2030", nome="A_Livro_Entradas_022030")
    fev_b = _base(c, "02/2030", nome="B_Livro_Entradas_2030_02")
    assert (_sugerida(c, fev_a), _sugerida(c, fev_b)) == (jan_a, jan_b)
    # Quem só tem o mês no nome não tem nome igual ao de ninguém: vale a mais nova.
    _base(c, "12/2029", nome="12-2029", dinheiro=["valor"])
    assert _sugerida(c, _base(c, "03/2030", nome="03-2030")) == jan_b


def test_a_de_mesmo_nome_vale_mais_que_a_de_periodo_mais_novo(c: Cenario) -> None:
    _base(c, "11/2029", nome="Livro A", dinheiro=["valor"])
    dez = _base(c, "12/2029", nome="Livro A", dinheiro=["valor"])
    _base(c, "01/2030", nome="Livro B", dinheiro=["valor"])
    assert _sugerida(c, _base(c, "02/2030", nome="Livro A")) == dez


@pytest.mark.parametrize("la, aqui, mesmo", [
    ("Serviços Tomados", " SERVICOS  tomados", True), ("Livro-A", "livro a", True),
    ("Livro A 01/2030", "Livro A 02/2030", False),
    (None, None, False), ("", "", False), (None, "", False), ("--", "...", False),
])
def test_o_nome_se_compara_sem_acento_maiuscula_espaco_nem_pontuacao(
    c: Cenario, la: str | None, aqui: str | None, mesmo: bool
) -> None:
    dez = _base(c, "12/2029", nome=la, dinheiro=["valor"])
    jan = _base(c, "01/2030", nome="Outra", dinheiro=["valor"])
    assert _sugerida(c, _base(c, "02/2030", nome=aqui)) == (dez if mesmo else jan)


def test_a_de_mesmo_nome_que_nao_marcaria_nada_nao_esconde_a_outra(c: Cenario) -> None:
    outra = _base(c, "12/2029", nome="Livro B", dinheiro=["valor"])
    _base(c, "01/2030", nome="Livro A")
    assert _sugerida(c, _base(c, "02/2030", nome="Livro A")) == outra


# ------------------------------------------------------------------ quando não há
@pytest.mark.parametrize("outra", [
    {"tipo": "CONTABIL"}, {"subtype": "y"}, {"subtype": None},
    {"cab": ["Nota", "Data", "Cód.", "Imposto", "Valor"]},  # 3 de 5
], ids=["outro lado", "outro subtipo", "sem subtipo", "layout"])
def test_de_outro_lado_subtipo_ou_layout_nao_serve(c: Cenario, outra: dict[str, Any]) -> None:
    _base(c, "01/2030", dinheiro=["valor"], **outra)
    assert _sugerida(c, _base(c, "02/2030")) is None


def test_com_80_por_cento_das_colunas_em_comum_serve(c: Cenario) -> None:
    jan = _base(c, "01/2030", dinheiro=["valor"], cab=["Nota", "Data", "CFOP", "Imposto", "Valor"])
    assert _sugerida(c, _base(c, "02/2030")) == jan


@pytest.mark.parametrize("vazio", [None, ""])
def test_base_sem_subtipo_aceita_a_de_qualquer_um(c: Cenario, vazio: str | None) -> None:
    jan = _base(c, "01/2030", dinheiro=["valor"], subtype="y")
    assert _sugerida(c, _base(c, "02/2030", subtype=vazio)) == jan


def test_base_com_referencia_nao_recebe_sugestao_e_com_a_excluida_sim(c: Cenario) -> None:
    jan = _base(c, "01/2030", dinheiro=["valor"])
    modelo = _base(c, "12/2029")
    fev = _base(c, "02/2030", reference_base_id=modelo)
    assert _sugerida(c, fev) is None
    c.bases.delete_base(modelo)  # `reference_base_id` continua apontando para ela
    assert _sugerida(c, fev) == jan


def test_base_nao_lida_ou_que_falhou_nao_recebe_nem_da(c: Cenario) -> None:
    jan = _base(c, "01/2030", dinheiro=["valor"])
    na_fila, falhou = _nao_lida(c, "02/2030"), _nao_lida(c, "03/2030")
    _ler_com_falha(c, falhou)
    c.bases.enqueue_ingest(na_fila)
    assert (_sugerida(c, na_fila), _sugerida(c, falhou)) == (None, None)
    assert _sugerida(c, _base_ao_lado(c)) == jan


def _base_ao_lado(c: Cenario) -> int:
    """Como `_base`, mas com outra leitura na fila: insere a base já lida."""
    with c.store.tx() as tx:
        base = int(tx.execute(
            "INSERT INTO bases (tipo, nome, periodo, subtype, tabela_sqlite) "
            "VALUES ('FISCAL', 'Livro', '04/2030', 'x', 'base_99_v1')").lastrowid or 0)
        tx.executemany(
            "INSERT INTO base_columns (base_id, col_index, excel_name, sqlite_name) "
            "VALUES (?,?,?,?)", [(base, i, t, t.lower()) for i, t in enumerate(CAB)])
    return base


def test_relendo_ou_com_releitura_que_falhou_valem_os_dados_de_antes(c: Cenario) -> None:
    jan, fev = _base(c, "01/2030", dinheiro=["valor"]), _base(c, "02/2030")
    c.bases.enqueue_ingest(jan, reler=True)
    assert _sugerida(c, fev) == jan
    _ler_com_falha(c, jan)
    assert _sugerida(c, fev) == jan


def test_sem_titulo_nenhum_nada_prova_que_sao_as_mesmas_colunas(c: Cenario) -> None:
    """Base antiga, sem os títulos guardados: nem com outra igual, nem com uma que os tem."""
    jan, fev = _base(c, "01/2030", dinheiro=["valor"]), _base(c, "02/2030")
    marco = _base(c, "03/2030")
    with c.store.tx() as tx:
        tx.execute("UPDATE base_columns SET excel_name=NULL WHERE base_id IN (?,?)", (jan, fev))
    assert (_sugerida(c, fev), _sugerida(c, marco)) == (None, None)


def test_base_que_nao_existe(c: Cenario) -> None:
    assert c.bases.parecida(99) is None


# ------------------------------------------------------------------ igual à cópia
@pytest.mark.parametrize("la, dinheiro, aqui, marca", [
    (["Nota", "", "Valor"], ["col_1"], ["Nota", "", "Valor"], True),
    (["Nota", "", "Valor", "X"], ["col_1"], ["Nota", "Valor", "", "X"], False),
    (["Nota", "Data", "", "", "CFOP", "ICMS"], ["col_3"],
     ["Nota", "Data", "Serie", "", "", "CFOP", "ICMS"], False),
    (["Nota", "", "Valor"], ["col_1"], ["Nota", "Valor"], False),
    (["Nota", "Valor", "Valor"], ["valor_2"], [" nota", "VALOR", "Valor "], True),
    ([*CAB, "Valor"], ["valor"], CAB, False),
    ([*CAB, "Valor"], ["valor", "valor_2"], CAB, True),
    ([*CAB, "ICMS ST"], ["icms_st"], CAB, False),
], ids=["sem título", "sem título, outro lugar", "sem título, andou",
        "sem título, só lá", "repetido", "repetido só lá",
        "repetido só lá, todas marcadas", "a marcada não existe aqui"])
def test_so_sugere_se_a_copia_marcaria(  # type: ignore[no-untyped-def]
        c: Cenario, la, dinheiro, aqui, marca) -> None:
    jan, fev = _base(c, "01/2030", cab=la, dinheiro=dinheiro), _base(c, "02/2030", cab=aqui)
    assert _sugerida(c, fev) == (jan if marca else None)
    assert (_copiadas(c, jan, fev) > 0) == marca


def test_com_os_mesmos_titulos_a_sem_titulo_vale_pelo_lugar(c: Cenario) -> None:
    jan = _base(c, "01/2030", cab=["Nota", "", "", "Fim"], dinheiro=["col_2"])
    fev = _base(c, "02/2030", cab=["", "Nota", "", "", "Fim"], header_coluna_inicial=2)
    c.marcar_monetaria(fev, "col_2")  # a primeira sem título, e não a de lá
    assert _sugerida(c, fev) == jan
    assert _copiadas(c, jan, fev) == 1
    assert [x["is_monetary"] for x in c.bases.get_columns(fev)] == [0, 1, 1, 0]
    assert _sugerida(c, fev) is None


def test_as_colunas_do_app_nao_contam_no_layout_nem_na_copia(c: Cenario) -> None:
    jan, fev = _base(c, "01/2030"), _base(c, "02/2030", dinheiro=["valor"])
    c.bases.definir_coluna_valor(jan, "valor")
    for coluna in ("nota", "cfop", "icms"):
        colunas_valor.criar_manual(c.store, c.data, jan, coluna, "ABS")
    # Lá, só o valor e as do app são dinheiro.
    assert _sugerida(c, fev) is None
    assert _copiadas(c, jan, fev) == 0
    c.marcar_monetaria(jan, "icms")
    assert _sugerida(c, fev) == jan  # com as do app na conta, só 5 de 10 em comum


def test_a_copia_do_botao_desmarcada_aqui_segue_o_que_a_copia_faz(c: Cenario) -> None:
    jan, fev = _base(c, "01/2030"), _base(c, "02/2030")
    for base in (jan, fev):
        colunas_valor.criar_manual(c.store, c.data, base, "icms", "ABS")
    [copia] = [x for x in c.bases.get_columns(fev) if x["sqlite_name"] == "abs_icms"]
    assert _sugerida(c, fev) is None
    c.bases.patch_column(fev, copia["id"], False)
    assert _sugerida(c, fev) == jan
    assert _copiadas(c, jan, fev) == 1


# ------------------------------------------------------------------ sem gravar, e pela API
def test_nao_grava_nem_abre_os_dados(c: Cenario, monkeypatch: pytest.MonkeyPatch) -> None:
    jan, fev = _base(c, "01/2030", dinheiro=["valor"]), _base(c, "02/2030")

    def _abriu(*_: Any, **__: Any) -> None:
        raise AssertionError("abriu o DuckDB")

    monkeypatch.setattr(c.data, "use", _abriu)
    monkeypatch.setattr(c.data, "ler", _abriu)
    api = TestClient(create_app(c.store, c.data))
    antes = list(c.store._con.iterdump())
    mudancas = c.store._con.total_changes
    r = api.get(f"/api/bases/{fev}/parecida")
    assert r.json() == {"data": {"id": jan, "nome": "Livro", "periodo": "01/2030"}}
    assert c.store._con.total_changes == mudancas
    assert list(c.store._con.iterdump()) == antes


def test_pela_api_sem_parecida_e_nulo_e_sem_base_e_404(c: Cenario) -> None:
    api = TestClient(create_app(c.store, c.data))
    base = _base(c, "01/2030")
    r = api.get(f"/api/bases/{base}/parecida")
    assert (r.status_code, r.json()) == (200, {"data": None})
    r = api.get("/api/bases/99/parecida")
    assert (r.status_code, r.json()) == (404, {"error": "Base not found"})
