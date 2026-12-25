"""A própria regra usa uma coluna sem título: ter uma com o mesmo nome interno não prova nada."""

from __future__ import annotations

import json
from typing import Any

import pytest
from meses import LINHAS_B, Meses

from altool.services import colunas_valor
from altool.services.keys import KeysService
from altool.services.nomes_de_coluna import esquecer
from altool.services.verificacao import ColunasAusentes

# O valor é a terceira coluna, e a quarta, também sem título, tem 9999.
TITULOS = ["NumeroNF", "Periodo", "", "", "SIT_NF", "Obs"]
OUTROS = ["NumeroNF", "Periodo", "", "", "SIT_NF", "Loja"]
CERTOS = [100.5, 45.25, 70.1]


def _mes(m: Meses, periodo: str, inicio: int, titulos: list[str] = TITULOS) -> int:
    """`inicio`: a coluna da planilha em que a tabela começa. O valor é a `col_{inicio + 1}`."""
    linhas = [titulos, *([*x[:3], 9999, *x[3:]] for x in LINHAS_B)]
    return m.base("FISCAL", [[""] * (inicio - 1) + x for x in linhas], nome="Livro de Entradas",
                  periodo=periodo, header_coluna_inicial=inicio)


def _regra(m: Meses, base: int, valor_b: str) -> dict[str, Any]:
    return {"configConciliacaoId": m.configs.create_conciliacao_from_body({
        "nome": "Sem título", "base_contabil_id": m.a1, "base_fiscal_id": base,
        "coluna_conciliacao_contabil": "valor", "coluna_conciliacao_fiscal": valor_b,
        "keys": [{"keys_pair_id": m.par}]})["id"], "configMapeamentoId": None}


class Regra:
    """A regra criada com uma base que começa em `inicio`, conciliada com `a1`."""

    def __init__(self, tmp_path: Any, inicio: int, valor_b: str = "") -> None:
        self.m = Meses(tmp_path)
        self.base = _mes(self.m, "01/2030", inicio)
        self.coluna = f"col_{inicio + 1}"
        self.valor = valor_b.format(self.coluna) or self.coluna
        if self.valor != self.coluna:
            self.m.bases.definir_coluna_valor(self.base, self.coluna)
        self.regras = _regra(self.m, self.base, self.valor)

    def perguntas(self, b: int | list[int]) -> list[tuple[str, str, str | None]]:
        return [(c["coluna"], c["situacao"], c["usar"])
                for x in self.m.conferir(self.m.a1, b, **self.regras)["bases"]
                for c in x["colunas"]]

    def confirmar(self, b: int, usar: str) -> None:
        self.m.confirmar(self.m.a1, b, b, {self.coluna: usar}, **self.regras)

    def falta(self, b: int) -> None:
        with pytest.raises(ColunasAusentes):
            self.m.concil.create_job(self.m.corpo(self.m.a1, b, **self.regras))

    def rodar(self, b: int) -> tuple[list[float], list[str]]:
        """Os valores conciliados e o que os detalhes dizem que foi trocado."""
        job = self.m.rodar(self.m.corpo(self.m.a1, b, **self.regras))
        foto = json.loads(self.m.store.query_one(  # type: ignore[index]
            "SELECT fotografia FROM jobs_conciliacao WHERE id=?", (job,))["fotografia"])
        with self.m.data.use() as con:
            valores = [float(r[0]) for r in con.execute(
                f'SELECT "{foto["valor_b"]}" FROM "{foto["base_b"]["tabela"]}" ORDER BY rowid'
            ).fetchall()]
        return valores, [n["usada"] for n in foto["nomes"] if n["coluna"] == self.valor]


VALORES = ["{}", "abs_{}"]


@pytest.mark.parametrize("valor_b", VALORES)
def test_a_tabela_do_mes_comeca_em_outra_coluna(tmp_path, valor_b: str) -> None:  # type: ignore[no-untyped-def]
    r = Regra(tmp_path, 2, valor_b)  # a regra usa a `col_3`, e em fevereiro `col_3` é a dos 9999
    fev = _mes(r.m, "02/2030", 1)
    if valor_b != "{}":  # a `abs_col_3` de fevereiro também é de outra
        colunas_valor.criar_manual(r.m.store, r.m.data, fev, "col_3", "ABS")
    assert r.perguntas(fev) == [("col_3", "reconhecida", "col_2")]
    r.falta(fev)
    r.confirmar(fev, "col_2")
    assert r.perguntas(fev) == [("col_3", "lembrada", "col_2")]
    assert r.rodar(fev) == (CERTOS, [valor_b.format("col_2")])


@pytest.mark.parametrize("valor_b", VALORES)
def test_tres_meses_que_comecam_em_colunas_diferentes(tmp_path, valor_b: str) -> None:  # type: ignore[no-untyped-def]
    r = Regra(tmp_path, 2, valor_b)
    fev, mar = _mes(r.m, "02/2030", 4), _mes(r.m, "03/2030", 1)
    assert r.perguntas(fev) == [("col_3", "reconhecida", "col_5")]
    r.confirmar(fev, "col_5")
    assert r.rodar(fev)[0] == CERTOS
    assert r.perguntas(mar) == [("col_3", "lembrada", "col_2")]  # os mesmos títulos: já se sabe
    assert r.rodar(mar) == (CERTOS, [valor_b.format("col_2")])
    assert r.perguntas(r.base) == []
    assert r.rodar(r.base) == (CERTOS, [])


@pytest.mark.parametrize("valor_b", VALORES)
def test_mesmos_titulos_no_mesmo_lugar_nao_pergunta(tmp_path, valor_b: str) -> None:  # type: ignore[no-untyped-def]
    r = Regra(tmp_path, 2, valor_b)
    fev = _mes(r.m, "02/2030", 2)
    for b in (r.base, fev):
        assert r.perguntas(b) == []
        assert r.rodar(b) == (CERTOS, [])
        r.m.ingerir(b)
        assert r.perguntas(b) == []
        assert r.rodar(b) == (CERTOS, [])


@pytest.mark.parametrize("valor_b", VALORES)
def test_outros_titulos_com_o_nome_da_regra_pergunta_uma_vez(tmp_path, valor_b: str) -> None:  # type: ignore[no-untyped-def]
    r = Regra(tmp_path, 1, valor_b)
    r.m.marcar_monetaria(r.base, "col_2")
    fev, mar = _mes(r.m, "02/2030", 1, OUTROS), _mes(r.m, "03/2030", 1, OUTROS)
    assert r.perguntas(fev) == [("col_2", "reconhecida", "col_2")]
    r.falta(fev)
    r.confirmar(fev, "col_2")
    for b in (fev, mar):
        assert r.perguntas(b) == []
        assert r.rodar(b) == (CERTOS, [])  # nos detalhes, nada de "col_2 no lugar de col_2"
        r.m.ingerir(b)
        assert r.perguntas(b) == []
        assert r.rodar(b) == (CERTOS, [])
        # Confirmada, ela é dinheiro como na regra, também depois de "Ler de novo".
        assert {c["sqlite_name"]: c["is_monetary"] for c in r.m.bases.get_columns(b)}["col_2"]
    # Em Regras, é ali que se desfaz: removido o nome, o app pergunta de novo.
    [nome] = r.m.configs.get_conciliacao(  # type: ignore[index]
        r.regras["configConciliacaoId"])["outrosNomes"]
    assert (nome["coluna"], nome["titulo"]) == (r.valor, "")
    assert esquecer(r.m.store, nome["id"])
    assert r.perguntas(fev) == [("col_2", "reconhecida", "col_2")]


def test_a_resposta_repetida_ou_trocada_e_aceita(tmp_path) -> None:  # type: ignore[no-untyped-def]
    """A resposta que se perdeu é mandada de novo; outra janela pode corrigir a desta."""
    r = Regra(tmp_path, 1)
    fev = _mes(r.m, "02/2030", 1, OUTROS)
    for usar, depois in (("col_2", []), ("col_2", []), ("col_3", [("col_2", "lembrada", "col_3")]),
                         ("col_2", [])):
        r.confirmar(fev, usar)
        assert r.perguntas(fev) == depois


def test_o_nome_confirmado_para_os_titulos_da_regra_vale_mais_que_o_lugar(tmp_path) -> None:  # type: ignore[no-untyped-def]
    r = Regra(tmp_path, 1)
    fev = _mes(r.m, "02/2030", 2)
    r.confirmar(fev, "col_4")  # a pessoa disse que é a outra
    assert r.perguntas(_mes(r.m, "03/2030", 1)) == [("col_2", "lembrada", "col_3")]


def test_o_titulo_confirmado_numa_planilha_parecida_disputa_com_o_nome(tmp_path) -> None:  # type: ignore[no-untyped-def]
    """Preencher com a do nome levaria a confirmar a errada: nenhuma vem marcada."""
    r = Regra(tmp_path, 1)
    com_titulo = ["NumeroNF", "Periodo", "Total", "Taxa", "SIT_NF", "Obs"]
    fev = _mes(r.m, "02/2030", 1, com_titulo)
    r.confirmar(fev, "total")
    linhas = [["NumeroNF", "Periodo", "", "Total", "Taxa", "SIT_NF", "Obs"],
              ["1", "jan", 7, 100.5, 9999, "N", "ok"]]
    mar = r.m.base("FISCAL", linhas, nome="Livro", periodo="03/2030")
    [c] = r.m.conferir(r.m.a1, mar, **r.regras)["bases"][0]["colunas"]
    assert (c["situacao"], c["usar"]) == ("escolher", None)
    assert {s["coluna"] for s in c["sugestoes"][:2]} == {"col_2", "total"}
    r.confirmar(mar, "total")
    assert r.perguntas(mar) == [("col_2", "lembrada", "total")]


# ----------------------------------------------- o que se diz dela
def test_o_nome_removido_com_a_conciliacao_na_fila_diz_que_falta_conferir(tmp_path) -> None:  # type: ignore[no-untyped-def]
    r = Regra(tmp_path, 1, "abs_{}")
    fev = _mes(r.m, "02/2030", 1, OUTROS)
    r.confirmar(fev, "col_2")
    r.m.concil.create_job(r.m.corpo(r.m.a1, fev, **r.regras))
    [nome] = r.m.configs.get_conciliacao(  # type: ignore[index]
        r.regras["configConciliacaoId"])["outrosNomes"]
    esquecer(r.m.store, nome["id"])
    with pytest.raises(AssertionError) as e:
        r.m._rodar("jobs_conciliacao", r.m.concil.process)
    # A `col_2` existe na base: dizer que falta mandaria procurar o que está lá.
    assert ('Falta conferir, em Nova conciliação, qual coluna da base "Livro de Entradas, 02/2030" '
            'é a "Sem título, coluna C" da regra (valor).') in str(e.value)
    assert "não existe" not in str(e.value)


def test_a_conferencia_diz_que_nao_tem_titulo_e_a_letra(tmp_path) -> None:  # type: ignore[no-untyped-def]
    r = Regra(tmp_path, 2)
    outra = r.m.base("FISCAL", [["Loja", "Cidade"], ["x", 10.5]], nome="Livro", periodo="04/2030")
    fev = _mes(r.m, "02/2030", 1)

    def linha(b: int) -> dict[str, Any]:
        return next(c for x in r.m.conferir(r.m.a1, b, **r.regras)["bases"]
                    for c in x["colunas"] if c["coluna"] == "col_3")

    assert linha(outra)["situacao"] == "escolher" and linha(outra)["semTitulo"]
    pelo_lugar = {"titulo": "Sem título, coluna D", "tituloUsar": "Sem título, coluna C",
                  "semTitulo": True}
    assert pelo_lugar.items() <= {**linha(fev)}.items()
    r.confirmar(fev, "col_2")
    assert linha(fev)["situacao"] == "lembrada" and pelo_lugar.items() <= linha(fev).items()
    job = r.m.rodar(r.m.corpo(r.m.a1, fev, **r.regras))
    assert r.m.concil.get_with_metrics(job)["job"]["nomes"] == [  # type: ignore[index]
        {"lado": "b", "coluna": "col_3", "titulo": "Sem título, coluna D", "usada": "col_2",
         "tituloUsada": "Sem título, coluna C"}]


# ----------------------------------------------- a base da regra foi excluída
@pytest.mark.parametrize("valor_b", VALORES)
def test_sem_a_base_da_regra_e_sem_nada_lembrado_vale_o_nome(tmp_path, valor_b: str) -> None:  # type: ignore[no-untyped-def]
    r = Regra(tmp_path, 1, valor_b)
    r.m.bases.delete_base(r.base)
    fev = _mes(r.m, "02/2030", 1, OUTROS)
    assert r.perguntas(fev) == []
    assert r.rodar(fev) == (CERTOS, [])


@pytest.mark.parametrize("valor_b", VALORES)
def test_sem_a_base_da_regra_o_que_foi_lembrado_vale(tmp_path, valor_b: str) -> None:  # type: ignore[no-untyped-def]
    r = Regra(tmp_path, 2, valor_b)
    fev = _mes(r.m, "02/2030", 4)
    r.confirmar(fev, "col_5")
    r.m.bases.delete_base(r.base)
    mar = _mes(r.m, "03/2030", 1)  # tem uma `col_3`, a dos 9999
    assert r.perguntas(mar) == [("col_3", "lembrada", "col_2")]
    assert r.rodar(mar)[0] == CERTOS
    abr = _mes(r.m, "04/2030", 2, OUTROS)
    assert r.perguntas(abr) == [("col_3", "reconhecida", "col_3")]
    r.falta(abr)
    r.confirmar(abr, "col_3")
    assert r.perguntas(abr) == []
    assert r.rodar(abr) == (CERTOS, [])


# ----------------------------------------------- chave, várias bases e mapeamento
def test_a_coluna_da_chave_segue_a_mesma_regra(tmp_path) -> None:  # type: ignore[no-untyped-def]
    m = Meses(tmp_path)
    titulos = ["Livro", "", "", "VL_ICMS_ST"]

    def mes(periodo: str, inicio: int, cabecalho: list[str] = titulos) -> int:
        linhas = [cabecalho, *(["x", x[0], 9999, x[2]] for x in LINHAS_B)]
        return m.base("FISCAL", [[""] * (inicio - 1) + x for x in linhas], nome="Livro",
                      periodo=periodo, header_coluna_inicial=inicio)

    base = mes("01/2030", 2)
    keys = KeysService(m.store)
    a, b = (keys.create_key(nome="Só a nota", base_tipo=tipo, base_subtipo="x", columns=[c])["id"]
            for tipo, c in (("CONTABIL", "numeronf"), ("FISCAL", "col_2")))
    regra = m.configs.create_conciliacao_from_body({
        "nome": "r", "base_contabil_id": m.a1, "base_fiscal_id": base,
        "coluna_conciliacao_contabil": "valor", "coluna_conciliacao_fiscal": "vl_icms_st",
        "keys": [{"contabil_key_id": a, "fiscal_key_id": b}]})["id"]
    so_ela: dict[str, Any] = {"configConciliacaoId": regra, "etapas": ["conciliacao"]}
    for periodo, inicio, cabecalho, situacao, usar in (
            ("02/2030", 1, titulos, "reconhecida", "col_1"),
            ("03/2030", 2, ["Loja", *titulos[1:]], "reconhecida", "col_2")):
        mes_ = mes(periodo, inicio, cabecalho)
        [c] = m.conferir(m.a1, mes_, **so_ela)["bases"][0]["colunas"]
        assert (c["coluna"], c["papel"], c["situacao"], c["usar"]) == (
            "col_2", "chave", situacao, usar)
        with pytest.raises(ColunasAusentes):
            m.concil.create_job(m.corpo(m.a1, mes_, **so_ela))
        m.confirmar(m.a1, mes_, mes_, {"col_2": usar}, **so_ela)
        job = m.rodar(m.corpo(m.a1, mes_, **so_ela))
        assert m.situacao(job)["B"][0] == ("01_Conciliado", "Conciliado")


def test_cada_base_responde_por_si(tmp_path) -> None:  # type: ignore[no-untyped-def]
    r = Regra(tmp_path, 1)
    fev = _mes(r.m, "02/2030", 1, OUTROS)  # também tem `col_2`, que ninguém confirmou
    with pytest.raises(ColunasAusentes) as e:
        r.m.concil.create_job(r.m.corpo(r.m.a1, [r.base, fev], **r.regras))
    assert [f["baseId"] for f in e.value.faltas] == [fev]
    r.confirmar(fev, "col_2")
    r.m.rodar(r.m.corpo(r.m.a1, [r.base, fev], **r.regras))


@pytest.mark.parametrize("inicio,titulos,mapeados,motivo", [
    # A própria base da regra.
    (1, TITULOS, [["valor", "col_2"], ["historico", "abs_col_2"]], None),
    # A cópia daqui não se cria para o mapeamento.
    (2, TITULOS, [["valor", "col_3"]], "porque falta a coluna em uma delas"),
    # Nada diz que é a `col_2` daqui, e não se pergunta; a cópia, a base não tem.
    (1, OUTROS, [], "porque falta a coluna em uma delas ou, sem título, não dá para saber qual é"),
])
def test_o_mapeamento_nao_usa_outra_coluna_calado(  # type: ignore[no-untyped-def]
    tmp_path, inicio: int, titulos: list[str], mapeados: list[list[str]], motivo: str | None,
) -> None:
    m = Meses(tmp_path)
    base = _mes(m, "01/2030", 1)
    colunas_valor.criar_manual(m.store, m.data, base, "col_2", "ABS")
    mapa = m.configs.create_mapeamento(
        nome="m", base_contabil_id=m.a1, base_fiscal_id=base,
        mapeamentos=[{"coluna_contabil": "valor", "coluna_fiscal": "col_2"},
                     {"coluna_contabil": "historico", "coluna_fiscal": "abs_col_2"}])["id"]
    b = base if (inicio, titulos) == (1, TITULOS) else _mes(m, "02/2030", inicio, titulos)
    # O valor é uma coluna com título, e não decide nada sobre a do mapeamento.
    regras = {**_regra(m, base, "numeronf"), "configMapeamentoId": mapa}
    job = m.rodar(m.corpo(m.a1, b, **regras))
    foto = json.loads(m.store.query_one(  # type: ignore[index]
        "SELECT fotografia FROM jobs_conciliacao WHERE id=?", (job,))["fotografia"])
    assert foto["mapeamentos"] == mapeados
    avisos = [a["mensagem"] for a in m.avisos(job) if a["codigo"] == "MAPEAMENTO_PARCIAL"]
    assert len(avisos) == (motivo is not None)
    assert all(f"{motivo}." in a for a in avisos)


# ----------------------------------------------- com título, nada muda
def test_a_regra_de_colunas_com_titulo_nao_pergunta(tmp_path) -> None:  # type: ignore[no-untyped-def]
    m = Meses(tmp_path)
    b = m.base("FISCAL", [["", "Loja", *Meses.B1, ""], *(["", "x", *x, 1] for x in LINHAS_B)],
               nome="Livro", periodo="02/2030", header_coluna_inicial=2)
    assert m.conferir(m.a1, b)["bases"] == []
    job = m.rodar(m.corpo(m.a1, b))
    assert m.situacao(job)["B"][0] == ("01_Conciliado", "Conciliado")
