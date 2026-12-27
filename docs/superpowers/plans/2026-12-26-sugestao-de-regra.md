# Sugestão de regra: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** em Nova conciliação, o app cruza as duas bases marcadas, propõe chave, valor, cancelamento e estorno com a prova de cada parte, e salva tudo de uma vez quando a pessoa confirma.

**Architecture:** `engine/cruzamento.py` faz as contas em SQL, num cursor de leitura com tabelas temporárias. `services/sugestao_de_regra.py` monta a proposta e a salva numa transação; `services/buscas.py` roda uma busca por vez numa thread, com cancelamento por `interrupt()`. A tela pede, acompanha por consulta repetida e mostra a proposta num painel lateral.

**Tech Stack:** Python, FastAPI, DuckDB, SQLite, pytest; React 18, TanStack Query 5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-sugestao-de-regra-design.md`. Ela manda; onde o plano divergir, vale a spec.

## Global Constraints

- O motor de conciliação não muda. Nenhuma tabela nova. Nenhuma dependência nova.
- Normalização e leitura de valor: só `engine/sql_chaves.py` e `engine/sql_valores.py`, com as marcas de dinheiro e `usa_ponto_milhar` que a conciliação usaria.
- A busca lê por `DuckDBStore.ler()`, nunca por `use()`: não segura a trava. Colunas criadas pelo app (`do_app`) ficam de fora.
- Limites: 100 valores em comum; 50% do lado menor; 99% das notas e 99% das linhas com par; 0,1% de perda nas que batem; no máximo 3 colunas de proteção; valor claro com 50% das notas em comum e a segunda com menos da metade da primeira; R$ 1,00. Ficam em constantes no topo de `engine/cruzamento.py`.
- Toda contagem mostrada é exata; amostra só descarta candidatos.
- Meta: 30 s para 39 mil × 429 mil linhas com 4 threads, dentro do `memory_limit` de 1 GB.
- Nada é salvo sem clique. Valor em dúvida nunca vem marcado.
- Textos de tela e mensagens em pt-BR, curtos, como os que já existem. Coluna sem título pela letra (`titulos.sem_titulo`; `tituloDa` na tela).
- Repositório público: só dados e nomes inventados em testes, commits e documentos.
- `ruff` limpo; `mypy src` com no máximo 89 erros; `eslint` com 0 erros. Tudo passa no Windows.
- Commits terminam com `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. **Planilha com chave pronta do contador** (`período_divisão_nota` e a mesma com o valor): a proposta traz as partes, nunca a junção (Tarefa 1).
2. **Parte da chave vazia em algumas linhas:** a nota segue em comum por outra linha, mas linhas saem da conta; a proteção tem de ser recusada (Tarefa 2).
3. **Colunas de valor idênticas ou quase:** as idênticas viram uma opção, e o quase empate nunca vem marcado (Tarefa 2).
4. **Base relida ou excluída entre procurar e salvar:** nada é criado (Tarefa 5).
5. **Regra antiga única de estorno** com estorno desmarcado na proposta: a etapa fica desmarcada em Nova conciliação (Tarefa 8).

## Arquivos

| Arquivo | O que faz |
|---|---|
| `backend/src/altool/engine/cruzamento.py` (novo) | Contas em SQL: ligação, proteções, valor, sinal |
| `backend/src/altool/services/sugestao_de_regra.py` (novo) | Monta a proposta com títulos; salva |
| `backend/src/altool/services/buscas.py` (novo) | Uma busca por vez, espera, cancelamento |
| `backend/src/altool/api/routers/sugestao_de_regra.py` (novo) | Quatro rotas |
| `backend/src/altool/tools/gabarito.py` | Opção `--sugerida` |
| `apps/client/src/services/sugestaoDeRegraService.ts` (novo) | Tipos e chamadas |
| `apps/client/src/pages/conciliacoes/sugestao/` (nova) | `useSugestao.ts`, `PainelDaSugestao.tsx`, `proposta.ts` |
| `RegrasDaNova.tsx`, `FormularioDaNova.tsx`, `PainelLateral.tsx` | O convite, aplicar a regra salva, painel mais largo |

---

### Task 1: A ligação entre as bases

**Files:** Create `backend/src/altool/engine/cruzamento.py`, `backend/tests/test_cruzamento.py`.

**Interfaces — Produces:**

```python
@dataclass(frozen=True)
class Lado:
    tabela: str
    colunas: tuple[str, ...]          # da planilha, na ordem dela; sem as do app
    dinheiro: frozenset[str]          # marcadas na base ou `parecem_dinheiro`
    monetarias: frozenset[str]        # só as marcadas: comparam por valor na chave
    milhar: frozenset[str]            # `usa_ponto_milhar`

Par = tuple[str, str]                 # (coluna de A, coluna de B)

@dataclass(frozen=True)
class Ligacao:
    par: Par
    em_comum: int; de_a: int; de_b: int   # valores distintos

def ligacoes(con, a: Lado, b: Lado) -> list[Ligacao]   # a melhor antes; vazia se nenhuma serve
```

Regras da spec 5.1. Peso da ordem: `em_comum / min(de_a, de_b) * ln(em_comum + 1)`; empate pela posição na planilha, em A e depois em B. Detectar "contém o valor" e "junta outras" numa amostra (`na_amostra_sql`): a coluna é descartada se, em 95% das linhas preenchidas da amostra, o texto dela contém, entre separadores (`_`, `-`, `/`, `|`, `.` ou espaço), o valor normalizado da linha numa coluna de dinheiro, ou o de duas ou mais outras colunas não constantes. A que junta outras só volta se não sobrar candidato; a que contém o valor não volta nunca.

- [ ] **Step 1: testes que falham**, com tabelas criadas direto no DuckDB (120 ou mais notas):
  - `test_acha_a_nota_com_zeros_a_esquerda`: `000123` × `123` → `ligacoes(...)[0].par == ("nota", "nf")` e as três contagens exatas.
  - `test_coluna_de_poucos_codigos_nao_ganha`: 5 códigos iguais dos dois lados → não aparece.
  - `test_chave_pronta_perde_para_as_partes`: com `chave = periodo_divisao_nota` dos dois lados → a primeira é a nota, e `chave` não está na lista.
  - `test_so_a_chave_pronta_liga`: sem coluna de nota em B → a primeira é `("chave", "chave")`.
  - `test_chave_com_o_valor_nunca_aparece`: `periodo_nota_valor`, mesmo sendo a única ligação → `[]`.
  - `test_menos_de_100_ou_de_metade_nao_liga`: 99 em comum → `[]`; 100 em comum de 201 → `[]`; 100 de 200 → uma.
  - `test_empate_vem_na_ordem_da_planilha`.
- [ ] **Step 2:** `backend/.venv/bin/python -m pytest tests/test_cruzamento.py` → FAIL, módulo não existe.
- [ ] **Step 3: implementar.** Contar distintos com `approx_count_distinct` só para pular colunas constantes ou vazias; os valores distintos de cada coluna vão para uma tabela temporária `(coluna, valor)` por lado, e a junção dá as contagens exatas.
- [ ] **Step 4:** os testes passam; `ruff` e `mypy` como nas restrições.
- [ ] **Step 5:** commit `feat: o app acha que colunas ligam as duas bases`.

### Task 2: Proteções, valor e sinal

**Files:** Modify `engine/cruzamento.py`, `tests/test_cruzamento.py`.

**Interfaces — Consumes:** `Lado`, `Par`, `ligacoes`. **Produces:**

```python
@dataclass(frozen=True)
class Contagem:
    notas_a: int; em_comum: int       # grupos da chave: os de A, e os que existem nos dois
    linhas_a: int; linhas_b: int      # linhas com par, de cada lado

@dataclass(frozen=True)
class OpcaoDeValor:
    a: str; b: str
    iguais_a: tuple[str, ...]; iguais_b: tuple[str, ...]   # colunas de conteúdo idêntico
    batem: int; trocado: int          # notas que batem com o mesmo sinal e com o sinal trocado

@dataclass(frozen=True)
class Valores:
    opcoes: tuple[OpcaoDeValor, ...]  # até 5, por max(batem, trocado)
    clara: bool

def contar(con, a: Lado, b: Lado, chave: Sequence[Par]) -> Contagem
def valores(con, a: Lado, b: Lado, chave: Sequence[Par], pedida: Par | None = None) -> Valores
    # `pedida`: a que a pessoa escolheu à mão; vem sempre nas opções, mesmo sem parecer dinheiro
def protecoes(con, a: Lado, b: Lado, principal: Par) -> list[Par]
```

Regras da spec 5.2 e 5.3. "Notas que batem" exclui o grupo em que um dos lados soma zero. Candidata a proteção: par com 1 a 200 valores distintos de cada lado, nenhum de dinheiro nem descartado na Tarefa 1; mesmo título dobrado (`domain.nomes_de_coluna.dobrar`) vem antes. As três condições valem para o conjunto, testado a cada coluna acrescentada. A coluna de período é a de título que contém "periodo" ou a que tem todos os valores lidos por `normalizar_periodo`.

- [ ] **Step 1: testes que falham:**
  - `test_divisao_protege_a_nota_repetida`: uma nota em duas divisões de B → `protecoes` traz divisão.
  - `test_periodo_constante_entra`; `test_no_maximo_tres`.
  - `test_protecao_que_discorda_fica_de_fora`: 2% das notas com outra divisão → fora; 1% → dentro.
  - `test_parte_vazia_derruba_a_protecao`: divisão vazia em 2% das linhas de B, sem que nenhuma nota saia do comum → fora.
  - `test_protecao_que_tira_valor_fica_de_fora`: com valor claro, menos 0,2% das que batem → fora.
  - `test_valor_claro`: 90% × 2% → `clara` e a primeira certa; `test_quase_empate_nao_e_claro`: 73% × 72% → não; `test_metade_e_o_limite`: 50% entra, 49% não.
  - `test_identicas_viram_uma_opcao`; `test_sinal_trocado`: `trocado > batem`.
  - `test_a_pedida_vem_nas_opcoes_mesmo_fora_das_5`; `test_sem_dinheiro_num_lado_nao_ha_opcao`.
  - `test_nota_de_soma_zero_nao_e_prova`; `test_valor_brasileiro_em_texto`: `1.234,56`.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3: implementar.** Somar todas as colunas de valor por chave numa única passada por lado, numa tabela temporária, e comparar os pares numa única junção.
- [ ] **Step 4:** testes passam. **Step 5:** commit `feat: a chave ganha proteção e o valor sai da soma por nota`.

### Task 3: A proposta

**Files:** Create `services/sugestao_de_regra.py`, `tests/test_sugestao_de_regra.py` (com `Cenario`).

**Interfaces — Produces:**

```python
class SemProposta(ValueError): ...    # a mensagem vai para a tela

class SugestaoDeRegra:
    def __init__(self, store, data, keys: KeysService, configs: ConfigsService) -> None
    def escolher_bases(self, a: list[int], b: list[int]) -> Escolhidas   # .a, .b: ids; .aviso: str | None
    def montar(self, con, a: int, b: int, *, chave: list[Par] | None = None, valor: Par | None = None,
               andamento: Callable[[str], None] = ...) -> dict[str, Any]
```

`montar` devolve, em JSON:

```text
bases: {a: {id, nome, periodo, leituras}, b: {...}}   aviso: str | null   nome: str
chave: [{a, b, tituloA, tituloB, principal: bool}]
contagem: {notasA, emComum, linhasA, linhasB, perdidas}       # perdidas: contra só a principal
valor: {clara, opcoes: [{a, b, tituloA, tituloB, iguaisA, iguaisB, batem, inverter}]}
cancelamento: {coluna, titulo, valores: [{valor, linhas}], cancelado: str | null} | null
estorno: {estornoC, documento, soma, titulos: {...}, citados, comPar, marcada: bool} | null
```

Com `chave`, não procura nem acrescenta colunas: conta e refaz o valor (spec 6, trocar algo da chave). `andamento` recebe "Procurando a ligação entre as bases", "Conferindo período e divisão" e "Comparando os valores".

- [ ] **Step 1: testes que falham:**
  - `test_proposta_inteira`: nota + período + divisão, valor claro, `S`/`N` e estorno com par → o dicionário acima, com as contagens exatas.
  - `test_quase_empate_vem_sem_escolha`; `test_sinal_trocado_liga_o_inverter`.
  - `test_cancelamento_so_pelo_titulo_e_com_2_ou_3_valores`; `test_valor_cancelado_desconhecido_fica_nulo` (`1`/`0`).
  - `test_estorno_sem_prova_vem_desmarcado` e `test_estorno_com_prova_vem_marcado`.
  - `test_sem_ligacao`: `SemProposta("Nenhuma coluna liga estas duas bases…")`.
  - `test_periodo_mais_novo_em_comum`: A com 01 e 02, B só com 01 → as duas de 01; sem período em comum → a importada por último de cada lado, com `aviso`.
  - `test_sem_coluna_de_dinheiro`: a chave vem, `opcoes` vazio e `clara` falso; `test_valor_pedido_vem_contado`.
  - `test_chave_trocada_refaz_a_conta`; `test_coluna_sem_titulo_pela_letra`; `test_colunas_do_app_ficam_de_fora`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** passam. **Step 5:** commit `feat: o app monta a proposta de regra com a prova de cada parte`.

### Task 4: Rodar, esperar e cancelar

**Files:** Create `services/buscas.py`, `api/routers/sugestao_de_regra.py`, `tests/test_buscas.py`, `tests/test_sugestao_de_regra_api.py`; modify `api/app.py`.

**Interfaces — Produces:**

```python
class Buscas:
    def __init__(self, store, data, sugestao: SugestaoDeRegra) -> None
    def comecar(self, a: list[int], b: list[int], chave: list[Par] | None, valor: Par | None) -> str   # id; cancela a anterior
    def ver(self, busca: str) -> dict | None   # {estado, etapa, proposta, erro}
    def cancelar(self, busca: str) -> None
    def parar(self) -> None                    # ao fechar o app
```

`estado`: `esperando`, `procurando`, `pronta`, `falhou` ou `cancelada`. Só a última busca fica guardada, em memória.

| Rota | Corpo | Resposta |
|---|---|---|
| `POST /api/sugestao-de-regra` | `{a: [id], b: [id], chave?: [[a, b]], valor?: [a, b]}` | 202 `{id}`; 400 se falta base lida num lado |
| `GET /api/sugestao-de-regra/{id}` | | o de `ver`; 404 se não é a última |
| `DELETE /api/sugestao-de-regra/{id}` | | 204, sempre |

A busca espera enquanto há linha `EM_ANDAMENTO` em `ingest_jobs` ou `jobs_conciliacao`. Entre uma consulta e outra, confere de novo: apareceu uma, termina `cancelada`, com `erro` "Uma conciliação começou. Procure de novo quando ela terminar." Erro do DuckDB por memória vira `SEM_MEMORIA`; outra falha vai para o log só com o tipo dela, porque a mensagem pode ter dado do cliente.

- [ ] **Step 1: testes que falham:**
  - `test_pronta_com_a_proposta`; `test_a_segunda_cancela_a_primeira`; `test_cancelar_interrompe_a_consulta` (termina em menos de 2 s com uma consulta que levaria mais).
  - `test_espera_a_conciliacao_em_curso`; `test_conciliacao_no_meio_cancela`.
  - `test_nao_segura_a_trava`: com a busca parada no meio, `data.use()` noutra thread entra em menos de 1 s.
  - `test_falha_nao_leva_dado_para_o_log`; `test_fechar_o_app_para_a_busca`.
  - API: os códigos e corpos da tabela.
- [ ] **Step 2:** FAIL. **Step 3:** implementar, com thread `daemon`. **Step 4:** passam. **Step 5:** commit `feat: a busca da regra roda sem travar o app e pode ser cancelada`.

### Task 5: Salvar tudo ou nada

**Files:** Modify `services/sugestao_de_regra.py`, o router e os dois testes.

**Interfaces — Produces:** `SugestaoDeRegra.salvar(corpo) -> {"conciliacao": id, "estorno": id | None, "cancelamento": id | None}` e `POST /api/sugestao-de-regra/salvar` (201; 400 `ValueError`; 409 `{"error", "codigo": "BASE_MUDOU"}`).

```text
corpo: {nome, bases: {a: {id, leituras}, b: {id, leituras}}, chave: [[a, b]],
        valor: {a, b, inverter}, estorno?: {estornoC, documento, soma},
        cancelamento?: {coluna, cancelado}}
```

Usa `KeysService.create_key/create_pair` e `ConfigsService.create_*` dentro de um `store.tx()`, que aninha. Nome das chaves e do par: os títulos das colunas unidos por " + ". Limite: `1.0`. Reaproveita a chave de mesmas colunas, na mesma ordem, com o mesmo `base_tipo` e `base_subtipo`, e o par das duas. Valor de não cancelada: o outro valor mais comum da coluna.

- [ ] **Step 1: testes que falham:**
  - `test_salva_e_concilia`: a regra salva roda e dá a situação esperada linha a linha; igual à mesma regra feita à mão.
  - `test_reaproveita_chave_e_par`: salvar duas vezes → 2 regras, 1 par, 2 chaves; outro subtipo → chave nova.
  - `test_erro_no_meio_nao_deixa_sobras`: `create_cancelamento` falha → as cinco tabelas como antes.
  - `test_base_relida_ou_excluida_nao_salva`: 409, e nada criado.
  - `test_recusa`: nome vazio, chave vazia, coluna que a base não tem, coluna repetida na chave → 400, com frase.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** passam. **Step 5:** commit `feat: salvar a regra proposta cria tudo ou nada`.

### Task 6: Prova com os meses reais

**Files:** Modify `tools/gabarito.py`, `tests/test_gabarito.py`; modify `engine/cruzamento.py` se a medição pedir.

**Interfaces — Produces:** `python -m altool.tools.gabarito <pasta> --sugerida`: usa a chave de `SugestaoDeRegra.montar` no lugar da do `caso.toml` e mantém valor, estorno e cancelamento dele. Diz a chave proposta, se o valor é claro e em que posição está o do contador.

- [ ] **Step 1:** `test_sugerida_usa_a_chave_proposta`, com um caso inventado em `tmp_path`. FAIL.
- [ ] **Step 2:** implementar; o teste passa.
- [ ] **Step 3: medir**, sem gravar nada do cliente fora de `storage/`: o caso de `storage/ref/contador/2025-01` e o par de dezembro em `storage/ref`. Esperado: nota, período e divisão na chave dos dois; no gabarito, `clara` falso, o valor do contador entre as opções e só as 3 divergências aceitas; no outro mês, `clara` verdadeiro.
- [ ] **Step 4: tempo e memória** no par de dezembro, com `PRAGMA threads=4` e a máquina livre, três vezes: mediana de até 30 s. Se passar, otimizar em `cruzamento.py` sem mudar os resultados dos testes. Se um limite precisar mudar, mudar a constante, a spec 5 e o motivo no commit.
- [ ] **Step 5:** commit `test: a regra proposta é comparada com a do contador`. No relatório, só contagens.

### Task 7: O painel da proposta

**Files:** Create `services/sugestaoDeRegraService.ts`, `pages/conciliacoes/sugestao/{useSugestao.ts,proposta.ts,PainelDaSugestao.tsx,PainelDaSugestao.test.tsx}`; modify `PainelLateral.tsx` (prop `largo?: boolean`, 560 px, limitado à janela).

**Interfaces — Consumes:** as rotas das Tarefas 4 e 5. **Produces:**

```ts
type RegraSalva = { conciliacao: number; estorno: number | null; cancelamento: number | null };
<PainelDaSugestao aberto bases={{ a: Base[]; b: Base[] }} aoFechar={() => void} aoSalvar={(r: RegraSalva) => Promise<void>} />
useSugestao(bases): { busca, comecar({ chave?, valor? }), cancelar, salvar }
```

Consulta a cada 1 s enquanto `esperando` ou `procurando`. Fechar ou sair da tela manda o `DELETE`. Conteúdo, textos e ordem: spec 6, com `CampoDeEscolha`, `Opcao` e `opcoesDeColuna`. Erros junto do campo e foco no primeiro, como em `FormularioDaRegra`.

- [ ] **Step 1: testes que falham:**
  - mostra a etapa enquanto procura; Cancelar manda o `DELETE`; fechar também;
  - proposta clara vem preenchida, com as contagens em pt-BR (`9.633 de 9.655`);
  - quase empate: nenhuma opção marcada; Salvar diz "Escolha a coluna de valor", põe o foco nela e não envia;
  - "Outra coluna", no valor, abre a escolha entre todas as da base, conta a escolhida e a deixa marcada; sem opção nenhuma, a escolha já vem aberta;
  - trocar uma coluna da chave, tirar e acrescentar uma proteção: nova busca com `chave`, Salvar travado enquanto refaz, e o valor já escolhido continua, com a contagem nova;
  - o corpo enviado ao salvar, com cancelamento e estorno marcados e desmarcados;
  - 409: diz que a base mudou e oferece "Procurar de novo"; falha de rede: "Tentar de novo", sem perder as escolhas; dois cliques em Salvar enviam um pedido.
- [ ] **Step 2:** `npm --workspace=apps/client test -- PainelDaSugestao` → FAIL. **Step 3:** implementar. **Step 4:** passam; lint e build. **Step 5:** commit `feat: painel com a regra proposta e a prova de cada parte`.

### Task 8: Em Nova conciliação

**Files:** Modify `RegrasDaNova.tsx`, `FormularioDaNova.tsx`, `NovaConciliacao.test.tsx`; create em `sugestao/proposta.ts`:

```ts
/** A regra escolhida não acha mais da metade das colunas dela nestas bases. */
export function naoEDestasBases(nomes: ConferenciaDeNomes | undefined, regra: ConfigConciliacao | undefined): boolean
```

Total: colunas distintas de chaves e valor, por lado; faltam as de `situacao: "escolher"` da etapa `conciliacao`. Sem conferência, `false`.

O convite só aparece com uma base lida, e que não está sendo lida, em cada lado. Ao salvar: recarregar as listas de regras e **esperar**, porque `vigente` descarta a regra que não está na lista; depois `mudar({ conciliacao, estorno, cancelamento, etapas })`, com a etapa desmarcada na proposta fora de `etapas`. A escolha conta como feita pela pessoa: as três etapas entram em `tocadas`.

- [ ] **Step 1: testes que falham:**
  - sem regra: "Montar regra pelos dados" em destaque, e "Criar regra de conciliação" ao lado; sem base num lado, só o segundo;
  - a única regra não acha mais da metade das colunas: destaque; só um nome a confirmar: link "Montar outra pelos dados", e o painel dos nomes continua;
  - salvar deixa as regras novas escolhidas, sem conciliar, e mantém bases, nome e mapeamento;
  - existe uma regra ativa de estorno e a proposta veio com estorno desmarcado: a etapa fica desmarcada, também ao sair e voltar;
  - uma resposta atrasada de `regras-que-servem` não troca a regra salva;
  - Conciliar enquanto procura: a busca é cancelada.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** a suíte inteira das telas, lint e build. **Step 5:** commit `feat: montar a regra pelos dados em Nova conciliação`.

### Task 9: Documentação e conferência final

**Files:** Modify `docs/regras-de-negocio.md` (seção nova 8.8, "Sugestão de regra", e linha 2.0 no histórico), `README.md` se listar as funções.

- [ ] **Step 1:** escrever 8.8 com o que o código faz: limites, empate, proteções, espera, cancelamento, o que não é proposto.
- [ ] **Step 2:** suítes inteiras do backend e das telas, `ruff`, `mypy`, lint, build e o gabarito normal (3 divergências, 0 sem explicação).
- [ ] **Step 3:** no app de demonstração, com dados inventados: do primeiro uso à conciliação pronta; quase empate; cancelar no meio; janela de 900 e 1.280 px, claro e escuro.
- [ ] **Step 4:** commit `docs: a sugestão de regra nas regras de negócio`.
