"""Nova conciliação: com regra ou base diferente da que a tela mostrou, nada é criado."""

from __future__ import annotations

import json
from typing import Any

import pytest
from cenario import Cenario
from fastapi.testclient import TestClient

from altool.api.app import create_app
from altool.services.tela_atrasada import TelaAtrasada

NOTAS = [["Nota", "Valor", "Outro"], ["1", 10, 11], ["2", 20, 22]]
DEPOIS = "Confira e concilie de novo."


class Nova(Cenario):
    def __init__(self, tmp_path) -> None:  # type: ignore[no-untyped-def]
        super().__init__(tmp_path)
        self.a = self.base("CONTABIL", NOTAS, nome="Razão", periodo="11/2025")
        self.b = self.base("FISCAL", NOTAS, nome="Livro", periodo="11/2025")
        self.regra = self.configs.create_conciliacao(
            nome="Geral", base_contabil_id=self.a, base_fiscal_id=self.b,
            chaves_contabil={"CHAVE_1": ["nota"]}, chaves_fiscal={"CHAVE_1": ["nota"]},
            coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="valor")["id"]
        self.estorno = self.configs.create_estorno(
            nome="Por nota", coluna_a="nota", coluna_b="outro", coluna_soma="valor")["id"]
        self.cancelamento = self.configs.create_cancelamento(
            nome="Canceladas", coluna_indicador="outro", valor_cancelado="S")["id"]
        self.mapeamento = self.configs.create_mapeamento(
            nome="Pares", base_contabil_id=self.a, base_fiscal_id=self.b,
            mapeamentos=[{"coluna_contabil": "outro", "coluna_fiscal": "outro"}])["id"]

    def tela(self) -> dict[str, Any]:
        """O que a tela tem agora, pelo caminho que ela usa."""
        cfg = self.configs
        dados = {
            "regras": {"conciliacao": cfg.list_conciliacao()[0], "estorno": cfg.list_estorno()[0],
                       "cancelamento": cfg.list_cancelamento()[0],
                       "mapeamento": cfg.list_mapeamento()[0]},
            "bases": [{k: b[k] for k in ("id", "nome", "periodo", "leituras")}
                      for b in self.bases.list_bases()["data"]]}
        return json.loads(json.dumps(dados))  # type: ignore[no-any-return]

    def pedido(self, mostrado: dict[str, Any] | None = None, **extra: Any) -> dict[str, Any]:
        return {"nome": "n", "etapas": ["estorno", "cancelamento", "conciliacao"],
                "configConciliacaoId": self.regra, "configEstornoId": self.estorno,
                "configCancelamentoId": self.cancelamento, "configMapeamentoId": self.mapeamento,
                "basesContabeis": [self.a], "basesFiscais": [self.b],
                **({"mostrado": mostrado} if mostrado else {}), **extra}

    def quantas(self) -> int:
        return int(self.concil.list_jobs()["total"])

    def sql(self, comando: str, *valores: Any) -> None:
        with self.store.tx() as con:
            con.execute(comando, valores)


@pytest.fixture
def c(tmp_path) -> Nova:  # type: ignore[no-untyped-def]
    return Nova(tmp_path)


def test_sem_mudanca_cria(c: Nova) -> None:
    c.concil.create_job(c.pedido(c.tela()))
    assert c.quantas() == 1


@pytest.mark.parametrize("comando,dito", [
    ("UPDATE configs_conciliacao SET limite_diferenca_imaterial=5",
     'A regra de conciliação "Geral" mudou em Regras: a diferença aceita.'),
    ("""UPDATE configs_conciliacao SET chaves_fiscal='{"CHAVE_1": ["outro"]}', """
     "coluna_conciliacao_fiscal='outro', inverter_sinal_fiscal=1",
     'A regra de conciliação "Geral" mudou em Regras: as chaves, o valor comparado e o sinal.'),
    ("UPDATE configs_estorno SET coluna_soma='outro'",
     'A regra de estorno "Por nota" mudou em Regras: as colunas.'),
    ("UPDATE configs_estorno SET ativa=0", 'A regra de estorno "Por nota" foi desativada em Regras.'),
    ("DELETE FROM configs_estorno", 'A regra de estorno "Por nota" foi excluída em Regras.'),
    ("UPDATE configs_cancelamento SET valor_cancelado='X'",
     'A regra de cancelamento "Canceladas" mudou em Regras: o que indica a nota cancelada.'),
    ("UPDATE configs_mapeamento_bases SET mapeamentos='[]'",
     'O mapeamento "Pares" mudou em Regras: os pares de colunas.'),
    ("DELETE FROM configs_mapeamento_bases", 'O mapeamento "Pares" foi excluído em Regras.'),
    ("UPDATE bases SET leituras=leituras+1 WHERE tipo='FISCAL'", 'A base "Livro" foi lida de novo.'),
    ("UPDATE bases SET periodo='12/2025' WHERE tipo='FISCAL'",
     'O período da base "Livro" agora é 12/2025.'),
    ("UPDATE bases SET periodo=NULL WHERE tipo='FISCAL'", 'A base "Livro" ficou sem período.'),
    ("DELETE FROM bases WHERE tipo='FISCAL'", 'A base "Livro" foi excluída.'),
])
def test_o_que_mudou_em_outra_janela_e_dito_e_nada_e_criado(c: Nova, comando: str, dito: str) -> None:
    pedido = c.pedido(c.tela())
    c.sql(comando)
    with pytest.raises(TelaAtrasada) as e:
        c.concil.create_job(pedido)
    assert str(e.value) == f"{dito} {DEPOIS}"
    assert c.quantas() == 0


def test_chave_mudada_ou_em_outra_ordem(c: Nova) -> None:
    lados = [c.configs._keys.create_key(nome="k", base_tipo=t, base_subtipo="x", columns=["nota"])["id"]
             for t in ("CONTABIL", "FISCAL")]
    par = c.configs._keys.create_pair(nome="p", contabil_key_id=lados[0], fiscal_key_id=lados[1])
    outro = c.configs._keys.create_pair(nome="q", contabil_key_id=lados[0], fiscal_key_id=lados[1])
    c.regra = c.configs.create_conciliacao_from_body({
        "nome": "Com par", "base_contabil_id": c.a, "base_fiscal_id": c.b,
        "coluna_conciliacao_contabil": "valor", "coluna_conciliacao_fiscal": "valor",
        # Com nome de número, o JavaScript troca a ordem das chaves do objeto.
        "keys": [{"keys_pair_id": par["id"], "key_identifier": "2"},
                 {"keys_pair_id": outro["id"], "key_identifier": "1"}]})["id"]
    tela = c.tela()
    regra = tela["regras"]["conciliacao"]
    for lado in ("chaves_contabil", "chaves_fiscal"):
        regra[lado] = dict(sorted(regra[lado].items()))
    c.concil.create_job(c.pedido(tela))
    dito = "Com par\" mudou em Regras: as chaves. "
    c.sql("UPDATE configs_conciliacao_keys SET ordem=-1 WHERE key_identifier='1'")
    with pytest.raises(TelaAtrasada, match=dito):
        c.concil.create_job(c.pedido(tela))
    c.sql("UPDATE configs_conciliacao_keys SET ordem=9 WHERE key_identifier='1'")
    c.configs._keys.update_key(lados[1], {"columns": ["outro"]})
    with pytest.raises(TelaAtrasada, match=dito):
        c.concil.create_job(c.pedido(tela))
    assert c.quantas() == 1


def test_o_nome_e_o_que_a_rodada_nao_usa_nao_impedem(c: Nova) -> None:
    pedido = c.pedido(c.tela())
    pedido["etapas"] = ["conciliacao"]
    c.sql("UPDATE configs_conciliacao SET nome='Outro nome', updated_at=datetime('now', '+1 hour')")
    c.sql("UPDATE configs_estorno SET ativa=0")
    c.concil.create_job(pedido)
    c.concil.create_job(c.pedido())  # quem não diz o que mostrou fica como antes


def test_o_mesmo_envio_de_novo_devolve_a_que_ja_existe(c: Nova) -> None:
    """A resposta da primeira pode ter se perdido."""
    pedido = c.pedido(c.tela(), identificador="a1")
    primeira = c.concil.create_job(pedido)
    c.sql("UPDATE configs_estorno SET ativa=0")
    assert c.concil.create_job(pedido)["id"] == primeira["id"]
    assert c.quantas() == 1
    c.concil.create_job(c.pedido(identificador="b2"))
    c.concil.create_job(c.pedido())
    c.concil.create_job(c.pedido())
    assert c.quantas() == 4
    assert "identificador" not in primeira


@pytest.mark.parametrize("status", ["PENDING", "RUNNING"])
def test_base_que_passou_a_ser_lida_de_novo_impede_ate_terminar(c: Nova, status: str) -> None:
    """`leituras` só cresce no fim: até lá, o número é o que a tela mostrou."""
    pedido = c.pedido(c.tela())
    c.bases.enqueue_ingest(c.b, reler=True)
    c.sql("UPDATE ingest_jobs SET status=? WHERE status='PENDING'", status)
    with pytest.raises(TelaAtrasada) as e:
        c.concil.create_job(pedido)
    assert str(e.value) == f'A base "Livro" está sendo lida de novo. {DEPOIS}'
    assert c.quantas() == 0
    c.sql("UPDATE ingest_jobs SET status='PENDING' WHERE status='RUNNING'")
    c.ingerir(c.b)
    c.concil.create_job(c.pedido(c.tela()))
    assert c.quantas() == 1


def test_a_base_que_a_tela_ja_mostrava_sendo_lida_nao_impede(c: Nova) -> None:
    c.bases.enqueue_ingest(c.b, reler=True)
    tela = c.tela()
    for base in tela["bases"]:
        if base["id"] == c.b:
            del base["leituras"]
    c.concil.create_job(c.pedido(tela))
    assert c.quantas() == 1


def test_pela_api_a_recusa_tem_codigo(c: Nova) -> None:
    pedido = c.pedido(c.tela())
    c.sql("UPDATE configs_estorno SET ativa=0")
    r = TestClient(create_app(store=c.store, data=c.data)).post("/api/conciliacoes", json=pedido)
    assert (r.status_code, r.json()["codigo"]) == (409, "TELA_ATRASADA")
    assert r.json()["error"].startswith('A regra de estorno "Por nota" foi desativada')
