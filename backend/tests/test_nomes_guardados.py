"""Os outros nomes das colunas, guardados com as regras e as chaves."""

from __future__ import annotations

import sqlite3

import pytest
from cenario import Cenario

from altool.services import colunas_valor
from altool.services.colunas_valor import origens_possiveis
from altool.services.keys import KeysService
from altool.services.maintenance import MaintenanceService
from altool.services.nomes_de_coluna import (
    Dono,
    colunas_da_planilha,
    esquecer,
    lembrados,
    lembrar,
)


@pytest.fixture
def c(tmp_path) -> Cenario:  # type: ignore[no-untyped-def]
    return Cenario(tmp_path)


def _estorno(c: Cenario) -> int:
    return int(c.configs.create_estorno(
        nome="Estorno", coluna_a="numeronf", coluna_b="nota", coluna_soma="valor")["id"])


def _chave(c: Cenario, nome: str = "Chave Nota", tipo: str = "CONTABIL") -> int:
    return int(KeysService(c.store).create_key(
        nome=nome, base_tipo=tipo, base_subtipo="x", columns=["valor"])["id"])


def _lembrar(
    c: Cenario, donos: list[Dono], coluna: str = "valor", titulo: str = "Total",
    nome: str = "total", titulos: tuple[str, ...] = ("Nota", "Total"), posicao: int = 1,
    dinheiro: bool = False,
) -> None:
    with c.store.tx() as tx:
        lembrar(tx, donos, "a", coluna, titulos=titulos, titulo=titulo, posicao=posicao, nome=nome,
                dinheiro=dinheiro, visto_em="Razão, 02/2030")


def _contar(c: Cenario) -> dict[str, int]:
    return {t: c.store.query_one(f"SELECT count(*) n FROM {t}")["n"]  # type: ignore[index]
            for t in ("nomes_de_coluna", "layouts")}


VAZIO = {"nomes_de_coluna": 0, "layouts": 0}


def test_reconfirmar_no_mesmo_layout_troca_e_no_outro_soma(c: Cenario) -> None:
    e = _estorno(c)
    _lembrar(c, [("estorno", e)])
    _lembrar(c, [("estorno", e)], titulo="Bruto", nome="bruto")
    assert [n.titulo for n in lembrados(c.store, [("estorno", e)], "a")["valor"]] == ["Bruto"]
    _lembrar(c, [("estorno", e)], titulos=("Outro", "Total"))
    assert len(lembrados(c.store, [("estorno", e)], "a")["valor"]) == 2


def test_lembrados_junta_os_donos_e_separa_por_coluna_e_lado(c: Cenario) -> None:
    e, k = _estorno(c), _chave(c)
    donos: list[Dono] = [("estorno", e), ("chave", k)]
    _lembrar(c, donos, dinheiro=True)
    _lembrar(c, [("chave", k)], coluna="nota", titulo="NF", nome="nf")
    achados = lembrados(c.store, donos, "a")
    assert sorted(achados) == ["nota", "valor"]
    [nome] = achados["valor"]  # o mesmo nome em dois donos vem uma vez
    assert (nome.titulo, nome.posicao, nome.titulos, nome.dinheiro) == (
        "Total", 1, ("Nota", "Total"), True)
    assert lembrados(c.store, donos, "b") == {}
    assert lembrados(c.store, [], "a") == {}


def test_esquecer_vale_para_todos_os_donos_e_layouts(c: Cenario) -> None:
    e, k = _estorno(c), _chave(c)
    _lembrar(c, [("estorno", e), ("chave", k)])
    _lembrar(c, [("estorno", e)], titulos=("Outro", "Total"))
    [nome] = c.configs.get_estorno(e)["outrosNomes"]  # o mesmo título em dois layouts é uma linha
    assert (nome["coluna"], nome["titulo"], nome["vistoEm"]) == ("valor", "Total", "Razão, 02/2030")
    assert nome["tambemEm"] == ["Chave Nota"]
    assert esquecer(c.store, nome["id"]) and not esquecer(c.store, nome["id"])
    assert _contar(c) == VAZIO


def test_sem_titulo_o_lugar_e_que_distingue(c: Cenario) -> None:
    e = _estorno(c)
    _lembrar(c, [("estorno", e)], titulo="", nome="col_1", posicao=1)
    _lembrar(c, [("estorno", e)], titulo="", nome="col_2", posicao=2, titulos=("Nota", "", ""))
    um, outro = c.configs.get_estorno(e)["outrosNomes"]
    assert esquecer(c.store, um["id"])
    assert [n["id"] for n in c.configs.get_estorno(e)["outrosNomes"]] == [outro["id"]]


def test_sem_titulo_remover_tira_a_do_mesmo_lugar_com_outro_nome(c: Cenario) -> None:
    """Confirmada de novo só na regra, numa planilha que começa em outra coluna."""
    e, k = _estorno(c), _chave(c)
    sem_titulo = {"titulo": "", "titulos": ("Nota", "")}
    _lembrar(c, [("estorno", e), ("chave", k)], nome="col_1", **sem_titulo)  # type: ignore[arg-type]
    _lembrar(c, [("estorno", e)], nome="col_2", **sem_titulo)  # type: ignore[arg-type]
    [nome] = c.configs.get_estorno(e)["outrosNomes"]
    assert nome["tambemEm"] == ["Chave Nota"]
    assert esquecer(c.store, nome["id"])
    assert _contar(c) == VAZIO


def test_editar_a_regra_tira_os_nomes_do_que_ela_nao_usa_mais(c: Cenario) -> None:
    e = _estorno(c)
    corpo = {"nome": "Estorno", "coluna_a": "numeronf", "coluna_b": "nota"}
    _lembrar(c, [("estorno", e)])
    _lembrar(c, [("estorno", e)], coluna="nota", titulo="NF", nome="nf")

    abs_ = c.configs.update_estorno(e, {**corpo, "coluna_soma": "abs_valor"})
    # "abs_valor" é derivada de "valor": o nome fica, e aparece no campo que a regra usa.
    assert sorted(n["coluna"] for n in abs_["outrosNomes"]) == ["abs_valor", "nota"]

    bruto = c.configs.update_estorno(e, {**corpo, "coluna_soma": "bruto"})
    assert [n["coluna"] for n in bruto["outrosNomes"]] == ["nota"]
    assert _contar(c) == {"nomes_de_coluna": 1, "layouts": 1}


def test_editar_conciliacao_cancelamento_e_chave_tambem_limpa(c: Cenario) -> None:
    keys = KeysService(c.store)
    ck, fk = _chave(c, "ck"), _chave(c, "fk", "FISCAL")
    corpo = {"nome": "Regra", "coluna_conciliacao_contabil": "montante",
             "coluna_conciliacao_fiscal": "montante",
             "keys": [{"contabil_key_id": ck, "fiscal_key_id": fk}]}
    r = c.configs.create_conciliacao_from_body(corpo)["id"]
    ca = c.configs.create_cancelamento(
        nome="C", coluna_indicador="situacao", valor_cancelado="S")["id"]
    # A coluna "valor" é da chave, e não da regra de conciliação.
    _lembrar(c, [("conciliacao", r), ("chave", ck)])
    _lembrar(c, [("conciliacao", r)], coluna="montante")
    _lembrar(c, [("cancelamento", ca)], coluna="situacao")

    c.configs.update_conciliacao(r, corpo)
    assert list(lembrados(c.store, [("conciliacao", r)], "a")) == ["montante"]
    c.configs.update_cancelamento(ca, {"nome": "C", "coluna_indicador": "status",
                                       "valor_cancelado": "S"})
    assert lembrados(c.store, [("cancelamento", ca)], "a") == {}
    keys.update_key(ck, {"nome": "outro nome"})
    assert list(lembrados(c.store, [("chave", ck)], "a")) == ["valor"]
    assert keys.update_key(ck, {"columns": ["nota"]})["outrosNomes"] == []  # type: ignore[index]
    assert lembrados(c.store, [("chave", ck)], "a") == {}


def test_regra_antiga_sem_chave_cadastrada_guarda_os_nomes_das_colunas_dela(c: Cenario) -> None:
    r = c.configs.create_conciliacao(
        nome="Antiga", base_contabil_id=1, base_fiscal_id=2,
        chaves_contabil={"CHAVE_1": ["nota"]}, chaves_fiscal={"CHAVE_1": ["nf"]},
        coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="valor")["id"]
    _lembrar(c, [("conciliacao", r)], coluna="nota", titulo="NF", nome="nf")
    [nome] = c.configs.get_conciliacao(r)["outrosNomes"]  # type: ignore[index]
    assert nome["coluna"] == "nota" and nome["tambemEm"] == []


def test_listas_devolvem_os_outros_nomes(c: Cenario) -> None:
    e, k = _estorno(c), _chave(c)
    _lembrar(c, [("estorno", e), ("chave", k)])
    [regra] = c.configs.list_estorno()
    [chave] = KeysService(c.store).list_keys()["data"]
    assert regra["outrosNomes"][0]["titulo"] == "Total"
    assert chave["outrosNomes"][0]["tambemEm"] == ["Estorno"]


@pytest.mark.parametrize(
    "dono", ["conciliacao", "estorno", "cancelamento", "chave", "par"])
def test_excluir_leva_os_nomes_junto(c: Cenario, dono: str) -> None:
    keys = KeysService(c.store)
    if dono == "conciliacao":
        r = c.configs.create_conciliacao(
            nome="R", base_contabil_id=1, base_fiscal_id=2,
            chaves_contabil={"CHAVE_1": ["nota"]}, chaves_fiscal={"CHAVE_1": ["nf"]},
            coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="valor")["id"]
        _lembrar(c, [("conciliacao", r)])
        c.configs.delete_conciliacao(r)
    elif dono == "estorno":
        e = _estorno(c)
        _lembrar(c, [("estorno", e)])
        c.configs.delete_estorno(e)
    elif dono == "cancelamento":
        ca = c.configs.create_cancelamento(
            nome="C", coluna_indicador="valor", valor_cancelado="S")["id"]
        _lembrar(c, [("cancelamento", ca)])
        c.configs.delete_cancelamento(ca)
    elif dono == "chave":
        k = _chave(c)
        _lembrar(c, [("chave", k)])
        keys.delete_key(k)
    else:
        ck, fk = _chave(c, "ck"), _chave(c, "fk", "FISCAL")
        par = keys.create_pair(nome="P", contabil_key_id=ck, fiscal_key_id=fk)["id"]
        _lembrar(c, [("chave", ck), ("chave", fk)])
        keys.delete_pair(par)
    assert _contar(c) == VAZIO


def test_limpeza_mantem_os_nomes(c: Cenario) -> None:
    _lembrar(c, [("estorno", _estorno(c))])
    antes = _contar(c)
    MaintenanceService(c.store, c.data).cleanup()
    assert _contar(c) == antes == {"nomes_de_coluna": 1, "layouts": 1}


def test_banco_da_versao_anterior_ganha_as_tabelas(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path, em_arquivo=True)
    e, k = _estorno(c), _chave(c)
    with c.store.tx() as tx:
        tx.execute("DROP TABLE nomes_de_coluna")
        tx.execute("DROP TABLE layouts")
    with pytest.raises(sqlite3.OperationalError):
        _contar(c)
    c.store.bootstrap()
    assert _contar(c) == VAZIO
    assert c.configs.get_estorno(e) and KeysService(c.store).get_key(k)


def test_colunas_da_planilha_sem_as_do_app(c: Cenario) -> None:
    # A sem título fica no meio: a leitura descarta as do fim.
    a = c.base("CONTABIL", [["Nota", "Valor", "", "Obs"], ["1", "10,50", "x", "y"]])
    c.bases.definir_coluna_valor(a, "valor")
    colunas_valor.criar_manual(c.store, c.data, a, "nota", "INVERTER")
    assert [(x.nome, x.titulo) for x in colunas_da_planilha(c.store, a)] == [
        ("nota", "Nota"), ("valor", "Valor"), ("col_2", ""), ("obs", "Obs")]


def test_origens_possiveis() -> None:
    assert origens_possiveis("inverter_a_valor_2") == {
        "inverter_a_valor_2", "inverter_a_valor", "a_valor_2", "a_valor", "valor_2", "valor"}


def test_chave_so_no_lado_a_o_nome_da_fiscal_e_da_regra_e_fica(c: Cenario) -> None:
    keys = KeysService(c.store)
    a, b = (int(keys.create_key(nome="Nota", base_tipo=tipo, base_subtipo="x", columns=cols)["id"])
            for tipo, cols in (("CONTABIL", ["numeronf"]), ("FISCAL", [])))
    corpo = {"nome": "antiga", "coluna_conciliacao_contabil": "valor",
             "coluna_conciliacao_fiscal": "vl",
             "keys": [{"contabil_key_id": a, "fiscal_key_id": b}]}
    regra = int(c.configs.create_conciliacao_from_body(corpo)["id"])
    with c.store.tx() as tx:
        lembrar(tx, [("conciliacao", regra)], "b", "numeronf", titulos=("Nota",), titulo="Nota",
                posicao=0, nome="nota", dinheiro=False, visto_em="Livro, 02/2030")

    salva = c.configs.update_conciliacao(regra, corpo)

    assert _contar(c)["nomes_de_coluna"] == 1
    assert [(n["lado"], n["coluna"], n["titulo"]) for n in salva["outrosNomes"]] == [
        ("b", "numeronf", "Nota")]
