"""A Atribuição e as colunas sem título: ter uma com o mesmo nome interno não prova que é a mesma."""

from __future__ import annotations

from typing import Any

import pytest
from cenario import Cenario

from altool.services.atribuicoes import AtribuicaoService, Recusada
from altool.services.jobs import process_pending_once
from altool.services.keys import KeysService
from altool.services.nomes_de_coluna import colunas_da_planilha, lembrar

# Começando na coluna A: a nota é a `col_1`, e a `col_2` é o lote, com os mesmos números em outra ordem.
FISCAL = [["Filial", None, None, "CFOP"], ["F1", "1", "2", "1101"], ["F1", "2", "1", "1556"]]
CONTABIL = [["Nota", "Conta"], ["1", "111"], ["2", "222"]]
CERTAS, TROCADAS = ["111", "222"], ["222", "111"]


def deslocada(linhas: list[list], quantas: int = 1) -> list[list]:
    """A mesma tabela, começando mais à direita na planilha."""
    return [[None] * quantas + linha for linha in linhas]


class Copia(Cenario):
    """A conta vai da contábil para a fiscal, pela nota, que na fiscal não tem título."""

    def __init__(self, tmp_path: Any) -> None:
        super().__init__(tmp_path)
        self.keys = KeysService(self.store)
        self.svc = AtribuicaoService(self.store, self.data, self.keys)
        self.contabil = self.base("CONTABIL", CONTABIL, nome="Razão")
        self.par = self.criar_par(["nota"], ["col_1"])

    def criar_par(self, a: list[str], b: list[str]) -> dict[str, Any]:
        lados = [self.keys.create_key(nome="k", base_tipo=t, base_subtipo="x", columns=c)["id"]
                 for t, c in (("CONTABIL", a), ("FISCAL", b))]
        return self.keys.create_pair(nome="Nota", contabil_key_id=lados[0], fiscal_key_id=lados[1])

    def fiscal(self, linhas: list[list] = FISCAL, inicio: int = 1) -> int:
        return self.base("FISCAL", deslocada(linhas, inicio - 1), nome="Livro",
                         header_coluna_inicial=inicio)

    def regra(self, fiscal: int, par: dict[str, Any] | None = None) -> int:
        return int(self.configs.create_conciliacao_from_body({
            "nome": "Regra", "base_contabil_id": self.contabil, "base_fiscal_id": fiscal,
            "coluna_conciliacao_contabil": "conta", "coluna_conciliacao_fiscal": "cfop",
            "keys": [{"keys_pair_id": (par or self.par)["id"]}]})["id"])

    def criar(self, origem: int, destino: int, *colunas: str, tela: bool = True, **extra: Any) -> int:
        """`tela`: manda as colunas da chave, como a tela."""
        par = extra.pop("par", self.par)
        chave: dict[str, Any] = {"keysPairId": par["id"]}
        if tela:
            chave["colunas"] = self.keys.pair_columns(par["id"])
        return int(self.svc.create_run({
            "baseOrigemId": origem, "baseDestinoId": destino, "selectedColumns": list(colunas),
            "keysPairs": [chave], **extra})["id"])

    def rodar(self, run: int) -> dict[str, Any]:
        self.svc.start_run(run)
        assert process_pending_once(self.store, "atribuicao_runs", self.svc.process)
        return self.svc.get_run(run) or {}

    def valores(self, base: int, coluna: str) -> list[Any]:
        return [x.get(coluna) for x in self.bases.preview(base)["rows"]]

    def reler(self, base: int, linhas: list[list], inicio: int = 1) -> None:
        with self.store.tx() as con:
            con.execute("UPDATE bases SET arquivo_caminho=?, header_coluna_inicial=? WHERE id=?",
                        (str(self.arquivo(deslocada(linhas, inicio - 1))), inicio, base))
        self.ingerir(base)


@pytest.fixture
def c(tmp_path: Any) -> Copia:
    return Copia(tmp_path)


# ------------------------------------------------------------------ chave


def test_chave_sem_titulo_numa_planilha_que_comeca_uma_coluna_antes(c: Copia) -> None:
    """A chave é a nota de janeiro (`col_2`); em fevereiro, `col_2` é o lote."""
    par = c.criar_par(["nota"], ["col_2"])
    c.regra(c.fiscal(inicio=2), par)
    fev = c.fiscal()
    # Quem cria sem dizer as colunas da chave só fica sabendo ao rodar.
    run = c.rodar(c.criar(c.contabil, fev, "conta", par=par, tela=False))
    assert c.valores(fev, "conta") != TROCADAS
    assert c.valores(fev, "conta") == [None, None]
    assert run["status"] == "FAILED" and "Sem título, coluna C" in run["erro"]
    with pytest.raises(Recusada, match="Sem título, coluna C") as recusa:
        c.criar(c.contabil, fev, "conta", par=par)
    assert recusa.value.dados["codigo"] == "SEM_TITULO"


def test_chave_sem_titulo_sem_nada_que_a_prove(c: Copia) -> None:
    with pytest.raises(Recusada, match='"Nota".*Livro'):
        c.criar(c.contabil, c.fiscal(), "conta")


@pytest.mark.parametrize("inicio", [1, 2])
def test_chave_sem_titulo_com_os_titulos_da_base_da_regra(c: Copia, inicio: int) -> None:
    par = c.criar_par(["nota"], [f"col_{inicio}"])
    c.regra(c.fiscal(inicio=inicio), par)
    # Outra regra da mesma chave, com outra planilha, não atrapalha.
    c.regra(c.fiscal([x + ["y"] for x in FISCAL], inicio=inicio), par)
    fev = c.fiscal(inicio=inicio)
    assert c.rodar(c.criar(c.contabil, fev, "conta", par=par))["status"] == "DONE"
    assert c.valores(fev, "conta") == CERTAS


def test_chave_sem_titulo_confirmada_na_conciliacao(c: Copia) -> None:
    fev = c.fiscal()
    titulos = [x.titulo for x in colunas_da_planilha(c.store, fev)]

    def confirmar(posicao: int) -> None:
        with c.store.tx() as tx:
            lembrar(tx, [("chave", c.par["fiscal_key_id"])], "b", "col_1", titulos=titulos, titulo="",
                    posicao=posicao, nome=f"col_{posicao}", dinheiro=False, visto_em="Livro")

    confirmar(2)  # aqui, a coluna da chave é outra
    with pytest.raises(Recusada):
        c.criar(c.contabil, fev, "conta")
    confirmar(1)
    assert c.rodar(c.criar(c.contabil, fev, "conta"))["status"] == "DONE"
    assert c.valores(fev, "conta") == CERTAS


def test_chave_com_a_abs_de_uma_sem_titulo_segue_a_origem(c: Copia) -> None:
    par = c.criar_par(["nota"], ["abs_col_2"])
    jan, fev = c.fiscal(inicio=2), c.fiscal()
    for base in (jan, fev):
        c.bases.definir_coluna_valor(base, "col_2")
    c.regra(jan, par)
    with pytest.raises(Recusada, match="Sem título, coluna C"):
        c.criar(c.contabil, fev, "conta", par=par)
    assert c.rodar(c.criar(c.contabil, jan, "conta", par=par))["status"] == "DONE"
    assert c.valores(jan, "conta") == CERTAS


def test_chave_com_titulo_que_parece_nome_interno_continua_igual(c: Copia) -> None:
    fev = c.fiscal([["Filial", "Col 1"], ["F1", "1"], ["F1", "2"]])
    assert c.rodar(c.criar(c.contabil, fev, "conta"))["status"] == "DONE"
    assert c.valores(fev, "conta") == CERTAS


def test_a_base_da_regra_sem_titulo_nenhum_so_prova_para_ela_mesma(c: Copia) -> None:
    def crua(inicio: int) -> int:
        """O título que havia foi tirado: a leitura não deixa nenhuma planilha assim."""
        base = c.fiscal([["Filial", "x"], ["F1", "1"], ["F1", "2"]], inicio)
        with c.store.tx() as con:
            con.execute("UPDATE base_columns SET excel_name='' WHERE base_id=?", (base,))
        return base

    par = c.criar_par(["nota"], ["x"])
    jan = crua(1)
    c.regra(jan, par)
    with pytest.raises(Recusada):
        c.criar(c.contabil, crua(1), "conta", par=par)
    assert c.rodar(c.criar(c.contabil, jan, "conta", par=par))["status"] == "DONE"


# -------------------------------------------------------------- copiadas


@pytest.fixture
def pela_nota(c: Copia) -> Copia:
    """Da fiscal para a contábil, com uma chave que tem título nos dois lados."""
    c.par = c.criar_par(["nota"], ["nota"])
    return c


LIVRO = [["Nota", None, None, "fim"], ["1", "certo 1", "outro 1", "fim"],
         ["2", "certo 2", "outro 2", "fim"]]
MUDADO = [["Nota", "Lote", None, None, "fim"], ["1", "outro 1", "certo 1", "x", "fim"],
          ["2", "outro 2", "certo 2", "x", "fim"]]


def test_copiada_sem_titulo_chega_com_os_valores_certos(pela_nota: Copia) -> None:
    c = pela_nota
    livro = c.fiscal(LIVRO)
    for _ in range(2):  # de novo, por cima da que ela mesma trouxe
        assert c.rodar(c.criar(livro, c.contabil, "col_1"))["status"] == "DONE"
        assert c.valores(c.contabil, "col_1") == ["certo 1", "certo 2"]


def test_copiada_sem_titulo_com_a_base_lida_de_novo_antes_de_rodar(pela_nota: Copia) -> None:
    c = pela_nota
    livro = c.fiscal(LIVRO)
    run = c.criar(livro, c.contabil, "col_2")
    c.reler(livro, MUDADO)  # a `col_2` agora é a que era `col_1`
    feita = c.rodar(run)
    assert c.valores(c.contabil, "col_2") == [None, None]
    assert feita["status"] == "FAILED" and "Sem título, coluna C" in feita["erro"]
    # Com a planilha de antes de volta, ela roda.
    c.reler(livro, LIVRO)
    assert c.rodar(run)["status"] == "DONE"
    assert c.valores(c.contabil, "col_2") == ["outro 1", "outro 2"]


def test_copiada_sem_titulo_de_uma_atribuicao_de_versao_anterior(pela_nota: Copia) -> None:
    c = pela_nota
    livro = c.fiscal(LIVRO)
    intacta, relida = (c.criar(livro, c.contabil, "col_1") for _ in range(2))
    with c.store.tx() as con:
        con.execute("UPDATE atribuicao_runs SET fotografia=NULL, created_at=datetime('now', '+1 hour')")
    assert c.rodar(intacta)["status"] == "DONE"
    with c.store.tx() as con:
        con.execute("UPDATE atribuicao_runs SET created_at=datetime('now', '-1 hour') WHERE id=?",
                    (relida,))
    assert c.rodar(relida)["status"] == "FAILED"


def test_copiada_sem_titulo_escolhida_antes_da_ultima_leitura(pela_nota: Copia) -> None:
    c = pela_nota
    livro = c.fiscal(LIVRO)
    vista = c.bases.get_base(livro)["leituras"]
    c.reler(livro, MUDADO)
    with pytest.raises(Recusada, match="lida de novo"):
        c.criar(livro, c.contabil, "col_2", leiturasDaOrigem=vista)
    c.criar(livro, c.contabil, "nota", leiturasDaOrigem=vista)  # a com título, como sempre
    c.criar(livro, c.contabil, "col_2", leiturasDaOrigem=vista + 1)


@pytest.mark.parametrize("gravar", [True, False])
def test_copiada_sem_titulo_nao_vai_para_outra_do_destino(pela_nota: Copia, gravar: bool) -> None:
    c = pela_nota
    livro = c.fiscal(LIVRO)
    razao = c.base("CONTABIL", [["Nota", None, "Conta"], ["1", "a", "111"], ["2", "b", "222"]],
                   nome="Razão 2")
    with pytest.raises(Recusada, match='"Razão 2" já tem'):
        c.criar(livro, razao, "col_1", updateOriginalBase=gravar)
    assert c.valores(razao, "col_1") == ["a", "b"]


def test_copiada_sem_titulo_vai_para_a_mesma_do_destino(pela_nota: Copia) -> None:
    """As duas planilhas têm os mesmos títulos."""
    c = pela_nota
    razao = c.base("CONTABIL", [LIVRO[0], ["1", "a", "b", "fim"]], nome="Razão 2")
    assert c.rodar(c.criar(c.fiscal(LIVRO), razao, "col_1"))["status"] == "DONE"
    assert c.valores(razao, "col_1") == ["certo 1"]
