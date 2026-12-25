"""Dois meses do mesmo cliente inventado: os dados são os mesmos, e os cabeçalhos mudaram."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from cenario import Cenario

from altool.services import colunas_valor
from altool.services.keys import KeysService

LINHAS_A = [["1", "jan", 100.5, "", "venda"], ["2", "jan", 50.25, "", "compra"],
            ["3", "jan", 30.1, "", "frete"], ["4", "jan", -30.1, "3", "estorno do frete"]]
LINHAS_B = [["1", "jan", 100.5, "N", "ok"], ["2", "jan", 45.25, "N", "ok"],
            ["9", "jan", 70.1, "S", "anulada"]]


class Meses(Cenario):
    A1 = ["NumeroNF", "Periodo", "Valor", "Estorno c/", "Historico"]
    A2 = ["Número NF", "Período", "Valor", "Estorno c/", "Histórico"]
    B1 = ["NumeroNF", "Periodo", "VL_ICMS_ST", "SIT_NF", "Obs"]
    B2 = ["Número NF", "Período", "Valor do ICMS ST", "Indicador", "Obs."]
    CERTAS_A = {"numeronf": "n_mero_nf", "periodo": "per_odo"}
    CERTAS_B = {**CERTAS_A, "vl_icms_st": "valor_do_icms_st", "sit_nf": "indicador"}

    def __init__(self, tmp_path: Path, *, valor: tuple[str, str] = ("valor", "vl_icms_st")) -> None:
        super().__init__(tmp_path)
        self.a1 = self.mes("CONTABIL", self.A1, "01/2030")
        self.b1 = self.mes("FISCAL", self.B1, "01/2030")
        self.a2 = self.mes("CONTABIL", self.A2, "02/2030")
        self.b2 = self.mes("FISCAL", self.B2, "02/2030")
        # Na Base A, só a cópia do botão troca o sinal de "Valor": o mês da regra tem de tê-la.
        if valor[0] == "inverter_valor":
            for base, coluna in ((self.a1, "valor"), (self.b1, "vl_icms_st")):
                colunas_valor.criar_manual(self.store, self.data, base, coluna, "INVERTER")

        keys = KeysService(self.store)
        self.chave_a, self.chave_b = (int(keys.create_key(
            nome="Nota", base_tipo=tipo, base_subtipo="x", columns=["numeronf", "periodo"])["id"])
            for tipo in ("CONTABIL", "FISCAL"))
        self.par = int(keys.create_pair(
            nome="Nota", contabil_key_id=self.chave_a, fiscal_key_id=self.chave_b)["id"])
        self.regra = int(self.configs.create_conciliacao_from_body({
            "nome": "Regra", "base_contabil_id": self.a1, "base_fiscal_id": self.b1,
            "coluna_conciliacao_contabil": valor[0], "coluna_conciliacao_fiscal": valor[1],
            "keys": [{"keys_pair_id": self.par}]})["id"])
        self.estorno = int(self.configs.create_estorno(
            nome="Estorno", base_id=self.a1, coluna_a="estorno_c_", coluna_b="numeronf",
            coluna_soma="valor")["id"])
        self.cancelamento = int(self.configs.create_cancelamento(
            nome="Cancelamento", base_id=self.b1, coluna_indicador="sit_nf", valor_cancelado="S",
            valor_nao_cancelado="N")["id"])
        self.mapeamento = int(self.configs.create_mapeamento(
            nome="Mapeamento", base_contabil_id=self.a1, base_fiscal_id=self.b1,
            mapeamentos=[{"coluna_contabil": "historico", "coluna_fiscal": "obs"}])["id"])

    def mes(self, tipo: str, cabecalho: list[str], periodo: str, linhas: list | None = None) -> int:
        nome, dados = (("Razão", LINHAS_A) if tipo == "CONTABIL"
                       else ("Livro de Entradas", LINHAS_B))
        return self.base(tipo, [cabecalho, *(dados if linhas is None else linhas)],
                         nome=nome, periodo=periodo)

    def regra_com(self, *, valor: tuple[str, str]) -> int:
        """Outra regra de conciliação, com a mesma chave e as mesmas bases."""
        return int(self.configs.create_conciliacao_from_body({
            "nome": "Outra regra", "base_contabil_id": self.a1, "base_fiscal_id": self.b1,
            "coluna_conciliacao_contabil": valor[0], "coluna_conciliacao_fiscal": valor[1],
            "keys": [{"keys_pair_id": self.par}]})["id"])

    def corpo(self, a: int | list[int], b: int | list[int], **extra: Any) -> dict[str, Any]:
        """O corpo da API com as três etapas e as quatro regras."""
        return {
            "nome": "job", "etapas": ["estorno", "cancelamento", "conciliacao"],
            "configConciliacaoId": self.regra, "configEstornoId": self.estorno,
            "configCancelamentoId": self.cancelamento, "configMapeamentoId": self.mapeamento,
            "basesContabeis": a if isinstance(a, list) else [a],
            "basesFiscais": b if isinstance(b, list) else [b],
            **extra,
        }

    def conferir(self, a: int | list[int], b: int | list[int], **extra: Any) -> dict[str, Any]:
        return self.concil.conferir_nomes(self.corpo(a, b, **extra))

    def confirmar(
        self, a: int | list[int], b: int | list[int], base: int, certas: dict[str, str],
        **extra: Any,
    ) -> dict[str, Any]:
        """Confirma {coluna da regra: a da `base`} e devolve a nova conferência."""
        return self.concil.confirmar_nomes({**self.corpo(a, b, **extra), "confirmadas": [
            {"baseId": base, "coluna": coluna, "usar": usar} for coluna, usar in certas.items()]})

    def situacoes(
        self, a: int | list[int], b: int | list[int], **extra: Any
    ) -> dict[int, dict[str, str]]:
        """{base: {coluna: situação}}, só com o que mudou de nome."""
        return {x["baseId"]: {c["coluna"]: c["situacao"] for c in x["colunas"]}
                for x in self.conferir(a, b, **extra)["bases"]}
