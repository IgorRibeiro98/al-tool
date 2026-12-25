# Memória na regra Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A regra de um mês serve ao mês seguinte mesmo com colunas renomeadas: o app reconhece, pergunta uma vez, lembra, e o resultado é o mesmo.

**Architecture:** Um módulo sem banco decide a situação de cada coluna (igual, lembrada, reconhecida, escolher). Um serviço guarda os nomes em duas tabelas novas, e outro os traduz antes da fotografia, de modo que o motor, o export e a busca não mudam. Nova conciliação pergunta o que falta num painel embaixo da base.

**Tech Stack:** Python 3.11+, FastAPI, DuckDB 1.5, SQLite, pytest; React 18, TanStack Query 5, Tailwind 3, Radix, Vitest com Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-25-memoria-na-regra-design.md`. Leia a seção citada em cada tarefa. Onde este plano e a spec divergirem, vale a spec, menos nas "Decisões deste plano" abaixo.

## Global Constraints

- **O motor não muda:** nada em `backend/src/altool/engine/` é alterado. A tradução acontece antes, na montagem da fotografia.
- **Só entram na comparação colunas iguais ou confirmadas.** Reconhecida sem confirmação é coluna que falta (400 com `faltas`). A exceção é o mapeamento.
- **Parecido:** pelo menos 80% dos títulos do maior layout em comum, sem contar espaços nas pontas nem maiúsculas; acento conta.
- **Nenhuma sugestão vem marcada.** Até 5 sugestões, com até 3 valores de exemplo cada.
- **Banco:** só entram as tabelas `layouts` e `nomes_de_coluna` (DDL na seção 6 da spec). As regras não são reescritas, e a versão anterior do app continua abrindo o mesmo banco.
- **O que já foi feito não muda:** conciliação antiga, com ou sem fotografia, continua abrindo e exportando igual.
- **Sem dependência nova** e nada de rede em produção.
- **Repositório público:** só nomes e valores inventados em teste, captura, documento e commit. Planilha real só fora do Git.
- **Textos** em português, frase normal. Os textos entre aspas na spec e aqui são literais.
- **Estilo:** comentários, docstrings, nomes de teste e commits em português, como o código em volta. Python com linhas de até 100 colunas.
- **Commits** locais na branch `feature/memoria-na-regra`, um por tarefa, com o trailer de coautoria da sessão. Nada de push nem PR sem pedido.

## Decisões deste plano

- São dois serviços, e não um: `services/nomes_de_coluna.py` guarda (usado por `configs` e `keys`) e `services/conferencia_de_nomes.py` confere e traduz (usa `fotografia`). Num arquivo só, os imports dariam a volta.
- `verificacao._usos` fica como está, porque passa a ver a fotografia já traduzida. Papel, lugar e dono de cada coluna saem das regras, em `Conferencia.usos`.
- Cada coluna da resposta de `conferir` ganha `regras: ["conciliacao", ...]`, para **Corrigir a regra** saber aonde ir. `impedimentos` é `[{"lado", "mensagem"}]`. Base sem nada a dizer não aparece em `bases`.
- Uma coluna que está na tabela, mas fora da lista da base (a `ABS` de uma escolha anterior), continua contando como *igual*, como hoje.
- "Parecida" (8.3) é a mais nova **entre as que marcariam** ao menos uma coluna: duas bases do mês, ambas sem marca, não escondem a do mês passado.

## Review Focus

O que a spec deixa implícito e tem mais chance de atrapalhar alguém. Cada linha tem um teste na tarefa citada.

1. **Conferência lenta ou com erro:** clicar em Conciliar antes de a resposta chegar, ou com ela falhando, não trava a tela. O pedido vai, e o servidor decide (Task 9).
2. **Cabeçalho com quebra de linha ou espaço dobrado** ("Valor\ndo ICMS"), comum em planilha exportada: é reconhecido e aparece numa linha só (Tasks 1 e 5).
3. **Planilha sem títulos:** duas bases só com títulos vazios e quantidades diferentes de colunas não são "parecidas" (Task 1).
4. **Duas janelas:** um nome removido em Regras com a conciliação na fila faz a rodada falhar com a frase de coluna ausente, e nunca rodar com a coluna errada (Task 6).
5. **Só estorno, ou só cancelamento:** sem a etapa de conciliação, a coluna renomeada também é traduzida, e o outro lado não é conferido (Tasks 4 e 6).

## Arquivos

| Arquivo | Papel |
|---|---|
| `backend/src/altool/domain/nomes_de_coluna.py` (novo) | `dobrar`, layouts parecidos, situação de cada coluna, ordem das sugestões. Sem banco |
| `backend/src/altool/services/nomes_de_coluna.py` (novo) | Ler, gravar, esquecer e limpar os nomes |
| `backend/src/altool/services/conferencia_de_nomes.py` (novo) | Usos de cada regra, conferir, confirmar, traduzir, preparar a base, regras que servem |
| `backend/src/altool/services/colunas_valor.py` | De que coluna sai uma derivada, e qual a equivalente em outra base |
| `backend/src/altool/services/{fotografia,conciliacoes,configs,keys,bases,titulos}.py` | Usam o que está acima |
| `backend/src/altool/api/routers/nomes_de_coluna.py` (novo), `conciliacoes.py`, `bases.py` | As chamadas da seção 9 |
| `apps/client/src/services/nomesService.ts` (novo) | As chamadas, com os tipos |
| `apps/client/src/pages/conciliacoes/{pedido,nomes,useNomes}.ts`, `PainelDosNomes.tsx`, `NomesConferidos.tsx`, `CorrigirRegras.tsx` (novos) | O painel dos nomes |
| `apps/client/src/pages/regras/OutrosNomes.tsx` (novo) | "Também aceita…" com Remover |
| `apps/client/src/pages/bases/SugestaoDeFormato.tsx` (novo) | "Tem as mesmas colunas de…" |

## Preparação

Use `superpowers:using-git-worktrees` para criar a branch `feature/memoria-na-regra` a partir de **`origin/master`** (a branch aberta hoje e a `master` local estão atrás). Copie para lá a spec e este plano, que ainda não estão no Git, e faça deles o primeiro commit: `docs: design e plano da memória na regra`.

A instalação do `.venv` da pasta principal aponta para o código de lá. Na nova pasta, crie outro e confira:

```bash
cd backend && python3 -m venv .venv && .venv/bin/pip install -e ".[dev]" -c constraints.txt && .venv/bin/python -c "import altool; print(altool.__file__)"
```

O caminho impresso tem de ser o da nova pasta. Depois, `npm ci` na raiz, e rode PY e WEB uma vez: tudo passa antes da Task 1.

| Nome | Comando, a partir da raiz |
|---|---|
| PY | `cd backend && .venv/bin/python -m pytest` |
| RUFF | `cd backend && .venv/bin/ruff check src && .venv/bin/mypy src` |
| WEB | `npm --workspace=apps/client test` |
| LINT | `npm --workspace=apps/client run lint && npm run client:build` |

**Fecho de toda tarefa:** os testes dela, a suíte inteira do lado que mudou (PY ou WEB), RUFF ou LINT, e o commit indicado. O `mypy` já pode ter erros antes: não pode haver erro novo.

---

# Entrega 1: memória, tradução e painel

### Task 1: O domínio, sem banco

**Files:**
- Create: `backend/src/altool/domain/nomes_de_coluna.py`
- Test: `backend/tests/test_nomes_dominio.py`

**Interfaces:**
- Produces:

```python
PARECIDO = 0.8
MAX_SUGESTOES = 5
IGUAL, LEMBRADA, RECONHECIDA, ESCOLHER = "igual", "lembrada", "reconhecida", "escolher"

@dataclass(frozen=True)
class Coluna:  # da planilha, e não do app
    nome: str
    titulo: str  # "" se a planilha não tem

@dataclass(frozen=True)
class Nome:  # confirmado por alguém
    titulo: str
    nome: str
    titulos: tuple[str, ...]  # o layout em que foi confirmado
    dinheiro: bool = False

@dataclass(frozen=True)
class Achado:
    situacao: str
    usar: str | None
    candidatas: tuple[str, ...] = ()  # em *escolher*, as que vão no topo

def dobrar(titulo: str) -> str
def em_comum(a: Sequence[str], b: Sequence[str]) -> float
def parecidos(a: Sequence[str], b: Sequence[str]) -> bool
def achar(coluna: str, titulo: str, colunas: Sequence[Coluna], nomes: Sequence[Nome]) -> Achado
def sem_repetir(achados: Mapping[str, Achado], lugares: Iterable[Collection[str]]) -> dict[str, Achado]
def ordenar(titulo: str, colunas: Sequence[Coluna], *, primeiro: Collection[str] = (),
            passam: Collection[str] | None = None) -> list[str]
```

- [ ] **Step 1: Escrever os testes** (seção 5 da spec)

```python
BASE = [Coluna("n_mero_nf", "Número NF"), Coluna("per_odo", "Período"), Coluna("valor", "Valor"),
        Coluna("valor_2", "Valor"), Coluna("s_rie", "Série")]
AQUI = tuple(c.titulo for c in BASE)
LONGE = ("Data", "Conta", "Período")


def test_dobrar() -> None:
    assert dobrar("  Número\n NF ") == dobrar("NumeroNF") == "numeronf"
    assert (dobrar("Valor R$"), dobrar("Valor R%"), dobrar(" - ")) == ("valorr", "valorr%", "")


def test_layouts_parecidos() -> None:
    cinco = ("Nota", "Valor", "Período", "Série", "CFOP")
    assert parecidos(cinco, (" nota", "VALOR", "Período", "Série", "CFOP", "Nova"))
    assert parecidos(cinco, cinco[:4])  # 80% entra
    assert not parecidos(cinco, ("Nota", "Valor", "Periodo", "Serie", "CFOP"))  # acento conta
    assert not parecidos(("", "", ""), ("", "", "", ""))
    assert em_comum(("Valor", "Valor"), ("Valor", "Nota")) == 0.5  # repetido conta uma vez por par


@pytest.mark.parametrize("coluna,titulo,nomes,achado", [
    ("valor", "Valor", [], Achado(IGUAL, "valor")),
    ("periodo", "Periodo", [], Achado(RECONHECIDA, "per_odo")),
    ("vl", "valor", [], Achado(ESCOLHER, None, ("valor", "valor_2"))),
    ("col_9", "", [], Achado(ESCOLHER, None)),
    ("comp", "Competencia", [Nome("Período", "per_odo", AQUI)], Achado(LEMBRADA, "per_odo")),
    ("comp", "Competencia", [Nome("Período", "per_odo", LONGE)], Achado(RECONHECIDA, "per_odo")),
    ("comp", "Competencia", [Nome("Periodo", "periodo", AQUI)], Achado(ESCOLHER, None)),
    # Título repetido: só em layout idêntico, pelo nome interno.
    ("vl", "Total", [Nome("Valor", "valor_2", AQUI)], Achado(LEMBRADA, "valor_2")),
    ("vl", "Total", [Nome("Valor", "valor_2", (*AQUI, "Mais uma"))], Achado(ESCOLHER, None)),
    # Dois layouts parecidos: vale o mais parecido; no empate, escolher.
    ("c", "Comp", [Nome("Período", "x", AQUI), Nome("Série", "y", (*AQUI, "Nova"))],
     Achado(LEMBRADA, "per_odo")),
    ("c", "Comp", [Nome("Período", "x", (*AQUI, "P")), Nome("Série", "y", (*AQUI, "S"))],
     Achado(ESCOLHER, None, ("per_odo", "s_rie"))),
])
def test_achar(coluna: str, titulo: str, nomes: list[Nome], achado: Achado) -> None:
    assert achar(coluna, titulo, BASE, nomes) == achado


def test_uma_coluna_nao_ocupa_dois_lugares_da_mesma_chave() -> None:
    reconhecida, igual = Achado(RECONHECIDA, "valor"), Achado(IGUAL, "valor")
    escolher = Achado(ESCOLHER, None, ("valor",))
    assert sem_repetir({"a": reconhecida, "b": reconhecida}, [{"a", "b"}]) == {
        "a": escolher, "b": escolher}
    assert sem_repetir({"a": igual, "b": reconhecida}, [{"a", "b"}]) == {"a": igual, "b": escolher}
    assert sem_repetir({"a": igual, "b": reconhecida}, [{"a"}, {"b"}])["b"] == reconhecida


def test_ordem_das_sugestoes() -> None:
    cols = [Coluna("b", "Base do ICMS ST"), Coluna("v", "Valor do ICMS ST"), Coluna("n", "Nota"),
            Coluna("i", "ICMS ST")]
    assert ordenar("VL_ICMS_ST", cols)[0] == "v"  # abreviação antes de semelhança
    assert ordenar("VL_ICMS_ST", cols, passam={"b", "n"})[:2] == ["b", "n"]
    assert ordenar("VL_ICMS_ST", cols, primeiro=["n"], passam={"b"})[0] == "n"
```

- [ ] **Step 2: Rodar** `PY tests/test_nomes_dominio.py`. Expected: FAIL, módulo não existe.
- [ ] **Step 3: Implementar.** O que os testes não dizem:
  - `dobrar`: `unicodedata.normalize("NFKD")` sem os sinais de acento, minúsculas, só `isalnum()` e `%`.
  - `em_comum`: interseção de `Counter` dos títulos com `strip().casefold()`, sem os vazios, sobre o tamanho do maior. `parecidos` é `tuple(a) == tuple(b) or em_comum(a, b) >= PARECIDO`.
  - `achar`: o layout da base são os títulos de `colunas`. *Reconhecida* junta quem tem o mesmo título dobrado e quem tem o título confirmado noutro layout, uma vez só nesta base; com mais de uma no conjunto, *escolher*, na ordem da planilha.
  - `sem_repetir`: em cada lugar, das colunas que caem na mesma da base, só fica a *igual*. As outras viram *escolher*, com ela em `candidatas`.
  - `ordenar`: chave `(não está em primeiro, não passa no teste, não é abreviação, -SequenceMatcher.ratio(), posição)`, com os títulos dobrados. Abreviação: mesma primeira letra e as letras do curto, na ordem, dentro do longo.
- [ ] **Step 4: Rodar de novo.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: o app sabe quando uma coluna só mudou de nome`

---

### Task 2: Guardar e esquecer nomes

**Files:**
- Create: `backend/src/altool/services/nomes_de_coluna.py`
- Modify: `backend/src/altool/metadata/store.py` (`_SCHEMA`), `services/configs.py`, `services/keys.py`, `services/colunas_valor.py` (`origens_possiveis`), `services/titulos.py`, `services/atribuicoes.py:503`
- Test: `backend/tests/test_nomes_guardados.py`

**Interfaces:**
- Consumes: `Coluna`, `Nome` (Task 1).
- Produces:

```python
# services/nomes_de_coluna.py
Dono = tuple[str, int]  # ("chave", 3): 'chave', 'conciliacao', 'estorno' ou 'cancelamento'
def colunas_da_planilha(store: MetadataStore, base_id: int) -> list[Coluna]
def lembrar(tx: sqlite3.Connection, donos: Iterable[Dono], lado: str, coluna: str, *,
            titulos: Sequence[str], titulo: str, nome: str, dinheiro: bool, visto_em: str) -> None
def lembrados(store: MetadataStore, donos: Iterable[Dono], lado: str) -> dict[str, list[Nome]]
def esquecer(store: MetadataStore, nome_id: int) -> bool
def manter(tx: sqlite3.Connection, dono: Dono, usadas: Mapping[str, Iterable[str]]) -> None
def limpar(tx: sqlite3.Connection) -> None
def outros_nomes(store: MetadataStore, dono: Dono, usadas: Mapping[str, Iterable[str]]) -> list[dict[str, Any]]
# services/colunas_valor.py
def origens_possiveis(coluna: str) -> set[str]
# services/titulos.py
def titulo_unico(store: MetadataStore, coluna: str) -> str  # o corpo de atribuicoes._titulo, que passa a usá-la
```

  `usadas` é `{"a": [colunas], "b": [colunas]}`, como estão na regra. Regras (menos o mapeamento) e chaves devolvem `outrosNomes: [{id, lado, coluna, titulo, vistoEm, tambemEm}]`.

- [ ] **Step 1: Escrever os testes.** Um auxiliar `_lembrar(c, donos, coluna="valor", titulo="Total", nome="total", titulos=("Nota", "Total"), dinheiro=False)` chama `lembrar` no lado `"a"`, com `visto_em="Razão, 02/2030"`, dentro de `c.store.tx()`. `e` é um estorno (`numeronf`, `nota`, `valor`) e `k`, uma chave de nome "Chave Nota" com a coluna `valor`, criados no começo de cada teste. `_contar(c)` devolve quantas linhas há nas duas tabelas. Asserções:

```python
def test_reconfirmar_no_mesmo_layout_troca_e_no_outro_soma(c: Cenario) -> None:
    _lembrar(c, [("estorno", e)])
    _lembrar(c, [("estorno", e)], titulo="Bruto", nome="bruto")
    assert [n.titulo for n in lembrados(c.store, [("estorno", e)], "a")["valor"]] == ["Bruto"]
    _lembrar(c, [("estorno", e)], titulos=("Outro", "Total"))
    assert len(lembrados(c.store, [("estorno", e)], "a")["valor"]) == 2


def test_esquecer_vale_para_todos_os_donos_e_layouts(c: Cenario) -> None:
    _lembrar(c, [("estorno", e), ("chave", k)])
    _lembrar(c, [("estorno", e)], titulos=("Outro", "Total"))
    [nome] = c.configs.get_estorno(e)["outrosNomes"]  # o mesmo título em dois layouts é uma linha
    assert (nome["coluna"], nome["titulo"], nome["vistoEm"]) == ("valor", "Total", "Razão, 02/2030")
    assert nome["tambemEm"] == ["Chave Nota"]
    assert esquecer(c.store, nome["id"]) and not esquecer(c.store, nome["id"])
    assert _contar(c) == {"nomes_de_coluna": 0, "layouts": 0}


def test_editar_a_regra_tira_os_nomes_do_que_ela_nao_usa_mais(c: Cenario) -> None:
    # update_estorno trocando só `coluna_soma` de "valor" para "bruto": sai o de "valor", fica o de "nota".
    # Passar a usar "abs_valor" não tira o de "valor", que é a origem dela.


def test_excluir_leva_os_nomes_junto(c: Cenario) -> None:
    # Um caso para cada: delete_conciliacao, delete_estorno, delete_cancelamento, delete_key e delete_pair,
    # este com as duas chaves do par. Em todos: _contar(c) == {"nomes_de_coluna": 0, "layouts": 0}.


def test_limpeza_mantem_os_nomes(c: Cenario) -> None:
    # MaintenanceService(c.store, c.data).cleanup() não muda _contar(c).


def test_banco_da_versao_anterior_ganha_as_tabelas(tmp_path) -> None:
    # Cenario(em_arquivo=True), DROP das duas tabelas, bootstrap() de novo: elas existem, e as regras continuam lá.


def test_colunas_da_planilha_sem_as_do_app(c: Cenario) -> None:
    # Base ["Nota", "Valor", ""] com definir_coluna_valor e uma cópia de criar_manual:
    assert [(x.nome, x.titulo) for x in colunas_da_planilha(c.store, a)] == [
        ("nota", "Nota"), ("valor", "Valor"), ("col_2", "")]


def test_origens_possiveis() -> None:
    assert origens_possiveis("inverter_a_valor_2") == {
        "inverter_a_valor_2", "inverter_a_valor", "a_valor_2", "a_valor", "valor_2", "valor"}
```

  Os testes escritos em comentário têm o cenário e a asserção decididos: escreva-os assim. Confira em `sanitize_column_name` o nome interno da coluna sem título antes de fixar `col_2`.

- [ ] **Step 2: Rodar.** Expected: FAIL.
- [ ] **Step 3: Implementar.**
  - As duas tabelas entram em `_SCHEMA` com o DDL da seção 6 da spec. `titulos` é o JSON com `ensure_ascii=False`.
  - `lembrar`: o layout é criado se não existe; `INSERT ... ON CONFLICT(dono, dono_id, lado, coluna, layout_id) DO UPDATE`.
  - `esquecer` apaga por `(lado, coluna, titulo)` ou, se o título é vazio, `(lado, coluna, nome)`, em todos os donos e layouts, e chama `limpar`.
  - `limpar`: apaga os nomes cujo dono não existe mais na tabela dele (`keys_definitions`, `configs_conciliacao`, `configs_estorno`, `configs_cancelamento`) e os layouts sem nome.
  - `manter`: fica o nome cuja `coluna` está em `origens_possiveis` de alguma usada.
  - `outros_nomes`: uma linha por `(lado, coluna, título ou nome)`, com o `visto_em` mais recente. `coluna` sai com o nome que a regra usa ("abs_valor"), para a tela achar o campo. `tambemEm` são os nomes dos outros donos, em ordem.
  - `configs`: `manter` em `update_conciliacao`, `update_estorno` e `update_cancelamento`, e `limpar` nos três `delete_*`, na mesma transação. O dono `conciliacao` usa as duas colunas de valor e as colunas de `chaves_atuais` que não vêm de chave cadastrada. `keys`: `manter` em `update_key`, com as mesmas colunas nos dois lados, e `limpar` em `delete_key` e `delete_pair`.
- [ ] **Step 4: Rodar** o arquivo e a suíte. Expected: PASS.
- [ ] **Step 5: Commit** `feat: regras e chaves guardam outros nomes das colunas`

---

### Task 3: As derivadas em outra base

**Files:**
- Modify: `backend/src/altool/services/colunas_valor.py`
- Test: `backend/tests/test_coluna_valor.py`

**Interfaces:**
- Produces:

```python
MESMO = "MESMO"  # o valor como está: a `Inverter` da Base A
def origem(coluna: str, lado: str, listadas: Mapping[str, Mapping[str, Any]],
           coluna_valor: str | None) -> tuple[str, str | None]
    # (a coluna de onde ela sai, ABS | INVERTER | MESMO). (coluna, None) se não é derivada.
def derivada_de(store: MetadataStore, base_id: int, lado: str, fonte: str, efeito: str,
                valor: str | None) -> tuple[str, str | None]
    # (o nome dela nesta base, a operação que falta pedir a criar_manual ou None).
    # `valor`: a coluna de valor da rodada neste lado, já traduzida.
def parecem_dinheiro(con: duckdb.DuckDBPyConnection, tabela: str, colunas: Sequence[str]) -> list[str]
    # o miolo de `sugerir`, que passa a chamá-la
```

- [ ] **Step 1: Escrever os testes**

```python
APP = {"do_app": 1, "derivada": None}
DA_PLANILHA = {"do_app": 0, "derivada": None}


@pytest.mark.parametrize("coluna,lado,listadas,valor,esperado", [
    ("abs_valor", "a", {"valor": DA_PLANILHA, "abs_valor": {"do_app": 1, "derivada": "ABS"}}, "valor", ("valor", "ABS")),
    ("inverter_a_valor", "a", {"valor": DA_PLANILHA, "inverter_a_valor": {"do_app": 1, "derivada": "INVERTER"}}, "valor", ("valor", "MESMO")),
    ("inverter_valor", "a", {"valor": DA_PLANILHA, "inverter_valor": APP}, None, ("valor", "INVERTER")),
    ("inverter_valor", "b", {"valor": DA_PLANILHA, "inverter_valor": {"do_app": 1, "derivada": "INVERTER"}}, "valor", ("valor", "INVERTER")),
    ("inverter_a_vista", "b", {"a_vista": DA_PLANILHA, "inverter_a_vista": APP}, None, ("a_vista", "INVERTER")),
    ("abs_valor_2", "b", {"valor": DA_PLANILHA, "abs_valor_2": APP}, None, ("valor", "ABS")),
    ("abs_da_nota", "a", {"abs_da_nota": DA_PLANILHA}, None, ("abs_da_nota", None)),  # veio da planilha
    ("abs_valor", "a", {}, None, ("valor", "ABS")),  # base da regra excluída: vale o prefixo
    ("nota", "a", {}, None, ("nota", None)),
])
def test_de_onde_sai_a_derivada(coluna, lado, listadas, valor, esperado) -> None:  # type: ignore[no-untyped-def]
    assert colunas_valor.origem(coluna, lado, listadas, valor) == esperado


def test_a_derivada_equivalente_em_outra_base(c: Cenario) -> None:
    cab = ["Nota", "Total", "Outro"]
    a, b = c.base("CONTABIL", [cab, [1, -10.5, 2]]), c.base("FISCAL", [cab, [1, -10.5, 2]])
    de = lambda base, lado, efeito, valor=None: colunas_valor.derivada_de(  # noqa: E731
        c.store, base, lado, "total", efeito, valor)
    assert de(a, "a", "ABS", "total") == ("abs_total", None)  # `garantir` vai criar
    assert de(b, "b", "INVERTER", "total") == ("inverter_total", None)
    c.bases.definir_coluna_valor(a, "outro")  # a base já tem outra coluna de valor
    assert de(a, "a", "ABS", "total") == ("abs_total", "ABS")
    assert de(a, "a", "INVERTER", "total") == ("inverter_total", "INVERTER")
    assert de(a, "a", "MESMO", "total") == ("total", None)  # nunca `inverter_total`, que troca o sinal
    nome, _ = colunas_valor.criar_manual(c.store, c.data, a, "total", "ABS")
    assert de(a, "a", "ABS", "total") == (nome, None)
```

- [ ] **Step 2: Rodar.** Expected: FAIL.
- [ ] **Step 3: Implementar.** `origem`: linha que veio da planilha não é derivada; com `derivada`, a fonte é `coluna_valor` e, no lado A, `INVERTER` vira `MESMO`; as outras, pelo prefixo, preferindo a fonte que está em `listadas` (`inverter_a_` só conta no lado A) e tirando `_N` do fim quando só assim a fonte existe. `derivada_de` procura na lista da base a coluna do app cuja `origem` é `(fonte, efeito)`; depois em `previstas(store, base_id, valor)`; depois a operação a criar; `MESMO` termina na própria fonte.
- [ ] **Step 4: Rodar.** Expected: PASS, e o resto do arquivo sem mudança.
- [ ] **Step 5: Commit** `feat: o app acha em outra base a coluna que a regra derivou`

---

### Task 4: Os meses de teste e os usos de cada regra

**Files:**
- Create: `backend/tests/meses.py`, `backend/src/altool/services/conferencia_de_nomes.py`
- Test: `backend/tests/test_conferencia_de_nomes.py`

**Interfaces:**
- Consumes: `origem` (Task 3), `titulo_unico`, `Dono` (Task 2), `Fotografo` (`com_regra`, `titulos_da_regra`, `colunas`).
- Produces: `Meses`, usado em todos os testes de backend daqui em diante, e:

```python
@dataclass(frozen=True)
class Uso:
    coluna: str         # como está na regra: "abs_valor"
    fonte: str          # de onde ela sai: "valor". É a que se procura, se mostra e se lembra
    efeito: str | None  # ABS, INVERTER, MESMO; None se não é derivada
    titulo: str         # o da fonte, na base da regra
    papel: str          # "valor", "soma", "cancelamento", "chave" ou "estorno"
    lugar: str | None   # "CHAVE_1" ou "estorno": ali, duas colunas da regra não caem na mesma da base
    regra: str          # "conciliacao", "estorno" ou "cancelamento"
    dono: Dono
    dinheiro: bool

class Conferencia:
    def __init__(self, store: MetadataStore, data: DuckDBStore, fotos: Fotografo) -> None
    def usos(self, job: Any, lado: str) -> list[Uso]  # `lado`: "base_a" ou "base_b"; sem o mapeamento
```

- [ ] **Step 1: Escrever `backend/tests/meses.py`**

```python
"""Dois meses do mesmo cliente inventado: os dados são os mesmos, e os cabeçalhos mudaram."""

LINHAS_A = [["1", "jan", 100.5, "", "venda"], ["2", "jan", 50.25, "", "compra"],
            ["3", "jan", 30.1, "", "frete"], ["4", "jan", -30.1, "3", "estorno do frete"]]
LINHAS_B = [["1", "jan", 100.5, "N", "ok"], ["2", "jan", 45.25, "N", "ok"], ["9", "jan", 70.1, "S", "anulada"]]


class Meses(Cenario):
    A1 = ["NumeroNF", "Periodo", "Valor", "Estorno c/", "Historico"]
    A2 = ["Número NF", "Período", "Valor", "Estorno c/", "Histórico"]
    B1 = ["NumeroNF", "Periodo", "VL_ICMS_ST", "SIT_NF", "Obs"]
    B2 = ["Número NF", "Período", "Valor do ICMS ST", "Indicador", "Obs."]
    CERTAS_A = {"numeronf": "n_mero_nf", "periodo": "per_odo"}
    CERTAS_B = {**CERTAS_A, "vl_icms_st": "valor_do_icms_st", "sit_nf": "indicador"}

    def __init__(self, tmp_path: Path, *, valor: tuple[str, str] = ("valor", "vl_icms_st")) -> None: ...
    def mes(self, tipo: str, cabecalho: list[str], periodo: str, linhas: list | None = None) -> int: ...
    def corpo(self, a: int | list[int], b: int | list[int], **extra: Any) -> dict[str, Any]: ...
```

  O construtor cria `a1`, `b1` (01/2030, "Razão" e "Livro de Entradas"), `a2`, `b2` (02/2030), com `KeysService` a chave "Nota" (par, `["numeronf", "periodo"]` nos dois lados; ids em `chave_a`, `chave_b`), e as regras `regra` (`create_conciliacao_from_body`, com o par), `estorno` (`estorno_c_`, `numeronf`, `valor`), `cancelamento` (`sit_nf`, `S`, `N`) e `mapeamento` (`historico` com `obs`), todas sobre `a1` e `b1`. `corpo` devolve o corpo da API com as três etapas e as quatro regras; `extra` sobrescreve.

- [ ] **Step 2: Escrever os testes**

```python
def _usos(m: Meses, lado: str, **extra: Any) -> dict[str, Uso]:
    job = m.concil.ler_pedido(m.corpo(m.a2, m.b2, **extra))
    return {u.coluna: u for u in m.concil.nomes.usos(job, lado)}


def test_o_dono_e_quem_guarda_a_coluna(m: Meses) -> None:
    b = _usos(m, "base_b")
    assert {c: (u.papel, u.lugar, u.dono) for c, u in b.items()} == {
        "numeronf": ("chave", "CHAVE_1", ("chave", m.chave_b)),
        "periodo": ("chave", "CHAVE_1", ("chave", m.chave_b)),
        "vl_icms_st": ("valor", None, ("conciliacao", m.regra)),
        "sit_nf": ("cancelamento", None, ("cancelamento", m.cancelamento))}
    assert b["vl_icms_st"].titulo == "VL_ICMS_ST"


def test_so_o_estorno_nao_olha_a_fiscal(m: Meses) -> None:
    assert _usos(m, "base_b", etapas=["estorno"]) == {}
    assert {u.dono for u in _usos(m, "base_a", etapas=["estorno"]).values()} == {("estorno", m.estorno)}


def test_titulo_sem_a_base_da_regra(m: Meses) -> None:
    m.bases.delete_base(m.b1)
    assert _usos(m, "base_b")["vl_icms_st"].titulo == "vl_icms_st"  # nenhuma outra base diz o título
    m.mes("FISCAL", Meses.B1, "03/2030")
    assert _usos(m, "base_b")["vl_icms_st"].titulo == "VL_ICMS_ST"


def test_regra_antiga_sem_chave_cadastrada_e_a_dona(m: Meses) -> None:
    # configs.create_conciliacao(chaves_contabil={"CHAVE_1": ["numeronf"]}, ...): dono ("conciliacao", id).
```

- [ ] **Step 3: Rodar.** Expected: FAIL.
- [ ] **Step 4: Implementar.** Em `ConciliacaoService`, extraia de `_criar` o que vai do corpo até `tela_atrasada.conferir` para `ler_pedido(self, body: dict[str, Any]) -> dict[str, Any]` (o job com `regra`), e crie `self.nomes = Conferencia(store, data, self._fotos)`. Em `usos`: dono da chave pela linha de `regra["keys"]` (`keys_pair` ou direta) e, se a chave não existe mais, a regra; lado B sem colunas usa as de A, como `_chaves`; `dinheiro` é a marca da coluna ou da fonte na base da regra e, se ela foi excluída, a de algum nome lembrado. A mesma coluna em dois papéis gera dois `Uso`.
- [ ] **Step 5: Rodar** o arquivo e a suíte. Expected: PASS.
- [ ] **Step 6: Commit** `refactor: quem usa cada coluna da regra, e com que papel`

---

### Task 5: Conferir e confirmar

**Files:**
- Modify: `backend/src/altool/services/conferencia_de_nomes.py`, `services/fotografia.py` (`bases(job, *, so_lidas=False)`, e `rotulo_da_base`, trazida de `conciliacoes._rotulo_da_base`), `services/conciliacoes.py`
- Test: `backend/tests/test_conferencia_de_nomes.py`

**Interfaces:**
- Consumes: Tasks 1, 2 e 4.
- Produces:

```python
class Conferencia:
    def achados(self, job: Any, lado: str, base: dict[str, Any]) -> dict[str, Achado]  # por Uso.coluna
    def conferir(self, job: Any, bases: dict[str, list[dict[str, Any]]]) -> dict[str, Any]
    def confirmar(self, job: Any, bases: dict[str, list[dict[str, Any]]],
                  confirmadas: Sequence[Mapping[str, Any]]) -> None  # ValueError com a frase
class ConciliacaoService:
    def conferir_nomes(self, body: dict[str, Any]) -> dict[str, Any]
    def confirmar_nomes(self, body: dict[str, Any]) -> dict[str, Any]  # a nova conferência
```

  `sugestoes` sai `[]` até a Task 7. `Meses` ganha `conferir(a, b, **extra)`, `confirmar(a, b, base, certas: dict[str, str], **extra)` e `situacoes(a, b) -> {baseId: {coluna: situacao}}`.

- [ ] **Step 1: Escrever os testes**

```python
def test_conferir_diz_so_o_que_mudou(m: Meses) -> None:
    assert m.conferir(m.a1, m.b1) == {"bases": [], "impedimentos": []}
    assert m.situacoes(m.a2, m.b2) == {
        m.a2: {"numeronf": "reconhecida", "periodo": "reconhecida"},
        m.b2: {"numeronf": "reconhecida", "periodo": "reconhecida", "vl_icms_st": "escolher", "sit_nf": "escolher"}}
    [_, b] = m.conferir(m.a2, m.b2)["bases"]
    assert (b["lado"], b["baseId"], b["base"]) == ("b", m.b2, "Livro de Entradas, 02/2030")
    assert next(c for c in b["colunas"] if c["coluna"] == "periodo") == {
        "coluna": "periodo", "titulo": "Periodo", "papel": "chave", "regras": ["conciliacao"], "dinheiro": False,
        "situacao": "reconhecida", "usar": "per_odo", "tituloUsar": "Período", "sugestoes": []}


def test_nao_pergunta_duas_vezes(m: Meses) -> None:
    m.confirmar(m.a2, m.b2, m.a2, Meses.CERTAS_A)
    m.confirmar(m.a2, m.b2, m.b2, Meses.CERTAS_B)
    marco = m.mes("FISCAL", Meses.B2, "03/2030")
    com_mais_uma = m.mes("FISCAL", [*Meses.B2, "Nova"], "04/2030")
    for b in (m.b2, marco, com_mais_uma):
        assert set(m.situacoes(m.a2, b)[b].values()) == {"lembrada"}
    assert m.conferir(m.a1, m.b1)["bases"] == []


def test_tres_layouts_alternados(m: Meses) -> None:
    # Um terceiro cabeçalho fiscal, ["NF", "Mês", "Total ST", "Sit", "Nota"], confirmado depois do segundo:
    # em qualquer ordem, os três meses ficam sem nada a perguntar.


def test_outro_layout_mostra_e_pergunta(m: Meses) -> None:
    # Confirmado "Valor do ICMS ST" em b2. Uma base bem diferente que também o tem: "reconhecida", e não "lembrada".
    # Uma com "Valor do ICMS ST %" no lugar: "escolher".


def test_a_regra_de_outra_dona_tambem_lembra(m: Meses) -> None:
    # Um segundo estorno que usa "numeronf": nada confirmado para ele, mas a chave da mesma rodada lembra: "lembrada".


@pytest.mark.parametrize("certas,frase", [
    ({"periodo": "nao_existe"}, 'A base "Livro de Entradas, 02/2030" não tem a coluna escolhida para "Periodo".'),
    ({"outra": "per_odo"}, 'As regras escolhidas não usam a coluna "outra".'),
    ({"numeronf": "per_odo", "periodo": "per_odo"},
     'Na mesma chave, "Período" não pode ficar no lugar de "NumeroNF" e de "Periodo".')])
def test_confirmar_recusa_e_nao_grava(m: Meses, certas: dict[str, str], frase: str) -> None:
    with pytest.raises(ValueError, match=re.escape(frase)):
        m.confirmar(m.a2, m.b2, m.b2, certas)
    assert m.situacoes(m.a2, m.b2)[m.b2]["periodo"] == "reconhecida"


def test_bases_do_mesmo_lado_com_nomes_diferentes(m: Meses) -> None:
    assert m.conferir(m.a1, [m.b1, m.b2])["impedimentos"][0] == {"lado": "b", "mensagem":
        "Estas bases chamam a mesma coluna de nomes diferentes: NumeroNF e Número NF. Concilie uma de cada vez."}


def test_titulo_com_quebra_de_linha(m: Meses) -> None:
    b = m.mes("FISCAL", ["Numero\nNF", *Meses.B1[1:]], "05/2030")
    [coluna] = m.conferir(m.a1, b)["bases"][0]["colunas"]
    assert (coluna["situacao"], coluna["tituloUsar"]) == ("reconhecida", "Numero NF")


def test_base_ainda_nao_lida_nao_e_conferida(m: Meses) -> None:
    # Base criada sem ingerir, no lugar de b2: `bases` só fala de a2, sem erro.
```

  Mais um teste para o estorno (`"No mesmo estorno, ..."`) e um para `mostrado` atrasado: `TelaAtrasada`, e nada gravado.

- [ ] **Step 2: Rodar.** Expected: FAIL.
- [ ] **Step 3: Implementar.**
  - `achados`: *igual* se `Uso.coluna` está na lista da base ou, só quando não está, na tabela (`colunas_da_tabela`, com `self._data.ler()`). Senão, `achar(fonte, titulo, colunas_da_planilha, lembrados dos donos da rodada)`, e no fim `sem_repetir` com os lugares.
  - `conferir`: uma linha por `fonte`, na ordem dos usos; o papel é o primeiro em `valor, soma, cancelamento, chave, estorno`; `titulo` e `tituloUsar` com os espaços e quebras de linha reduzidos a um espaço. `impedimentos`: por coluna da regra, se as bases do lado têm `usar` diferentes, com os títulos (ou os nomes internos, se os títulos são iguais); um por lado, o primeiro.
  - `confirmar`: confere tudo antes de gravar, contando como ocupadas também as *iguais* e as *lembradas*. Grava para todos os donos da rodada que usam aquela fonte naquele lado, com `visto_em=rotulo_da_base(base)`, numa transação.
  - `conferir_nomes` e `confirmar_nomes` leem o pedido com `ler_pedido`, passam por `_conferir_regras` e usam `bases(job, so_lidas=True)`.
- [ ] **Step 4: Rodar.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: conferir e confirmar os nomes das colunas de cada base`

---

### Task 6: Traduzir ao criar e ao rodar

**Files:**
- Modify: `services/conferencia_de_nomes.py`, `services/fotografia.py` (`montar`), `services/conciliacoes.py` (`_criar`, `_conferir_colunas`, `process`, `get_with_metrics`)
- Test: `backend/tests/test_conciliar_com_outros_nomes.py`

**Interfaces:**
- Consumes: `achados` (Task 5), `derivada_de` (Task 3).
- Produces:

```python
@dataclass(frozen=True)
class Traducao:
    nomes: dict[str, dict[str, str]]                 # {"base_a": {coluna da regra: nome na base}}
    trocas: list[dict[str, str]]                     # o `nomes` da fotografia: lado, coluna, titulo, usada, tituloUsada
    criar: dict[int, dict[str, tuple[str, str]]]     # {base: {nome previsto: (fonte, operação)}}
    dinheiro: dict[int, set[str]]                    # {base: colunas lembradas que eram dinheiro na regra}
    impedimento: str | None
Criadas = Mapping[tuple[int, str, str], str]         # (base, fonte, operação) -> nome que criar_manual devolveu
class Conferencia:
    def traduzir(self, job: Any, bases: dict[str, list[dict[str, Any]]], criadas: Criadas = {}) -> Traducao
    def preparar(self, bases: dict[str, list[dict[str, Any]]], traducao: Traducao,
                 valores: Mapping[str, str | None]) -> Criadas  # com a trava dos dados já tomada
class Fotografo:
    def montar(self, job, bases=None, *, nomes: Mapping[str, Mapping[str, str]] = {}, sem_fotografia=False)
```

  A fotografia nova sempre tem `nomes`, também vazia. Os detalhes de `GET /conciliacoes/{id}` ganham `job.nomes`, `[]` nas antigas.

- [ ] **Step 1: Escrever os testes**

```python
def test_reconhecida_sem_confirmar_e_coluna_que_falta(tmp_path) -> None:
    m = Meses(tmp_path)  # nada confirmado
    with pytest.raises(ColunasAusentes) as e:
        m.concil.create_job(m.corpo(m.a1, m.b2))
    assert {f["coluna"] for f in e.value.faltas} == {"NumeroNF", "Periodo", "VL_ICMS_ST", "SIT_NF"}


def test_a_fotografia_sai_com_os_nomes_da_base(m: Meses) -> None:
    job = m.rodar(m.corpo(m.a2, m.b2))
    foto = _foto(m, job)
    assert foto["chaves"][0]["b"] == ["n_mero_nf", "per_odo"]
    assert (foto["valor_a"], foto["valor_b"]) == ("valor", "valor_do_icms_st")
    assert foto["cancelamento"]["coluna"] == "indicador"
    assert foto["mapeamentos"] == [["hist_rico", "obs_"]]  # reconhecido, sem perguntar
    assert {"lado": "b", "coluna": "vl_icms_st", "titulo": "VL_ICMS_ST", "usada": "valor_do_icms_st",
            "tituloUsada": "Valor do ICMS ST"} in foto["nomes"]
    assert m.concil.get_with_metrics(job)["job"]["nomes"] == foto["nomes"]


def test_o_segundo_mes_e_igual_ao_primeiro(tmp_path) -> None:
    """A coluna da chave era dinheiro na regra: compara como número também depois de "Ler de novo"."""
    # Chave ["valor"] x ["vl_icms_st"], com as duas marcadas em a1 e b1, e "100,50" (texto) de um lado contra 100.5.
    # Confirmar em b2, rodar; depois `m.ingerir(m.b2)` e rodar de novo; depois uma base de março com B2 e rodar.
    # Nas três, foto["chaves"][0]["valores"] == [True] e a nota 1 é "01_Conciliado".


def test_derivada_com_a_base_ja_tendo_outra_coluna_de_valor(tmp_path) -> None:
    m = Meses(tmp_path, valor=("abs_valor", "abs_vl_icms_st"))  # confirmado
    # b2 com mais uma coluna de dinheiro, escolhida antes com definir_coluna_valor:
    # a rodada cria a cópia, foto["valor_b"] == "abs_valor_do_icms_st", e a coluna de valor da base não muda.


def test_nome_removido_com_a_conciliacao_na_fila(m: Meses) -> None:
    m.concil.create_job(m.corpo(m.a2, m.b2))
    for n in m.configs.get_conciliacao(m.regra)["outrosNomes"]:
        esquecer(m.store, n["id"])
    with pytest.raises(AssertionError, match=r'A coluna "VL_ICMS_ST" \(valor\) não existe na base'):
        m._rodar("jobs_conciliacao", m.concil.process)


@pytest.mark.parametrize("etapa", ["estorno", "cancelamento"])
def test_etapa_isolada_tambem_traduz(m: Meses, etapa: str) -> None:
    # m.rodar(m.corpo(..., etapas=[etapa])) dá a mesma situação que com as bases de janeiro.


def test_bases_com_nomes_diferentes_nao_se_juntam(m: Meses) -> None:
    with pytest.raises(ValueError, match="Concilie uma de cada vez"):
        m.concil.create_job(m.corpo(m.a1, [m.b1, m.b2]))


def test_mapeamento_que_nao_se_acha_vira_aviso(m: Meses) -> None:
    # Base fiscal sem "Obs.": roda, MAPEAMENTO_PARCIAL aparece, e `nomes` não fala dela.
```

  Neste arquivo, a fixture `m` é um `Meses` com `CERTAS_A` e `CERTAS_B` já confirmadas; `_foto` lê a fotografia gravada no job.

- [ ] **Step 2: Rodar.** Expected: FAIL.
- [ ] **Step 3: Implementar.**
  - `traduzir`: só *igual* e *lembrada* entram em `nomes`; as outras ficam com o nome da regra e viram falta. Derivada: *igual* pelo próprio nome; senão, a fonte achada e `derivada_de`, com `criadas` valendo antes. Mapeamento: nome igual em alguma base do lado; senão o achado, se todas as bases dão o mesmo; também entra em `trocas`. `trocas` só tem coluna cuja **fonte** mudou de nome, com os títulos da fonte.
  - `montar`: aplica `nomes` a `chaves`, valores, `estorno`, `cancelamento` e mapeamento. O lado B sem colunas usa as de A traduzidas para B. `conciliacoes` põe `foto["nomes"] = traducao.trocas`.
  - `_conferir_colunas` aceita também os nomes de `traducao.criar`. `_criar` levanta `ValueError(traducao.impedimento)` antes dela, só com as bases já importadas.
  - `process`, com a trava, nesta ordem: bases, `traduzir`, impedimento, `montar` e `_conferir_colunas`; `criadas = preparar(...)`, que faz `garantir`, `criar_manual` do que falta e as marcas de dinheiro (`UPDATE ... AND is_monetary=0`, com `versoes.mudou` só se algo mudou); bases de novo, `traduzir(job, bases, criadas)`, `montar`. O nome previsto nunca chega à fotografia definitiva.
- [ ] **Step 4: Rodar** o arquivo e a suíte. Expected: PASS, sem mudar nenhum teste existente.
- [ ] **Step 5: Commit** `feat: a conciliação usa os nomes confirmados de cada base`

---

### Task 7: Sugestões e chamadas da API

**Files:**
- Create: `backend/src/altool/api/routers/nomes_de_coluna.py`
- Modify: `services/conferencia_de_nomes.py`, `api/routers/conciliacoes.py`, `api/app.py`
- Test: `backend/tests/test_api_nomes_de_coluna.py`

**Interfaces:**
- Consumes: `ordenar`, `MAX_SUGESTOES` (Task 1), `parecem_dinheiro` (Task 3), `conferir_nomes`, `confirmar_nomes` (Task 5), `engine.pipeline.indicador_sql`, `services.busca.como_na_tela_sql`.
- Produces: `POST /api/conciliacoes/nomes/conferir`, `POST /api/conciliacoes/nomes`, `DELETE /api/nomes-de-coluna/{id}` (204; 404 se não existe). Os erros saem como em `POST /conciliacoes`: 400 `{"error"}` e 409 `{"error", "codigo": "TELA_ATRASADA"}`.

- [ ] **Step 1: Escrever os testes** com `TestClient(create_app(...))`, como em `test_o_que_a_tela_mostrou.py`

```python
def test_sugestoes_de_valor(api, m: Meses) -> None:
    [v] = [c for c in _da_base(api, m, m.b2) if c["coluna"] == "vl_icms_st"]
    assert v["sugestoes"][0] == {"coluna": "valor_do_icms_st", "titulo": "Valor do ICMS ST",
                                 "exemplos": ["100,50", "45,25", "70,10"]}
    assert (v["usar"], v["tituloUsar"]) == (None, None)


def test_o_indicador_vem_antes_porque_tem_os_valores_da_regra(api, m: Meses) -> None:
    [s] = [c for c in _da_base(api, m, m.b2) if c["coluna"] == "sit_nf"]
    assert (s["sugestoes"][0]["coluna"], s["sugestoes"][0]["exemplos"]) == ("indicador", ["N", "S"])
    assert len(s["sugestoes"]) <= 5


def test_conferir_nao_espera_a_conciliacao_em_curso(api, m: Meses) -> None:
    # Com `m.data.use()` tomado em outra thread, `conferir` responde. Use tests/passos.py.


def test_sem_nada_a_escolher_nao_le_os_valores(m: Meses, monkeypatch) -> None:
    # Com tudo confirmado, `parecem_dinheiro` trocada por uma que falha não é chamada.


def test_confirmar_com_a_regra_mudada_em_outra_janela(api, m: Meses) -> None:
    # `mostrado` de antes de update_estorno: 409, codigo TELA_ATRASADA, e a conferência continua igual.


def test_nome_novo_nao_e_regra_mudada(api, m: Meses) -> None:
    # `mostrado` lido antes de confirmar os nomes de a2: confirmar os de b2 e criar a conciliação com ele dão 200 e 201.


def test_remover_faz_perguntar_de_novo(api, m: Meses) -> None:
    # Confirmado; DELETE do id de outrosNomes da chave: 204; "periodo" volta a "reconhecida"; de novo: 404.
```

- [ ] **Step 2: Rodar.** Expected: FAIL.
- [ ] **Step 3: Implementar.** Uma conexão de `ler()` por conferência, aberta só se há *escolher*. As sugestões saem de `colunas_da_planilha`. Teste do papel: valor e soma, `parecem_dinheiro`; cancelamento, alguma linha passa em `indicador_sql` com o valor de cancelada ou de válida da regra; os outros, `passam=None`. Exemplos: os 3 primeiros valores distintos e não vazios entre as 1.000 primeiras linhas, na ordem da planilha, por `como_na_tela_sql` (com `valor=True` nas que parecem dinheiro).
- [ ] **Step 4: Rodar.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: API dos nomes de coluna, com sugestões`

---

### Task 8: Aceitação do backend e a documentação

**Files:**
- Test: `backend/tests/test_memoria_na_regra.py`
- Modify: `docs/regras-de-negocio.md` (1.6.1, 1.7 e 2.8.1; o índice, se mudar)

**Interfaces:** Consumes: tudo até aqui. Não produz código novo: se um teste falhar, o conserto vai na camada dona do erro.

- [ ] **Step 1: Escrever o teste principal** (critério 1 da seção 11)

```python
VALORES = [("valor", "vl_icms_st"), ("abs_valor", "abs_vl_icms_st"),
           ("inverter_a_valor", "inverter_vl_icms_st"),  # as do app
           ("inverter_valor", "inverter_vl_icms_st")]    # na Base A, a cópia do botão


@pytest.mark.parametrize("valor", VALORES)
def test_o_mesmo_resultado_com_outros_nomes(tmp_path, valor: tuple[str, str]) -> None:
    m = Meses(tmp_path, valor=valor)
    m.confirmar(m.a2, m.b2, m.a2, Meses.CERTAS_A)
    m.confirmar(m.a2, m.b2, m.b2, Meses.CERTAS_B)
    jan, fev = m.rodar(m.corpo(m.a1, m.b1)), m.rodar(m.corpo(m.a2, m.b2))
    assert _sem_o_job(m.linhas(fev)) == _sem_o_job(m.linhas(jan))
    assert {s for lado in m.situacao(jan).values() for s, _ in lado} >= {
        "01_Conciliado", "02_Encontrado c/Diferença"}  # o cenário exercita mais que o caso fácil
    antes, depois = m.exportar(jan), m.exportar(fev)
    assert antes.keys() == depois.keys()
    for arquivo in antes:
        assert _por_titulo(depois[arquivo]) == _por_titulo(antes[arquivo], TITULOS_NOVOS)
```

  `Meses` cria em janeiro, com `criar_manual`, as cópias dos botões que `valor` pedir. `_por_titulo(linhas, trocas={})` devolve um dicionário `{título: valor}` por linha, com os títulos trocados: a ordem das colunas criadas pelo app pode mudar. `TITULOS_NOVOS` leva cada título de `A1` e `B1` ao de `A2` e `B2` na mesma posição, e o das cópias dos botões (`inverter_vl_icms_st`) ao nome novo delas.

- [ ] **Step 2: Escrever os casos que faltam da seção 5**, um teste cada: título repetido na base; duas colunas da mesma chave reconhecidas na mesma da base; base da regra excluída (com `ABS`); **Trocar** uma confirmação e a rodada seguinte usar a nova; conciliação feita antes de **Remover** continua com o mesmo ZIP; fotografia sem `nomes` abre e exporta.
- [ ] **Step 3: Rodar.** Expected: PASS. Uma falha aqui é defeito das Tasks 1 a 7: use `superpowers:systematic-debugging`.
- [ ] **Step 4: Documentar** em `regras-de-negocio.md`, no estilo de lá: em 2.8.1, as quatro situações, o layout parecido, quem lembra, o que limpa, várias bases e o mapeamento; em 1.6.1, a cópia que o app cria sozinho ao rodar; em 1.7, a marca de dinheiro das colunas lembradas, também depois de **Ler de novo**.
- [ ] **Step 5: Commit** `test: o mês seguinte dá o mesmo resultado com outros nomes`

---

### Task 9: O painel em Nova conciliação

**Files:**
- Create: `apps/client/src/services/nomesService.ts`, `pages/conciliacoes/{pedido,nomes,useNomes}.ts`, `pages/conciliacoes/{PainelDosNomes,CorrigirRegras}.tsx`
- Modify: `pages/conciliacoes/{FormularioDaNova,LadoDaNova,ColunasQueFaltam}.tsx`
- Test: `pages/conciliacoes/nomes.test.ts`, `pages/conciliacoes/NovaConciliacao.test.tsx`

**Interfaces:**
- Consumes: a API da Task 7; `useColunasDasBases`, `CampoDeEscolha`, `opcoesDeColuna`.
- Produces:

```ts
// services/nomesService.ts
export type ColunaComOutroNome = {
    coluna: string; titulo: string; papel: "valor" | "soma" | "cancelamento" | "chave" | "estorno";
    regras: EtapaConciliacao[]; dinheiro: boolean; situacao: "lembrada" | "reconhecida" | "escolher";
    usar: string | null; tituloUsar: string | null;
    sugestoes: Array<{ coluna: string; titulo: string; exemplos: string[] }>;
};
export type NomesDaBase = { lado: Lado; baseId: number; base: string; colunas: ColunaComOutroNome[] };
export type ConferenciaDeNomes = { bases: NomesDaBase[]; impedimentos: Array<{ lado: Lado; mensagem: string }> };
export type NomeConfirmado = { baseId: number; coluna: string; usar: string };
export function conferirNomes(pedido: PedidoDeConciliacao): Promise<{ data: ConferenciaDeNomes }>;
export function confirmarNomes(pedido: PedidoDeConciliacao & { confirmadas: NomeConfirmado[] }): Promise<{ data: ConferenciaDeNomes }>;
export function esquecerNome(id: number): Promise<unknown>;
// pages/conciliacoes/pedido.ts: sai de FormularioDaNova, sem mudar o que é enviado
export function montarPedido(escolha: Escolha, marcadas: Record<Lado, Base[]>, regras: Regras, nome: string): PedidoDeConciliacao; // com `mostrado`
export const oQueMudaOResultado: (mostrado: NonNullable<PedidoDeConciliacao["mostrado"]>) => unknown;
// pages/conciliacoes/nomes.ts
export type GrupoDeNomes = { lado: Lado; bases: Array<{ id: number; nome: string }>; colunas: ColunaComOutroNome[] };
export function agrupar(bases: NomesDaBase[]): GrupoDeNomes[]; // juntas se só os exemplos diferem
export const porConferir: (g: GrupoDeNomes) => ColunaComOutroNome[]; // reconhecidas e a escolher
export function tituloDoPainel(g: GrupoDeNomes): string;
// pages/conciliacoes/useNomes.ts: `pedido` nulo enquanto falta base ou regra
export function useNomes(pedido: PedidoDeConciliacao | null): { nomes: ConferenciaDeNomes | undefined; confirmar: (confirmadas: NomeConfirmado[]) => Promise<void> };
```

- [ ] **Step 1: Escrever os testes de `nomes.ts`:** `tituloDoPainel` dá "5 colunas mudaram de nome nesta base", "1 coluna mudou de nome nesta base" e, com duas bases, "5 colunas mudaram de nome em Livro A, 02/2030 e Livro B, 02/2030"; `agrupar` junta duas bases com as mesmas colunas e exemplos diferentes, e separa as que têm `usar` diferente.
- [ ] **Step 2: Escrever os testes da tela.** No `beforeEach`, `vi.mock("@/services/nomesService")` e `conferirNomes` responde `{ bases: [], impedimentos: [] }`: os 49 testes de hoje passam sem outra mudança. `NOMES` é a conferência do exemplo da seção 9, na base 5.

```tsx
it("pergunta embaixo da base, sem esperar o Conciliar, e nada a escolher vem marcado", async () => {
    vi.mocked(conferirNomes).mockResolvedValue(resposta(NOMES));
    await abrir("?a=2&b=5");
    const painel = await within(fiscal()).findByRole("group", { name: "2 colunas mudaram de nome nesta base" });
    expect(within(painel).getByRole("combobox", { name: "Periodo" })).toHaveTextContent("Período");
    expect(within(painel).getByRole("combobox", { name: "VL_ICMS_ST" })).toHaveTextContent("Escolha a coluna de valor");
    expect(within(painel).getByText("dinheiro")).toBeInTheDocument();
});

it("Conciliar com nome por conferir não envia e leva ao campo vazio", async () => {
    // clica em Conciliar: createConciliacao não é chamada, e o foco está no combobox "VL_ICMS_ST".
});

it("Usar e lembrar grava as duas de uma vez, e só com todas preenchidas", async () => {
    // Com o campo vazio: "Escolha a coluna.", foco nele, confirmarNomes não é chamada.
    // Depois de escolher "Valor do ICMS ST":
    expect(vi.mocked(confirmarNomes).mock.lastCall![0]).toMatchObject({
        configConciliacaoId: 10, basesFiscais: [5],
        confirmadas: [{ baseId: 5, coluna: "periodo", usar: "per_odo" }, { baseId: 5, coluna: "vl_icms_st", usar: "valor_do_icms_st" }],
    });
    // Sem nada por conferir, o painel some, e Conciliar envia.
});
```

  E mais, um teste para cada: as sugestões aparecem no topo da lista, com "120,50; 0,00; 87,10", e depois as outras colunas da planilha, sem as do app; a mesma mudança em duas bases dá um painel, e `confirmadas` leva as duas; recusa 400 aparece no painel com `role="alert"`, e o que foi escolhido continua lá; 409 recarrega bases e regras, como em `conciliar`; `impedimentos` aparece no lado dele e impede de enviar; **Corrigir a regra** leva à regra da coluna e, na volta, a tela está como antes; base marcada enquanto é lida não tem painel; **conferência pendente ou com erro 500: Conciliar envia**, e a recusa com `faltas` aparece como hoje.

- [ ] **Step 3: Rodar** `WEB -- NovaConciliacao nomes`. Expected: FAIL.
- [ ] **Step 4: Implementar.**
  - Consulta `["nomesDeColuna", texto]`, com `texto` de `montarPedido` sem o nome e `oQueMudaOResultado`; `staleTime: 0` e `placeholderData: keepPreviousData`, para o painel não piscar ao marcar outra base. A resposta de confirmar entra no cache com `setQueryData`.
  - O painel fica depois da `Opcao`, sob a primeira base do grupo na ordem da tela, num `role="group"` com o título. `data-problema` vai no painel, e não no `<li>`, e o efeito de foco passa a preferir um `[data-foco]` dentro dele: o primeiro campo vazio ou, sem nenhum, **Usar e lembrar**.
  - Reconhecida usa `CampoDeEscolha` com `comoElo`; a escolher, com moldura e `convite` "Escolha a coluna de valor" (valor e soma) ou "Escolha a coluna". O `detalhe` da opção são os exemplos, separados por "; ".
  - `CorrigirRegras` sai de `ColunasQueFaltam`, que continua com os textos de hoje. No painel: "Corrigir a regra" ou, com mais de uma, "Corrigir a regra de conciliação".
  - Base com painel não mostra também as `faltas` dela.
- [ ] **Step 5: Rodar** WEB e LINT. Expected: PASS.
- [ ] **Step 6: Conferir na tela** (ver "Conferência visual"): painel com 5 colunas em 900px, claro e escuro, e só com o teclado.
- [ ] **Step 7: Commit** `feat: Nova conciliação pergunta os nomes que mudaram`

**Conferência visual**, nas tarefas de tela: `.superpowers/redesign/demo/rodar.sh --novo` (fora do Git, na pasta principal; dados inventados), com bases de cabeçalhos trocados importadas pela tela, em 1024×768 e em 900px de largura. Sem rolagem horizontal da página, console sem erro, foco visível ao andar com Tab.

---

### Task 10: O que já foi conferido, e trocar

**Files:**
- Create: `apps/client/src/pages/conciliacoes/NomesConferidos.tsx`
- Modify: `pages/conciliacoes/{LadoDaNova,PainelDosNomes}.tsx`
- Test: `pages/conciliacoes/NovaConciliacao.test.tsx`

**Interfaces:** Consumes: `GrupoDeNomes`, `useNomes().confirmar` (Task 9). Produces: `NomesConferidos({ grupo, colunasDaBase, aoTrocar }: { grupo: GrupoDeNomes; colunasDaBase: BaseColumn[] | undefined; aoTrocar: (confirmadas: NomeConfirmado[]) => Promise<void> })`.

- [ ] **Step 1: Escrever os testes**

```tsx
it("o que já foi conferido é uma linha recolhida, e não impede de conciliar", async () => {
    // 5 lembradas: "5 colunas com outro nome, já conferidas"; nenhuma coluna à vista antes de Ver; Conciliar envia.
});
it("Trocar corrige uma confirmação na hora", async () => {
    // Ver, Trocar em "Periodo", escolher "Competência": confirmadas == [{ baseId: 5, coluna: "periodo", usar: "competencia" }].
    // A linha passa a dizer "Competência no lugar de Periodo", e o foco fica no Trocar dela.
});
it("depois de Usar e lembrar, o foco vai para a linha recolhida, e ela é anunciada", async () => {
    // role="status" com "2 colunas com outro nome, já conferidas"; o foco está em Ver.
});
```

  Uma coluna só: "1 coluna com outro nome, já conferida".

- [ ] **Step 2: Rodar.** Expected: FAIL.
- [ ] **Step 3: Implementar.** **Ver** é um botão com `aria-expanded`. Aberta, cada linha é "Período no lugar de Periodo", com **Trocar** (`aria-label` "Trocar a coluna de Periodo"), que mostra o mesmo campo do painel e grava ao escolher. Com pendentes e lembradas na mesma base, a linha fica embaixo do painel.
- [ ] **Step 4: Rodar** WEB e LINT, e a conferência visual. Expected: PASS.
- [ ] **Step 5: Commit** `feat: ver e trocar os nomes já conferidos`

---

### Task 11: Outros nomes em Regras e nos detalhes da rodada

**Files:**
- Create: `apps/client/src/pages/regras/OutrosNomes.tsx`
- Modify: `types/global.d.ts`, `pages/regras/{Conciliacao,Estorno,Cancelamento,Chave,PartesDoLado}.tsx`, `pages/regras/chavesCadastradas.ts` (tipo `ChaveDoLado`), `pages/resultado/PainelRodada.tsx`
- Test: `pages/regras/{Regras,Conciliacao,Chave}.test.tsx`, `pages/resultado/paineis.test.tsx`

**Interfaces:**
- Consumes: `outrosNomes` (Task 2), `esquecerNome` (Task 9), `job.nomes` (Task 6).
- Produces: `type OutroNome = { id: number; lado: "a" | "b"; coluna: string; titulo: string; vistoEm: string | null; tambemEm: string[] }` em `global.d.ts`, `outrosNomes?: OutroNome[]` nas três regras e em `ChaveDoLado`, `JobConciliacao.nomes?`, e `OutrosNomes({ nomes, lado, coluna })`.

- [ ] **Step 1: Escrever os testes**

```tsx
it("a regra mostra os outros nomes da coluna, e Remover vale na hora", async () => {
    // Estorno com outrosNomes [{ id: 7, lado: "a", coluna: "valor", titulo: "Total", vistoEm: "Razão, 02/2030", tambemEm: ["Chave Nota"] }]
    expect(await screen.findByText("Também aceita Total, como em Razão, 02/2030. Vale também em Chave Nota.")).toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Remover Total de Valor" }));
    expect(servidor.pedidos).toContainEqual({ metodo: "delete", url: "/nomes-de-coluna/7" });
    // A linha sai, sem diálogo; o que estava digitado e não salvo continua; o foco vai para o campo da coluna.
});
```

  E mais: na chave, sob a coluna de cada lado; remover com falha diz "Não foi possível remover" e a linha fica; nome sem título aparece como "Também aceita uma coluna sem título, como em …"; em `paineis.test.tsx`, o fato **Colunas com outro nome** diz "Período no lugar de Periodo, em Livro de Entradas, 02/2030", e não existe sem `nomes` ou com a lista vazia.

- [ ] **Step 2: Rodar.** Expected: FAIL.
- [ ] **Step 3: Implementar.** `OutrosNomes` entra no `recado` de `SeletorColuna` (nas regras) e em `PartesDoLado`, sob a etiqueta de cada coluna. Ao remover, invalide as listas de todos os `TIPOS`: o nome pode estar em outras. Nos detalhes, um dito por troca, com o rótulo das bases daquele lado da rodada.
- [ ] **Step 4: Rodar** WEB e LINT, e a conferência visual. Expected: PASS.
- [ ] **Step 5: Commit** `feat: ver e remover os outros nomes de uma coluna`

---

### Task 12: Conferir a entrega 1 com arquivos reais

Nada daqui entra no Git: nem planilha, nem nome de coluna, nem captura. O roteiro fica numa pasta temporária, com um arquivo por vez, para não pesar na máquina.

- [ ] **Step 1:** Gabarito: `cd backend && .venv/bin/python -m altool.tools.gabarito <caso em storage/ref/contador, na pasta principal>`. Expected: as mesmas 3 divergências já explicadas.
- [ ] **Step 2:** A regra real de um mês sobre os arquivos de outro, pelos serviços: 4 iguais, 5 reconhecidas e 2 a escolher, com a certa entre as 3 primeiras. Depois de confirmar, nenhuma pergunta, também após **Ler de novo**.
- [ ] **Step 3:** Medir `conferir` com colunas a escolher na maior base real. Meta: até 1 s. Acima disso, o teste do papel passa a olhar uma amostra, como `parecem_dinheiro`.
- [ ] **Step 4:** Se houver dois meses de mesmo layout, medir `em_comum` entre eles: precisa passar de 80%. Sem eles, dizer ao usuário que o limite continua sem conferir.
- [ ] **Step 5:** Mostrar ao usuário os números e a tela. **Parar aqui** até ele dizer se segue para a entrega 2 ou se quer o PR desta antes.

---

# Entrega 2: a regra que serve

### Task 13: Quais regras acham todas as colunas

**Files:**
- Modify: `backend/src/altool/services/{conferencia_de_nomes,conciliacoes}.py`, `api/routers/conciliacoes.py`, `docs/regras-de-negocio.md`
- Test: `backend/tests/test_regras_que_servem.py`

**Interfaces:**
- Consumes: `achados` (Task 5).
- Produces: `ConciliacaoService.regras_que_servem(a: list[int], b: list[int]) -> dict[str, list[int]]` e `GET /api/conciliacoes/regras-que-servem?a=1&a=3&b=2`, que devolve `{"conciliacao": [ids], "estorno": [ids], "cancelamento": [ids]}`.

- [ ] **Step 1: Escrever os testes**

```python
def test_serve_quem_acha_todas_as_colunas(m: Meses) -> None:
    m.regra_com(valor=("saldo", "total_da_nota"))  # de outro cliente: não acha as colunas em nenhuma destas bases
    assert m.concil.regras_que_servem([m.a1], [m.b1])["conciliacao"] == [m.regra]
    assert m.concil.regras_que_servem([m.a2], [m.b2])["conciliacao"] == []  # vl_icms_st está em *escolher*
    m.confirmar(m.a2, m.b2, m.b2, Meses.CERTAS_B)
    assert m.concil.regras_que_servem([m.a2], [m.b2])["conciliacao"] == [m.regra]  # a2 só tem reconhecidas
```

  `Meses` ganha `regra_com(*, valor: tuple[str, str]) -> int`, uma segunda regra de conciliação com a mesma chave. E mais: entre duas que servem, vem antes a da conciliação terminada mais recente que a usou naquela etapa, e as nunca usadas por último, da mais nova à mais antiga; estorno e cancelamento inativos não entram; regra com chave sem colunas não entra; com duas bases no lado, tem de servir às duas; base não lida é ignorada; id que não existe não derruba a resposta.

- [ ] **Step 2: Rodar.** Expected: FAIL.
- [ ] **Step 3: Implementar** com `achados` de cada regra num job só da etapa dela, lendo as bases uma vez. Serve: nenhuma *escolher* e sem impedimento. O estorno só olha `a`; o cancelamento, `b`.
- [ ] **Step 4: Rodar.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: o app sabe quais regras servem para as bases`

---

### Task 14: A regra que vem escolhida

**Files:**
- Modify: `apps/client/src/services/nomesService.ts`, `pages/conciliacoes/{escolhaInicial,guardada}.ts`, `pages/conciliacoes/{FormularioDaNova,RegrasDaNova}.tsx`
- Test: `pages/conciliacoes/{escolhaInicial.test.ts,NovaConciliacao.test.tsx}`

**Interfaces:**
- Consumes: a API da Task 13.
- Produces:

```ts
export type QueServem = Record<EtapaConciliacao, number[]>;
export function fetchRegrasQueServem(a: number[], b: number[]): Promise<{ data: QueServem }>; // nomesService
// escolhaInicial.ts. `tocadas`: as que a pessoa escolheu, ou que vieram da conciliação repetida.
export function seguirAsBases(escolha: Escolha, de: { regras: Regras; ultima?: JobConciliacao; servem?: QueServem; tocadas: EtapaConciliacao[] }): { escolha: Escolha; porServir: EtapaConciliacao[] };
// guardada.ts: Guardada ganha `tocadas?: EtapaConciliacao[]`; sem ela (entrada de antes), todas contam como tocadas.
```

- [ ] **Step 1: Escrever os testes de `seguirAsBases`**, com as regras 10 e 11 ativas e a última conciliação na 10. `seguir(de)` parte da escolha inicial (a 10, com uma base de cada lado) e completa `de` com `tocadas: []`

```ts
expect(seguir({ servem: { conciliacao: [11] } })).toMatchObject({ escolha: { conciliacao: 11 }, porServir: ["conciliacao"] });
expect(seguir({ servem: { conciliacao: [11, 10] } })).toMatchObject({ escolha: { conciliacao: 10 }, porServir: [] }); // a última serve
expect(seguir({ servem: { conciliacao: [] } })).toMatchObject({ escolha: { conciliacao: 10 }, porServir: [] });
expect(seguir({ servem: { conciliacao: [11] }, tocadas: ["conciliacao"] })).toMatchObject({ escolha: { conciliacao: 10 }, porServir: [] });
expect(seguir({ servem: undefined }).escolha.conciliacao).toBe(10); // a resposta ainda não veio
```

- [ ] **Step 2: Escrever os testes da tela:** com duas regras, marcar a base troca a escolhida e mostra "Todas as colunas desta regra existem nestas bases"; escolher outra à mão tira a frase, e marcar outra base não a troca mais; repetir uma conciliação não troca a regra dela; sair para corrigir uma regra e voltar continua seguindo as bases se a pessoa não tinha mexido; a chamada que falha deixa tudo como hoje; com uma regra só de cada tipo, nada é perguntado ao servidor.
- [ ] **Step 3: Rodar.** Expected: FAIL.
- [ ] **Step 4: Implementar.** Consulta com `keepPreviousData`, feita quando algum tipo tem mais de uma ativa. Um tipo só segue as bases quando os lados dele têm base marcada (conciliação, os dois; estorno, o contábil; cancelamento, o fiscal). `seguirAsBases` é aplicada ao desenhar, e não gravada no estado; `mudar` com a regra de um tipo o põe em `tocadas`. A frase vai embaixo da regra, em `RegrasDaNova`.
- [ ] **Step 5: Rodar** WEB e LINT, e a conferência visual. Expected: PASS.
- [ ] **Step 6: Commit** `feat: Nova conciliação vem com a regra que serve para as bases`

---

# Entrega 3: o formato da base parecida

### Task 15: A base parecida

**Files:**
- Modify: `backend/src/altool/services/bases.py`, `api/routers/bases.py`, `docs/regras-de-negocio.md` (1.7)
- Test: `backend/tests/test_base_parecida.py`

**Interfaces:**
- Consumes: `parecidos` (Task 1), `colunas_da_planilha` (Task 2), `_dinheiro_pelo_titulo`, `normalizar_periodo`.
- Produces: `BasesService.parecida(base_id: int) -> dict[str, Any] | None` e `GET /api/bases/{id}/parecida`, que devolve `{"data": {"id", "nome", "periodo"} | null}`, ou 404 se a base não existe.

- [ ] **Step 1: Escrever os testes**

```python
def test_sugere_a_do_periodo_mais_novo_que_marcaria_algo(c: Cenario) -> None:
    jan, fev = _base(c, "01/2030", dinheiro=["valor"]), _base(c, "02/2030", dinheiro=["valor"])
    _base(c, "03/2030")  # parecida, mas sem marca: não esconde a de fevereiro
    abril = _base(c, "04/2030")
    assert c.bases.parecida(abril) == {"id": fev, "nome": "Livro", "periodo": "02/2030"}
    c.marcar_monetaria(abril, "valor")
    assert c.bases.parecida(abril) is None  # não marcaria mais nada
```

  E mais, sempre com `None`: base com referência; base não lida; de outro lado; de outro subtipo (se a base tem um); layout com menos de 80% em comum. No mesmo período, vale a importada por último; período que não é mês e ano fica por último. Só a coluna de valor marcada aqui não esconde a sugestão das outras.

- [ ] **Step 2: Rodar.** Expected: FAIL.
- [ ] **Step 3: Implementar**, sem abrir o DuckDB.
- [ ] **Step 4: Rodar.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: o app acha a base de que copiar o formato`

---

### Task 16: "Usar o formato dela"

**Files:**
- Create: `apps/client/src/pages/bases/SugestaoDeFormato.tsx`
- Modify: `services/baseService.ts`, `pages/bases/{formato.ts,PainelFormato.tsx,UmaBase.tsx}`, `pages/conciliacoes/LadoDaNova.tsx`
- Test: `pages/bases/UmaBase.test.tsx`, `pages/conciliacoes/NovaConciliacao.test.tsx`

**Interfaces:**
- Consumes: a API da Task 15.
- Produces: `getBaseParecida(id: number): Promise<{ data: { data: Pick<Base, "id" | "nome" | "periodo"> | null } }>` em `baseService`; `usarFormatoDe(baseId: number, referencia: number): Promise<number>` em `formato.ts` (os dois pedidos de `PainelFormato`, que passa a chamá-la; devolve quantas colunas mudaram); `SugestaoDeFormato({ base }: { base: Base })`.

- [ ] **Step 1: Escrever os testes**

```tsx
it("sugere o formato da base parecida, e só copia quando a pessoa clica", async () => {
    // getBaseParecida responde { id: 4, nome: "Livro de Entradas", periodo: "01/2030" }
    expect(await screen.findByText(/Tem as mesmas colunas de Livro de Entradas, 01\/2030\./)).toBeInTheDocument();
    // Nenhum PATCH nem POST até aqui. Clicar em "Usar o formato dela":
    // PATCH /bases/12 { reference_base_id: 4 }, depois POST /bases/4/reuse-monetary { targetBaseIds: [12], matchBy: "excel_name" }.
    expect(await screen.findByRole("status")).toHaveTextContent("3 colunas passaram a ser dinheiro.");
});
```

  E mais: clique duplo copia uma vez; falha diz "Não foi possível trocar o formato", com o motivo, e o botão continua; sem parecida, nada aparece; em Nova conciliação, só embaixo de base marcada, sem referência e já lida, e a base que vem sem sugestão não faz a tela pular; `PainelFormato` segue com os testes de hoje sem mudança.

- [ ] **Step 2: Rodar.** Expected: FAIL. Em `NovaConciliacao.test.tsx`, o `beforeEach` responde `{ data: null }`.
- [ ] **Step 3: Implementar.** Consulta `[...basesQueryKey, id, "parecida"]`, que cai junto com a da base em `atualizarBase`. O resultado da cópia continua à vista depois que a sugestão some.
- [ ] **Step 4: Rodar** WEB e LINT, e a conferência visual nas duas telas. Expected: PASS.
- [ ] **Step 5: Commit** `feat: sugerir o formato da base parecida`

---

### Task 17: Conferência final

- [ ] **Step 1:** PY, RUFF, WEB e LINT inteiros, e o gabarito outra vez. Expected: tudo passa, com as mesmas 3 divergências explicadas.
- [ ] **Step 2:** Percorrer os nove critérios da seção 11 da spec e anotar, para cada um, o teste ou a medição que o cobre. O que não tiver um, dizer ao usuário.
- [ ] **Step 3:** Abrir com a versão anterior (`origin/master`) uma cópia do banco usado na conferência visual: o app abre, as regras aparecem e uma conciliação antiga exporta.
- [ ] **Step 4:** Mostrar o resultado ao usuário. PR só se ele pedir.
