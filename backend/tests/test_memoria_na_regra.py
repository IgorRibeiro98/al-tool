"""Aceitação da "memória na regra": o mês seguinte, com outros cabeçalhos, dá o mesmo resultado."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest
from meses import Meses

from altool.services.keys import KeysService
from altool.services.nomes_de_coluna import esquecer
from altool.services.verificacao import ColunasAusentes

VALORES = [("valor", "vl_icms_st"), ("abs_valor", "abs_vl_icms_st"),
           ("inverter_a_valor", "inverter_vl_icms_st"),  # as do app
           ("inverter_valor", "inverter_vl_icms_st")]    # na Base A, a cópia do botão
# Do título de cada coluna de janeiro ao da de fevereiro; no fim, o da cópia do botão.
TITULOS_NOVOS = {
    **dict(zip(Meses.A1, Meses.A2)), **dict(zip(Meses.B1, Meses.B2)),
    "inverter_vl_icms_st": "inverter_valor_do_icms_st",
}


def _confirmar(m: Meses) -> None:
    m.confirmar(m.a2, m.b2, m.a2, Meses.CERTAS_A)
    m.confirmar(m.a2, m.b2, m.b2, Meses.CERTAS_B)


def _foto(m: Meses, job: int) -> dict[str, Any]:
    return json.loads(m.store.query_one(  # type: ignore[index]
        "SELECT fotografia FROM jobs_conciliacao WHERE id=?", (job,))["fotografia"])


def _sem_o_job(linhas: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Sem o que é de cada rodada. Dos dados, só os valores, sem ordem: os nomes mudam."""
    return [{**{k: v for k, v in linha.items() if k not in ("job_id", "created_at")},
             **{k: sorted(map(str, json.loads(linha[k] or "{}").values()))
                for k in ("a_values", "b_values")}} for linha in linhas]


def _por_titulo(linhas: list[list], trocas: dict[str, str] = {}) -> list[dict[str, Any]]:
    """Um {título: valor} por linha: a ordem das colunas criadas pelo app pode mudar."""
    titulos = [trocas.get(t, t) for t in linhas[0]]
    assert len(set(titulos)) == len(titulos), titulos  # o dicionário não pode engolir coluna
    return [dict(zip(titulos, linha)) for linha in linhas[1:]]


# ------------------------------------------------------- o mesmo resultado com outros nomes
@pytest.mark.parametrize("renomeada", [False, True], ids=["mesmo_valor_a", "montante_a"])
@pytest.mark.parametrize("valor", VALORES)
def test_o_mesmo_resultado_com_outros_nomes(
    tmp_path: Path, valor: tuple[str, str], renomeada: bool,
) -> None:
    """`renomeada`: a coluna de valor da Base A também muda de nome, e com ela as derivadas."""
    m = Meses(tmp_path, valor=valor)
    certas, titulos = Meses.CERTAS_A, TITULOS_NOVOS
    if renomeada:
        m.a2 = m.mes("CONTABIL", [*Meses.A2[:2], "Montante", *Meses.A2[3:]], "02/2030")
        certas = {**certas, "valor": "montante"}
        titulos = {**titulos, "Valor": "Montante", "inverter_valor": "inverter_montante"}
    m.confirmar(m.a2, m.b2, m.a2, certas)
    m.confirmar(m.a2, m.b2, m.b2, Meses.CERTAS_B)
    jan, fev = m.rodar(m.corpo(m.a1, m.b1)), m.rodar(m.corpo(m.a2, m.b2))
    if renomeada:
        assert _foto(m, fev)["valor_a"] == valor[0].replace("valor", "montante")
    assert _sem_o_job(m.linhas(fev)) == _sem_o_job(m.linhas(jan))
    status, grupos = zip(*(x for lado in m.situacao(jan).values() for x in lado))
    # O cenário exercita mais que o caso fácil, também o estorno e o cancelamento.
    assert set(status) >= {"01_Conciliado", "02_Encontrado c/Diferença"}
    assert set(grupos) >= {"Conciliado_Estorno", "NF Cancelada"}
    antes, depois = m.exportar(jan), m.exportar(fev)
    assert antes.keys() == depois.keys()
    for arquivo in antes:
        assert _por_titulo(depois[arquivo]) == _por_titulo(antes[arquivo], titulos)


# ------------------------------------------------------------------ os casos da seção 5
def test_titulo_repetido_na_base(tmp_path: Path) -> None:
    """Duas "Período": o app pergunta, e a resposta só vale em planilha com os mesmos títulos."""
    m = Meses(tmp_path)
    titulos = [*Meses.A2, "Período"]
    linhas = [["1", "fev", 100.5, "", "venda", "jan"]]
    a = m.mes("CONTABIL", titulos, "03/2030", linhas)
    assert m.situacoes(a, m.b1)[a]["periodo"] == "escolher"
    with pytest.raises(ColunasAusentes, match='A coluna "Periodo"'):
        m.concil.create_job(m.corpo(a, m.b1))
    m.confirmar(a, m.b1, a, {"numeronf": "n_mero_nf", "periodo": "per_odo_2"})

    igual = m.mes("CONTABIL", titulos, "04/2030", linhas)
    assert m.situacoes(igual, m.b1)[igual]["periodo"] == "lembrada"
    job = m.rodar(m.corpo(igual, m.b1))
    assert _foto(m, job)["chaves"][0]["a"] == ["n_mero_nf", "per_odo_2"]
    assert m.situacao(job)["A"] == [("01_Conciliado", "Conciliado")]

    com_mais_uma = m.mes("CONTABIL", [*titulos, "Loja"], "05/2030", [[*linhas[0], "x"]])
    assert m.situacoes(com_mais_uma, m.b1)[com_mais_uma] == {
        "numeronf": "lembrada", "periodo": "escolher"}


def test_duas_colunas_da_chave_reconhecidas_na_mesma(tmp_path: Path) -> None:
    """"Doc" foi a nota num layout e o período em outro. Num terceiro, não pode ser as duas."""
    m = Meses(tmp_path)
    so_ela: dict[str, Any] = {"etapas": ["conciliacao"]}
    da_nota = m.mes("FISCAL", ["Doc", *Meses.B1[1:]], "03/2030")
    do_periodo = m.mes("FISCAL", ["NumeroNF", "Doc", *Meses.B1[2:]], "04/2030")
    m.confirmar(m.a1, da_nota, da_nota, {"numeronf": "doc"}, **so_ela)
    m.confirmar(m.a1, do_periodo, do_periodo, {"periodo": "doc"}, **so_ela)
    outra = m.mes("FISCAL", ["Doc", "VL_ICMS_ST", "Loja", "Cidade"], "05/2030",
                  [["1", 100.5, "x", "y"]])

    [base] = m.conferir(m.a1, outra, **so_ela)["bases"]
    assert [(c["coluna"], c["situacao"], c["usar"]) for c in base["colunas"]] == [
        ("numeronf", "escolher", None), ("periodo", "escolher", None)]
    with pytest.raises(ColunasAusentes):
        m.concil.create_job(m.corpo(m.a1, outra, **so_ela))
    with pytest.raises(ValueError, match=re.escape(
            'Na mesma chave, "Doc" não pode ficar no lugar de "NumeroNF" e de "Periodo".')):
        m.confirmar(m.a1, outra, outra, {"numeronf": "doc", "periodo": "doc"}, **so_ela)


def test_base_da_regra_excluida(tmp_path: Path) -> None:
    """Sem as bases de janeiro, o tipo da derivada vem do prefixo do nome."""
    m = Meses(tmp_path, valor=("abs_valor", "abs_vl_icms_st"))
    _confirmar(m)
    jan = m.rodar(m.corpo(m.a1, m.b1))
    esperado = _sem_o_job(m.linhas(jan))
    m.bases.delete_base(m.a1)
    m.bases.delete_base(m.b1)
    a, b = (m.mes("CONTABIL", Meses.A2, "03/2030"), m.mes("FISCAL", Meses.B2, "03/2030"))
    assert m.situacoes(a, b) == {
        a: dict.fromkeys(("numeronf", "periodo"), "lembrada"),
        b: dict.fromkeys(("numeronf", "periodo", "vl_icms_st", "sit_nf"), "lembrada")}
    job = m.rodar(m.corpo(a, b))
    foto = _foto(m, job)
    assert (foto["valor_a"], foto["valor_b"]) == ("abs_valor", "abs_valor_do_icms_st")
    assert _sem_o_job(m.linhas(job)) == esperado


# ------------------------------------------------------------------------- trocar e remover
def test_trocar_uma_confirmacao_vale_na_rodada_seguinte(tmp_path: Path) -> None:
    m = Meses(tmp_path)
    _confirmar(m)
    b = m.mes("FISCAL", [*Meses.B2, "Base ICMS"], "03/2030",
              [["1", "jan", 100.5, "N", "ok", 900]])
    m.confirmar(m.a2, b, b, {"vl_icms_st": "base_icms"})  # a errada
    errada = m.rodar(m.corpo(m.a2, b))
    assert _foto(m, errada)["valor_b"] == "base_icms"

    depois = m.confirmar(m.a2, b, b, {"vl_icms_st": "valor_do_icms_st"})
    [linha] = [c for x in depois["bases"] if x["baseId"] == b
               for c in x["colunas"] if c["coluna"] == "vl_icms_st"]
    assert (linha["situacao"], linha["usar"]) == ("lembrada", "valor_do_icms_st")
    certa = m.rodar(m.corpo(m.a2, b))
    assert _foto(m, certa)["valor_b"] == "valor_do_icms_st"
    assert [linha["value_b"] for linha in m.linhas(certa) if linha["origem"] == "B"] == [100.5]


def test_remover_nao_muda_o_que_ja_foi_feito(tmp_path: Path) -> None:
    m = Meses(tmp_path)
    _confirmar(m)
    job = m.rodar(m.corpo(m.a2, m.b2))
    antes, foto = m.exportar(job), _foto(m, job)
    for r in m.store.query_all("SELECT id FROM nomes_de_coluna"):
        esquecer(m.store, r["id"])  # False nas que já saíram junto com outra
    assert m.situacoes(m.a2, m.b2)[m.b2]["vl_icms_st"] == "escolher"
    assert m.exportar(job) == antes
    assert m.concil.get_with_metrics(job)["job"]["nomes"] == foto["nomes"]  # type: ignore[index]


def test_fotografia_sem_nomes_abre_e_exporta(tmp_path: Path) -> None:
    m = Meses(tmp_path)
    _confirmar(m)
    job = m.rodar(m.corpo(m.a2, m.b2))
    antes = m.exportar(job)
    antiga = {k: v for k, v in _foto(m, job).items() if k != "nomes"}
    with m.store.tx() as tx:
        tx.execute("UPDATE jobs_conciliacao SET fotografia=? WHERE id=?",
                   (json.dumps(antiga), job))
    assert m.concil.get_with_metrics(job)["job"]["nomes"] == []  # type: ignore[index]
    assert m.exportar(job) == antes


# --------------------------------------------------- de quem é cada coluna: os dois lados
def _chave(m: Meses, caso: str) -> dict[str, Any]:
    """A regra de `Meses`, com a chave citada de outro jeito."""
    if caso == "direta":
        m.configs.update_conciliacao(m.regra, {
            **m.configs.get_conciliacao(m.regra),  # type: ignore[dict-item]
            "keys": [{"contabil_key_id": m.chave_a, "fiscal_key_id": m.chave_b}]})
        [citada] = m.configs.get_conciliacao(m.regra)["keys"]  # type: ignore[index]
        assert (citada["keys_pair_id"], citada["contabil_key_id"], citada["fiscal_key_id"]) == (
            None, m.chave_a, m.chave_b)
    elif caso == "b_sem_colunas":
        KeysService(m.store).update_key(m.chave_b, {"columns": []})
    elif caso == "chave_sumiu":  # só uma versão anterior do app apagava uma chave em uso
        with m.store.tx() as tx:
            tx.execute("DELETE FROM keys_pairs WHERE id=?", (m.par,))
            tx.execute("DELETE FROM keys_definitions WHERE id=?", (m.chave_a,))
    return m.corpo(m.a1, m.b1)


@pytest.mark.parametrize("caso", ["par", "direta", "b_sem_colunas", "chave_sumiu"])
def test_usos_e_configs_dizem_o_mesmo_dono(tmp_path: Path, caso: str) -> None:
    """Se divergirem, salvar a regra apaga (`manter`) um nome que a conciliação usa."""
    m = Meses(tmp_path)
    job = m.concil.ler_pedido(_chave(m, caso))
    da_regra = m.configs._usadas_na_conciliacao(m.regra)
    keys = KeysService(m.store)
    donos = {}
    for lado in "ab":
        usos = [u for u in m.concil.nomes.usos(job, f"base_{lado}")
                if u.regra == "conciliacao"]
        assert {u.coluna for u in usos if u.dono == ("conciliacao", m.regra)} == set(
            da_regra[lado])
        for u in usos:
            if u.dono[0] == "chave":
                assert u.coluna in keys.get_key(u.dono[1])["columns"]  # type: ignore[index]
        donos[lado] = {u.dono[0] for u in usos if u.papel == "chave"}
    assert donos == {
        "par": {"a": {"chave"}, "b": {"chave"}},
        "direta": {"a": {"chave"}, "b": {"chave"}},
        "b_sem_colunas": {"a": {"chave"}, "b": {"conciliacao"}},
        "chave_sumiu": {"a": {"conciliacao"}, "b": {"conciliacao"}},  # o par sumiu inteiro
    }[caso]
