# Redesign Razonete Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trocar toda a interface do AL-Tool pela direção Razonete (conta em T), mantendo as cores e tudo o que o app já faz.

**Architecture:** O front ganha uma casca nova (barra superior) e um conjunto pequeno de peças comuns, e cada tela é reescrita sobre elas, uma parte por vez, com o app inteiro funcionando ao fim de cada parte. O backend ganha uma leitura por nota (`/notas`), leitura sem espera do DuckDB e contagens guardadas no SQLite. As regras do motor não mudam.

**Tech Stack:** React 18, Vite 5, Tailwind 3, Radix/shadcn, TanStack Query 5, react-hook-form com zod, Vitest (novo, só desenvolvimento); Python 3.12+, FastAPI, DuckDB 1.5, SQLite, pytest.

**Spec:** `docs/superpowers/specs/2026-12-23-redesign-razonete-design.md`. Leia a seção citada em cada tarefa. Mockup: `.superpowers/redesign/razonete.html` (fora do Git; CSS de referência em `base.css`, `a.css`, `a2.css`). Onde divergirem, vale a spec.

## Global Constraints

- **Cores:** nenhum valor existente em `apps/client/src/index.css` muda. Só entram `--linha`, `--marca-aviso` e `--marca-erro`.
- **Tipo:** Archivo, uma família só, empacotada. Títulos com `font-stretch: 88%` e peso 650 a 700; números tabulares; corpo 14px, apoio 13px, título da página 22px.
- **Espinha:** linha de 3px sob os cabeçalhos e duas verticais de 2px, na cor do texto. Linha de dados com 32px e fio de 1px.
- **Proibido:** cartão como estrutura de página, número gigante com rótulo, rótulo em caixa-alta, ponto médio como separador, seta em botão (exceto o sentido da cópia em Atribuições), fonte monoespaçada em dados, faixa colorida lateral, animação de entrada.
- **Movimento:** só em resposta a uma ação: painel 180ms, menu e recolher 120ms; nenhum com `prefers-reduced-motion`.
- **Largura mínima** 900px, sem rolagem horizontal da página. Alvo de clique com 28px ou mais. Texto com contraste 4,5:1; marcas e contornos, 3:1.
- **Situações**, sempre nesta ordem: Com diferença (`dif`, `02_`), Não encontrado (`nao`, `03_`), Não avaliado (`nav`, `04_`), Conciliado (`conc`, `01_`). O prefixo não aparece na tela.
- **Textos** em português, frase normal, verbo igual do botão à confirmação. Os textos entre aspas na spec são literais.
- **Offline:** nada de rede em produção. **Repositório público:** só dados fictícios em teste, captura e commit.
- **Contrato que não muda:** `GET /conciliacoes/{id}/resultado`, conteúdo do ZIP, regras do motor. Conciliação antiga, inclusive sem fotografia, continua abrindo.
- **Commits** locais na branch `feature/redesign-razonete`, um por tarefa, com o trailer de coautoria da sessão. Nada de push nem PR sem pedido.

**Comandos** (a partir da raiz):

| Nome | Comando |
|---|---|
| PY | `cd backend && .venv/bin/python -m pytest` |
| RUFF | `cd backend && .venv/bin/ruff check src` |
| WEB | `npm --workspace=apps/client test` |
| LINT | `npm --workspace=apps/client run lint` |
| BUILD | `npm run client:build` |
| DEMO | `.superpowers/redesign/demo/rodar.sh --novo` (dados fictícios em `http://127.0.0.1:3111`; rode BUILD antes) |

**Conferência visual**, no fim de cada tarefa de tela: DEMO, abrir a tela em 1024×768 e 900px de largura, claro e escuro. Conferir o que a tarefa pede e mais: sem rolagem horizontal da página, console sem erro, foco visível ao andar com Tab. Antes de editar interface, ler `~/.claude/skills/impeccable/reference/craft-floor.md`.

**Fecho de toda tarefa:** os testes da tarefa, RUFF ou LINT+BUILD conforme o que mudou, e o commit indicado.

## Review Focus

1. **Tela aberta de algo que acabou de ser excluído** (a tabela some entre a lista e a leitura): 404 e "Esta conciliação não existe mais", nunca erro 500. Tarefas 5 e 8.
2. **Clique duplo** em Conciliar, Copiar colunas, Importar ou Excluir: uma ação só. Tarefas 2, 13, 16 e 22.
3. **Nota com milhares de linhas** (chave repetida na base inteira): a lista não trava e o painel diz "50 de 5.000 linhas". Tarefas 6 e 9.
4. **Período escrito de outro jeito** (`1/2025`, `" 12/2025 "`, `13/2025`, `dez/25`): agrupa o que é mês e ano e não descarta o resto. Tarefas 11 e 14.
5. **Nome de conciliação muito longo ou só com símbolos**: o ZIP é gerado e baixado. Tarefa 7.

## Ajustes à spec descobertos ao planejar

- O `id` da nota é a primeira linha dela (`A1`, `B5`), e não `CHAVE_2|20035`: uma chave pode ter `/` e quebraria o endereço.
- `valorA` também é nulo quando o valor é ilegível. Quem diz se o lado existe é `linhasA > 0`.
- `/notas` devolve ainda `sinalInvertido`, para o cabeçalho do valor fiscal.
- "O que falta fazer" é calculado no backend (`GET /conciliacoes/pendencias`), porque a lista da tela é paginada.
- A leitura automática hoje só funciona com a tela Bases aberta. Passa a valer no app inteiro.
- As telas pedem as bases sem tamanho de página e só veem as 20 mais novas. Passam a pedir 1000.
- `/regras` tem uma página provisória entre as Partes 1 e 5, com links para as telas antigas.

---

# Parte 1: Fundação

### Task 1: Ferramentas de teste, fonte e variáveis

**Files:**
- Modify: `apps/client/package.json`, `apps/client/vite.config.ts`, `apps/client/tailwind.config.ts`, `apps/client/src/index.css`, `apps/client/src/main.tsx`, `.github/workflows/testes.yml`
- Create: `apps/client/src/test/setup.ts`
- Test: `apps/client/src/test/tema.test.ts`

**Interfaces:**
- Produces: script `test` (`vitest run`); classes Tailwind `border-linha`, `text-marca-aviso`, `bg-marca-aviso`, `text-marca-erro`, `border-marca-erro`; classe `.titulo` (peso 680, `font-stretch: 88%`).

- [ ] **Step 1:** `git switch -c feature/redesign-razonete` a partir do HEAD atual (`2a4e2cc`; a `master` local está atrasada); commit só da spec e deste plano (`docs: desenho e plano do redesign Razonete`). `.superpowers/` fica fora.
- [ ] **Step 2:** No workspace `apps/client`, instalar `@fontsource-variable/archivo@^5.3.1` e, como dev, `vitest@^2.1`, `jsdom@^25`, `@testing-library/react@^16`, `@testing-library/dom@^10`, `@testing-library/user-event@^14`, `@testing-library/jest-dom@^6`. Desinstalar `lovable-tagger` e `@fontsource/inter`.
- [ ] **Step 3:** `vite.config.ts`: `defineConfig` de `vitest/config`, sem `componentTagger`, com `test: { environment: 'jsdom', setupFiles: './src/test/setup.ts' }`. `setup.ts` importa `@testing-library/jest-dom/vitest`, chama `cleanup` em `afterEach` e define `ResizeObserver`, `matchMedia`, `scrollIntoView` e `hasPointerCapture` vazios (Radix precisa, o jsdom não tem).
- [ ] **Step 4: Teste que falha**, em `tema.test.ts`, lendo `index.css` com `readFileSync`:

```ts
const ORIGINAIS = { // cores aprovadas: não podem mudar
  claro: { background: '0 0% 98%', foreground: '222 47% 11%', card: '0 0% 100%', primary: '162 100% 40%', secondary: '214 32% 91%', muted: '210 40% 96%', 'muted-foreground': '215 16% 47%', destructive: '0 84% 60%', success: '142 76% 36%', warning: '38 92% 50%', border: '214 32% 91%' },
  escuro: { background: '220 18% 10%', foreground: '210 20% 96%', card: '220 16% 14%', primary: '162 100% 40%', secondary: '217 20% 24%', muted: '220 12% 22%', 'muted-foreground': '220 10% 70%', destructive: '0 63% 31%', success: '142 70% 45%', warning: '38 92% 50%', border: '220 12% 26%' },
};
const NOVAS = {
  claro: { linha: '222 47% 11% / 0.48', 'marca-aviso': '38 92% 38%', 'marca-erro': '0 84% 60%' },
  escuro: { linha: '210 20% 96% / 0.38', 'marca-aviso': '38 92% 50%', 'marca-erro': '0 84% 60%' },
};
it.each(['claro', 'escuro'] as const)('as cores do tema %s não mudaram', (t) => {
  expect(variaveis(css, t)).toMatchObject({ ...ORIGINAIS[t], ...NOVAS[t] });
});
it.each(['claro', 'escuro'] as const)('marcas e contornos têm contraste 3:1 no tema %s', (t) => {
  for (const nome of ['linha', 'marca-aviso', 'marca-erro', 'success']) {
    expect(contraste(variaveis(css, t), nome, 'background')).toBeGreaterThanOrEqual(3);
  }
});
```

`variaveis(css, tema)` devolve `Record<string, string>` do bloco `:root` ou `.dark`; `contraste` compõe a transparência sobre o fundo e usa a fórmula da WCAG. Os dois ficam no próprio teste.
- [ ] **Step 5:** WEB. Esperado: falha por faltar `linha`.
- [ ] **Step 6:** `index.css`: as três variáveis nos dois temas; `body` com 14px, `font-variant-numeric: tabular-nums`; `:focus-visible { outline: 2px solid hsl(var(--foreground)); outline-offset: 1px }`; `.titulo`; bloco `prefers-reduced-motion` zerando transições e animações. `tailwind.config.ts`: `fontFamily.sans: ['"Archivo Variable"', 'system-ui', 'sans-serif']` e as cores novas. `main.tsx`: `@fontsource-variable/archivo/wdth.css` no lugar da Inter.
- [ ] **Step 7:** `testes.yml`: `npm --workspace=apps/client test` depois do lint. WEB, LINT e BUILD passam; `dist/assets` tem `archivo-latin-wdth-normal`.
- [ ] **Step 8:** Commit `feat(client): fonte Archivo, variáveis de traço e testes do front`.

### Task 2: Peças comuns

**Files:**
- Create: `apps/client/src/lib/situacao.ts`, `lib/formato.ts`; em `components/razonete/`: `Razonete.tsx`, `Situacao.tsx`, `CabecalhoPagina.tsx`, `MenuAcoes.tsx`, `PainelLateral.tsx`, `DialogoConfirmar.tsx`, `AreaTracejada.tsx`, `RodapeAcoes.tsx`
- Modify: `components/ui/{button,input,select,checkbox,dropdown-menu,sheet,alert-dialog,dialog}.tsx` (contorno de campo `border-linha`, foco do `index.css`, tempos de animação)
- Test: `lib/formato.test.ts`, `components/razonete/pecas.test.tsx`

**Interfaces (Produces):**

```ts
// lib/situacao.ts
export type Situacao = 'dif' | 'nao' | 'nav' | 'conc';
export type Contagem = Record<Situacao, number>;
export const SITUACOES: ReadonlyArray<{ id: Situacao; nome: string }>; // na ordem global
export function pendentes(c: Contagem): number; // dif + nao + nav
export function totalDeNotas(c: Contagem): number;
export function motivo(grupo: string | null, lados: { a: boolean; b: boolean }, nomeDaChave?: string | null): string; // tabela "Por que a nota está ali", spec 8.3
// lib/formato.ts
export function inteiro(n: number): string;                      // 1034 → "1.034"
export function valor(n: number | null | undefined): string;     // 1234.5 → "1.234,50"; nulo → ""
export function diferenca(n: number): string;                    // 184.7 → "+184,70"; -3 → "−3,00" (U+2212); 0 → "0,00"
export function data(iso?: string | null): string;               // "23/12/2026"; vazio → ""
// components/razonete
export function RazoneteCabecalho(p: { esquerda?: ReactNode; centro?: ReactNode; direita?: ReactNode; colunas?: string }): JSX.Element;
export function RazoneteLinha(p: { esquerda?: ReactNode; centro?: ReactNode; direita?: ReactNode; colunas?: string; className?: string }): JSX.Element;
export function MarcaSituacao(p: { situacao: Situacao }): JSX.Element;            // decorativa: aria-hidden
export function BarraProporcional(p: { contagem: Contagem; destaque?: Situacao }): JSX.Element; // role="img", rótulo "143 com diferença, 192 não encontradas…"
export function CabecalhoPagina(p: { titulo: string; apoio?: ReactNode; children?: ReactNode }): JSX.Element;
export type ItemMenu = 'separador' | { rotulo: string; icone: LucideIcon; aoEscolher: () => void; destrutivo?: boolean; desabilitado?: boolean };
export function MenuAcoes(p: { rotulo: string; itens: ItemMenu[] }): JSX.Element;
export function PainelLateral(p: { titulo: string; aberto: boolean; aoFechar: () => void; children: ReactNode; rodape?: ReactNode }): JSX.Element; // 360px, direita
export function DialogoConfirmar(p: { aberto: boolean; aoFechar: () => void; titulo: string; children: ReactNode; confirmar: string; aoConfirmar: () => Promise<unknown> | void; manter?: string; digitar?: string }): JSX.Element;
export function AreaTracejada(p: { children: ReactNode; aoClicar?: () => void; aoSoltar?: (arquivos: File[]) => void }): JSX.Element;
export function RodapeAcoes(p: { resumo: ReactNode; children: ReactNode }): JSX.Element;
```

Colunas padrão do T: `minmax(0,1fr) minmax(300px,1.25fr) minmax(0,1fr)`. Ação destrutiva: texto normal, ícone `text-marca-erro`.

- [ ] **Step 1: Testes que falham.** `formato.test.ts`: um caso por comentário acima. `pecas.test.tsx`:

```tsx
it('foco começa em Manter e Esc fecha sem confirmar', async () => { /* render; expect(getByRole('button',{name:'Manter'})).toHaveFocus(); keyboard('{Escape}'); expect(aoFechar).toHaveBeenCalled(); expect(aoConfirmar).not.toHaveBeenCalled() */ });
it('clique duplo confirma uma vez', async () => { /* aoConfirmar devolve promessa pendente; dblClick; expect(aoConfirmar).toHaveBeenCalledTimes(1) */ });
it('com digitar="APAGAR" o botão só libera com o texto exato', async () => { /* disabled → type('apagar') ainda disabled → clear, type('APAGAR') → enabled */ });
it('a barra diz as quantidades em texto', () => { /* getByRole('img', { name: '1 com diferença, 2 não encontradas, 0 não avaliadas, 3 conciliadas' }) */ });
it('item destrutivo do menu chama a ação', async () => { /* abre pelo teclado, Enter, expect chamado 1 vez */ });
it.each([
  ['Encontrado com diferença, BASE A MAIOR', { a: true, b: true }, 'Nota', 'A nota bate, o valor não. Casou por Nota.'],
  ['Não encontrado', { a: true, b: false }, null, 'Só existe na contábil.'],
  ['Não encontrado', { a: false, b: true }, null, 'Só existe na fiscal.'],
  ['NF Cancelada', { a: false, b: true }, null, 'Nota cancelada na base fiscal.'],
  ['Conciliado', { a: true, b: true }, 'Nota e Valor', 'A nota e o valor batem. Casou por Nota e Valor.'],   // a spec não traz
  ['Conciliado_Estorno', { a: true, b: false }, null, 'Estornada: soma zero com o par.'],                     // a spec não traz
  [null, { a: true, b: false }, null, 'Nenhuma etapa desta rodada marcou esta linha.'],                       // a spec não traz
])('motivo de %s', (grupo, lados, chave, texto) => expect(motivo(grupo, lados, chave)).toBe(texto));
```

- [ ] **Step 2:** WEB: falha por módulo inexistente. **Step 3:** implementar. A espinha usa `border-x-2 border-foreground` no centro e o fio de linha em `box-shadow: inset 0 -1px`, porque `border-bottom` corta a vertical. **Step 4:** WEB, LINT, BUILD.
- [ ] **Step 5:** Commit `feat(client): peças comuns do Razonete`.

### Task 3: Barra superior, Preferências e rotas

Spec 6 e 9.

**Files:**
- Create: `components/BarraSuperior.tsx`, `components/Preferencias.tsx`, `hooks/usePreferencias.ts`, `pages/regras/IndiceProvisorio.tsx`
- Modify: `components/Layout.tsx`, `App.tsx`, `pages/Bases.tsx` (sai o switch; usa o hook), `backend/src/altool/services/maintenance.py`
- Delete: `components/{AppSidebar,AppHeader,ThemeToggle,NavLink,MetricCard}.tsx`, `pages/Dashboard.tsx`, `components/ui/sidebar.tsx`, `hooks/use-mobile.tsx`
- Test: `components/BarraSuperior.test.tsx`, `backend/tests/test_conciliacoes.py`

**Interfaces:**
- Consumes: `DialogoConfirmar`, `MenuAcoes` (Task 2).
- Produces: `useLeituraAutomatica(): [boolean, (v: boolean) => void]` (chave `autoIngestEnabled`, padrão ligado, em sincronia entre componentes); `<NaBarra>{conteudo}</NaBarra>`, que a página usa para pôr a busca no espaço reservado da barra (portal); `Layout` com `main` de altura cheia e rolagem interna.

- [ ] **Step 1: Testes que falham:** a barra tem exatamente os links Conciliações, Bases, Atribuições e Regras; em `/`, `/conciliacoes/3` e `/conciliacoes/new` o atual (`aria-current="page"`) é Conciliações; em `/configs/estorno`, Regras; a linha "Licença ativa até 23/12/2027" só aparece com `expiresAt`; "Apagar bases e conciliações" exige digitar APAGAR e chama `maintenanceCleanup` uma vez. No backend, `test_apagar_so_os_arquivos_libera_nova_exportacao`: depois de `cleanup_storage()`, `arquivo_exportado` e `export_status` do job são nulos.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar. Preferências é um `DropdownMenu` com tema (três opções, `next-themes`), a leitura automática, as duas limpezas (`maintenanceCleanupStorage`, `maintenanceCleanup`, textos da tabela de confirmações) e a licença. Rotas: `/` mostra `Conciliacoes`; `/conciliacoes` redireciona para `/`; `/regras` mostra a página provisória com links para as 7 telas antigas. `cleanup_storage` zera as duas colunas em `jobs_conciliacao` e `atribuicao_runs`.
- [ ] **Step 4:** WEB, LINT, BUILD, PY `tests/test_conciliacoes.py`, RUFF. Conferência visual: barra de 50px, sublinhado verde de 3px, todas as telas antigas abrem dentro da casca nova.
- [ ] **Step 5:** Commit `feat: barra superior e Preferências no lugar da barra lateral e do Dashboard`.

---

# Parte 2: Resultado

### Task 4: Leitura sem espera

Spec 10.3.

**Files:**
- Modify: `backend/src/altool/engine/data_store.py`; leituras em `services/conciliacoes.py` (`resultado`, `_metrics`), `services/bases.py` (`preview`, `_row_count`), `services/atribuicoes.py` (`results`)
- Test: `backend/tests/test_leitura.py`

**Interfaces (Produces):** `DuckDBStore.ler() -> ContextManager[duckdb.DuckDBPyConnection]`: cursor novo, fora da trava, fechado ao sair. Só para leitura.

- [ ] **Step 1: Testes que falham**

```python
def _em_thread(f):
    out = []
    t = Thread(target=lambda: out.append(f()), daemon=True)
    t.start(); t.join(5)
    return out  # vazio se travou

def test_ler_nao_espera_quem_esta_com_a_trava():
    data = DuckDBStore(None)
    with data.use() as con:
        con.execute("CREATE TABLE t AS SELECT 7 AS x")
        def ler():
            with data.ler() as c:
                return c.execute("SELECT x FROM t").fetchone()[0]
        assert _em_thread(ler) == [7]

def test_resultado_abre_durante_uma_rodada(tmp_path): ...      # Cenario com 1 job; dentro de data.use(), concil.resultado(job) em thread devolve total > 0
def test_resultado_abre_durante_uma_exportacao(tmp_path): ...  # process_export em thread; resultado responde enquanto ela roda, e o ZIP sai íntegro
def test_excluir_com_leitura_aberta(tmp_path): ...  # ler() com fetchmany no meio; concil.delete(job) e bases.delete_base(id) não falham, e a leitura termina
```

- [ ] **Step 2:** PY `tests/test_leitura.py`: falha (`ler` não existe). **Step 3:** implementar com `self._con.cursor()` e trocar as leituras listadas. Gravação e o que grava depois de ler continuam em `use()`. **Step 4:** PY completo e RUFF.
- [ ] **Step 5:** Commit `feat(backend): ler o DuckDB sem esperar rodada nem exportação`.

### Task 5: `GET /conciliacoes/{id}/notas`

Spec 8.3 e 10.1.

**Files:**
- Create: `backend/src/altool/services/notas.py`
- Modify: `services/conciliacoes.py`, `api/routers/conciliacoes.py`
- Test: `backend/tests/test_notas.py`

**Interfaces:**
- Consumes: `DuckDBStore.ler()`, `busca.filtro`, `busca.colunas_pesquisaveis`, `fotografia.pares_ligados`.
- Produces:

```python
# services/notas.py
SITUACOES = {"dif": STATUS_FOUND_DIFF, "nao": STATUS_NOT_FOUND, "nav": STATUS_NAO_AVALIADO, "conc": STATUS_CONCILIADO}
def listar(con, *, tabela: str, foto: dict | None, page: int = 1, page_size: int = 50,
           situacao: str | None = None, grupo: str | None = None, lado: str | None = None,
           search: str | None = None, search_column: str | None = None, ordem: str = "arquivo",
           colunas_a: Sequence[str] = (), colunas_b: Sequence[str] = ()) -> dict[str, Any]
def contar(con, tabela: str) -> dict[str, Any]
# {"situacao": {"dif","nao","nav","conc"}, "grupo": {"a": {...}, "b": {...}}, "linhas": {"a": n, "b": n}}; chave "" = sem marca
# services/conciliacoes.py
ConciliacaoService.notas(job_id: int, **filtros) -> dict[str, Any] | None   # None: job ou tabela não existe
```

Resposta: o JSON da spec 10.1, com os ajustes do topo deste plano e mais `searchColumns`, igual ao de `/resultado`. `resumo.grupo` é sempre `{"a": {}, "b": {}}`, preenchido só em rodada sem comparação. `chave` só vem com `CHAVE_n`: em linha estornada o banco guarda `Estorno c/` em `key_id`, e a API devolve nulo.

O agrupamento, já provado num rascunho (tabela sintética com 200 mil linhas por lado: 0,03 a 0,07 s por consulta; falta medir na API com dados do app, Task 24):

```sql
WITH linhas AS (
  SELECT *, CASE WHEN chave_valor IS NULL THEN origem || row_id ELSE key_id || '|' || chave_valor END AS nota FROM "{tabela}"),
notas AS (
  SELECT nota, any_value(status) AS status, any_value(grupo) AS grupo, any_value(key_id) AS key_id, any_value(chave_valor) AS chave_valor,
         count(*) FILTER (origem = 'A') AS linhas_a, count(*) FILTER (origem = 'B') AS linhas_b,
         min(row_id) FILTER (origem = 'A') AS row_a, min(row_id) FILTER (origem = 'B') AS row_b,
         max(value_a) FILTER (origem = 'A') AS valor_a, max(value_b) FILTER (origem = 'B') AS valor_b, max(difference) AS dif
  FROM linhas GROUP BY nota)
```

Regras: ordem `arquivo` = `row_a NULLS LAST, row_b`; `diferenca` = `abs(dif) DESC NULLS LAST` e depois a do arquivo; com busca, a chave exata vem antes, como hoje. Uma nota entra na busca se qualquer linha dela casar. Valores das colunas: uma consulta por lado na tabela da base fotografada, `WHERE rowid IN (primeiras linhas da página)`; coluna monetária sai como número por `valor_sql`, ou texto cru se ilegível. `padrao`: colunas da primeira chave sem a de valor e sem derivadas, depois as mapeadas; sem chaves, as de `_colunas_da_linha`. Sem fotografia, colunas e valores vêm do JSON `a_values`/`b_values`.

- [ ] **Step 1: Testes que falham**, com este cenário:

```python
A = [["Nota", "Fornecedor", "Valor"], ["1", "Ipê", 100], ["2", "Ipê", 50], ["3", "Sul", 10],
     ["3", "Sul", 20], ["4", "Sul", 7], ["6", "Sul", "abc"]]
B = [["NF", "CFOP", "Total"], ["1", "1101", 100], ["2", "1101", 30], ["2", "1556", 15],
     ["3", "1101", 15], ["3", "1101", 15], ["5", "1101", 9]]
# c.conciliar(a, b, chaves=[(["nota"], ["nf"])], valor=("valor", "total"))

def test_uma_linha_por_nota(c, job):
    r = c.concil.notas(job)
    assert [(n["id"], n["situacao"], n["linhasA"], n["linhasB"]) for n in r["data"]] == [
        ("A0", "conc", 1, 1), ("A1", "dif", 1, 2), ("A2", "conc", 2, 2),
        ("A4", "nao", 1, 0), ("A5", "nav", 1, 0), ("B5", "nao", 0, 1)]
    assert r["resumo"]["situacao"] == {"dif": 1, "nao": 2, "nav": 1, "conc": 2}

def test_nota_com_diferenca(c, job):
    r = c.concil.notas(job, situacao="dif", colunas_b=["nf", "cfop"])
    [n] = r["data"]
    assert (n["valorA"], n["valorB"], n["diferenca"], n["chave"], n["chaveValor"]) == (50, 45, 5, "CHAVE_1", "2")
    assert n["b"] == {"nf": "2", "cfop": "1101"}
    assert r["somas"] == {"a": 50, "b": 45, "diferenca": 5} and r["total"] == 1

def test_sem_comparacao_nao_ha_diferenca(c, job):   # nao e nav: diferenca None; somas["diferenca"] ignora
    r = c.concil.notas(job, situacao="nao")
    assert [(n["valorA"], n["valorB"], n["diferenca"]) for n in r["data"]] == [(7, None, None), (None, 9, None)]
```

E, um `assert` direto para cada: `test_somas_batem_com_o_comparativo` (soma de `diferenca` das `dif` = soma da coluna de valor das mesmas linhas no `comparativo.xlsx` de `c.exportar`, com e sem `inverter`); `test_sinal_invertido` (`sinalInvertido` verdadeiro, valorB −45, diferença 95); `test_busca_conta_em_todas_as_situacoes` (buscar "2" com `situacao="conc"`: `resumo` mostra `dif` 1 e `data` vazio); `test_busca_por_coluna_de_uma_linha_traz_a_nota` (`col:CFOP`, "1556" → só `A1`); `test_maiores_diferencas_primeiro` (duas `dif`, −9 antes de 5); `test_coluna_desconhecida` (`colunas_a=['x"; DROP']` → `ValueError`, 400 na API); `test_varios_periodos`; `test_base_excluida`; `test_sem_fotografia` (valores de `a_values`); `test_so_estorno` (cenário de `test_etapas_isoladas.py`: `resumo["grupo"] == {"a": {"Conciliado_Estorno": 2, "": 1, "Documentos estornados": 1}, "b": {}}`; `grupo=""` devolve 1); `test_paginas_nao_repetem`; `test_tabela_excluida_responde_404` (DROP da tabela antes da chamada HTTP).

- [ ] **Step 2:** PY `tests/test_notas.py`: falha. **Step 3:** implementar. Rota com `colunasA: list[str] = Query(default=[])` (parâmetro repetido). `CatalogException` durante a leitura vira `None`, e a rota, 404. **Step 4:** PY completo e RUFF.
- [ ] **Step 5:** Commit `feat(backend): resultado por nota, com os dois lados juntos`.

### Task 6: `GET /conciliacoes/{id}/notas/{notaId}`

Spec 8.3 (Campo a campo) e 10.2.

**Files:** Modify `services/notas.py`, `services/conciliacoes.py`, `api/routers/conciliacoes.py`; Test `backend/tests/test_notas.py`.

**Interfaces (Produces):** `notas.uma(con, *, tabela, foto, nota_id: str, colunas_a=(), colunas_b=(), limite=50) -> dict | None`:

```python
{"id", "situacao", "grupo", "chave", "nomeDaChave",      # nomeDaChave: títulos das colunas da chave em A, "Nota Fiscal e Valor"
 "valorA", "valorB", "diferenca", "totalA", "totalB",
 "campos": [{"tituloA": str | None, "tituloB": str | None, "a": Any, "b": Any, "igual": bool | None}],
 "linhasA": [{"rowId", "base", "periodo", "valor", "valores": {}}], "linhasB": [...]}
```

`campos`: primeiro os de `pares_ligados` sem repetir e sem derivadas, depois o valor, depois as colunas pedidas que não têm par (`igual: None`). `igual` compara `normalizar_parte` dos dois lados (`valor=True` nas monetárias) e só existe quando `totalA == totalB == 1`; na linha do valor, compara a soma com tolerância `EPSILON`. `valor` da linha fiscal usa o sinal da comparação.

- [ ] **Step 1: Testes que falham:** `A1` tem `totalB` 2, `linhasB` com 30 e 15, valor `igual False` e nota `igual None`; `"000123"` e `"123"` dão `igual True`; mapeamento Data x Entrada com datas diferentes dá `igual False`; chave repetida em 60 linhas dá `totalA` 60 e 50 em `linhasA`; `A999`, `X1` e `A1;` dão 404; sem par, `linhasB` é `[]`.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar; `nota_id` só passa se casar `[AB]\d+`. **Step 4:** PY, RUFF.
- [ ] **Step 5:** Commit `feat(backend): detalhe da nota com comparação campo a campo`.

### Task 7: Um ZIP por conciliação

Spec 10.6.

**Files:** Modify `services/conciliacoes.py` (`_export_dir`, `process_export`, `delete`, `_safe_filename`), `services/maintenance.py` (`_clear_dir`), `docs/regras-de-negocio.md` (seção 7); Test `backend/tests/test_conciliacoes.py`.

**Interfaces (Produces):** arquivo em `EXPORT_DIR/{job_id}/{nome}.zip`; nome de no máximo 80 caracteres antes da extensão.

- [ ] **Step 1: Testes que falham**

```python
def test_mesmo_nome_nao_sobrescreve(c):        # dois jobs "Fechamento", bases diferentes: cada download traz os próprios valores
def test_excluir_apaga_o_zip(c):               # a pasta do job some; a do outro fica
def test_zip_antigo_compartilhado_fica(c):     # dois jobs apontando para EXPORT_DIR/x.zip: excluir um mantém o arquivo; excluir o outro apaga
def test_nome_longo_ou_so_simbolos(c):         # "á" * 300 e "///" exportam e baixam; "///" vira conciliacao_{id}
def test_limpeza_entra_nas_pastas(c):          # cleanup_storage apaga EXPORT_DIR/1/x.zip e conta 1
```

- [ ] **Step 2:** Ver falhar. **Step 3:** implementar. `delete` só apaga caminho que esteja dentro de `_export_dir()`. **Step 4:** PY completo, RUFF.
- [ ] **Step 5:** Commit `fix(export): cada conciliação tem o seu ZIP, apagado junto com ela`.

### Task 8: Tela do resultado: filtros, tabela, busca e colunas

Spec 8.3 e 11.

**Files:**
- Create: `services/notasService.ts`, `hooks/useNotas.ts`, `lib/colunasVisiveis.ts`; em `pages/resultado/`: `Resultado.tsx`, `FiltrosSituacao.tsx`, `TabelaNotas.tsx`, `MenuColunas.tsx`, `BuscaNotas.tsx`, `TabelaSimples.tsx`
- Modify: `App.tsx` (`/conciliacoes/:id`), `types/global.d.ts`
- Delete: `pages/ConciliacaoDetails.tsx` só na Task 9
- Test: `lib/colunasVisiveis.test.ts`, `pages/resultado/Resultado.test.tsx`

**Interfaces:** Consumes `NaBarra` (Task 3), `/notas` (Task 5). Produces:

```ts
// services/notasService.ts
export type Coluna = { nome: string; titulo: string; monetaria: boolean; padrao: boolean };
export type Nota = { id: string; situacao: Situacao | null; grupo: string | null; chave: string | null; chaveValor: string | null; valorA: number | null; valorB: number | null; diferenca: number | null; linhasA: number; linhasB: number; a: Record<string, unknown> | null; b: Record<string, unknown> | null };
export type PaginaDeNotas = PaginatedResult<Nota> & { resumo: { situacao: Contagem; grupo: { a: Record<string, number>; b: Record<string, number> } }; somas: { a: number; b: number; diferenca: number }; colunas: { a: Coluna[]; b: Coluna[] }; searchColumns: Array<{ id: string; label: string }>; sinalInvertido: boolean };
export type FiltroNotas = { page: number; situacao?: Situacao; grupo?: string; lado?: 'a' | 'b'; search?: string; searchColumn?: string; ordem?: 'arquivo' | 'diferenca'; colunasA?: string[]; colunasB?: string[] };
export function fetchNotas(id: number, f: FiltroNotas): Promise<PaginaDeNotas>;   // paramsSerializer { indexes: null }
export function fetchNota(id: number, notaId: string, c: { colunasA?: string[]; colunasB?: string[] }): Promise<NotaDetalhe>; // tipo = resposta da Task 6
// lib/colunasVisiveis.ts
export function colunasVisiveis(todas: Coluna[], escolhidas: string[] | null, cabem: number): Coluna[]; // escolhidas ganham; senão, as padrao; corta em cabem
export function lerEscolha(regraId: number | null): { a: string[]; b: string[] } | null;                 // localStorage "colunas:{regraId}"; dado corrompido → null
export function gravarEscolha(regraId: number | null, v: { a: string[]; b: string[] }): void;
```

`cabem`: 2 por lado abaixo de 1000px, 3 até 1400px, 5 acima. Filtro, busca, ordem e página ficam na URL (`?s=dif&q=…&o=diferenca&p=2`), para Voltar funcionar.

- [ ] **Step 1: Testes que falham** (`fetchNotas` simulado): abre no primeiro filtro com notas (resumo `{dif: 0, nao: 2, …}` → Não encontrado selecionado); a linha 1:N mostra a primeira coluna e "+1"; lado ausente diz "só existe na fiscal" quando `linhasA === 0` e, com `linhasA: 1, valorA: null`, mostra a linha normalmente; em Não encontrado a célula Diferença não tem número; o rodapé diz "soma das 143 notas" e só mostra a diferença em Com diferença; ↓ e ↑ mudam `aria-selected` e param nas pontas; `/` foca a busca, mas não dentro de um campo; clicar em Diferença pede `ordem: 'diferenca'`; 404 mostra "Esta conciliação não existe mais" e link para Conciliações; job só de estorno usa `TabelaSimples` com "Estornadas 2, Estorno sem par 1, Sem marca 1".
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar. A tabela é `role="grid"` com cabeçalho fixo, títulos com o lado para leitor de tela ("Valor, contábil"), texto cortado com `title`; busca espera 300 ms; `placeholderData: keepPreviousData` para a tabela não piscar. Com `sinalInvertido`, o cabeçalho fiscal é "Valor (sinal invertido)".
- [ ] **Step 4:** WEB, LINT, BUILD. Conferência visual: em 1024×768, 8 notas ou mais visíveis ao abrir "Fornecedores 10 e 11/2025"; a espinha não tem falhas; "Só estornos 11/2025" abre sem espinha.
- [ ] **Step 5:** Commit `feat(client): resultado em T, uma nota por linha`.

### Task 9: Painel da nota, Exportar e Detalhes da rodada

Spec 8.3, 9.

**Files:**
- Create em `pages/resultado/`: `PainelNota.tsx`, `PainelExportar.tsx`, `PainelRodada.tsx`; `components/ListaDeAvisos.tsx` (extraído de `AvisosCard.tsx`, sem cartão)
- Modify: `Resultado.tsx`; `backend/src/altool/services/conciliacoes.py` (`get_with_metrics`: `id` em cada base, `metrics.notas` = `contar(...)`)
- Delete: `pages/ConciliacaoDetails.tsx`
- Test: `pages/resultado/paineis.test.tsx`, `backend/tests/test_etapas_isoladas.py` (o `assert` de `bases` ganha `id`)

**Interfaces:**
- Consumes: `fetchNota`, `motivo`, `PainelLateral`, `DialogoConfirmar`, `exportConciliacao`, `downloadConciliacaoFile`, `downloadFromResponse`.
- Produces: `<PainelExportar jobId aberto aoFechar />` e `<PainelRodada jobId aberto aoFechar />`, usados também na lista (Task 12); `<ListaDeAvisos escopo id />`.

- [ ] **Step 1: Testes que falham:** o painel destaca só campos com `igual === false`; com `totalB: 5000` diz "50 de 5.000 linhas"; recolhido por padrão com janela de 768px de altura, Enter abre ou recolhe, e lembra a escolha (`localStorage "painelNota"`); Exportar vem só com Comparativo marcado e, em rodada sem conciliação, com as bases usadas; Gerar ZIP com nada marcado fica desabilitado; quando o status chega a `READY` o download acontece uma vez; com ZIP pronto aparece "Baixar o último"; falha mostra o erro no painel; excluir usa o título "Excluir Fornecedores 10/2025?" e volta para `/`.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar. Exportação consulta o status a cada 2 s enquanto ativa (`isExportStatusActive`). **Step 4:** WEB, LINT, BUILD, PY, RUFF. Conferência visual: nota 1:N lista as três linhas; Esc fecha diálogo, depois menu, depois painel.
- [ ] **Step 5:** Commit `feat(client): painel da nota, exportação e detalhes da rodada`.

---

# Parte 3: Conciliações

### Task 10: Contagens guardadas e etapa da rodada

Spec 10.4 e 10.5.

**Files:**
- Create: `backend/src/altool/services/retroativo.py`
- Modify: `metadata/store.py` (`_MIGRATIONS`), `engine/pipeline.py`, `services/{conciliacoes,bases,atribuicoes,avisos}.py`, `api/app.py`
- Test: `backend/tests/test_contagens.py`

**Interfaces (Produces):**
- Colunas: `jobs_conciliacao.resumo TEXT` (JSON de `notas.contar`), `bases.linhas INTEGER`, `atribuicao_runs.linhas INTEGER`, `atribuicao_runs.total_destino INTEGER`.
- `run_conciliacao(..., etapa: Callable[[str], None] = lambda _: None)`, chamado com `aplicando_estorno`, `aplicando_cancelamento`, `conciliando`, nesta ordem e só para o que roda.
- `GET /conciliacoes`: cada item ganha `bases: {a: [{id, nome, periodo}], b: [...]}` (também antes de rodar), `resumo` ou `null`, `avisos: int` (sem contar os `info`).
- `GET /bases`: `rowCount` e `aviso: {severidade, mensagem} | null` (o mais grave, sem `info`). `GET /atribuicoes/runs`: `linhas`, `total_destino`, `avisos`.
- `AvisosService.resumir(escopo: str, ids: Sequence[int]) -> dict[int, dict]` com `quantidade` e `pior`, em uma consulta.
- `retroativo.preencher(store, data) -> int`: completa o que falta; devolve quantos preencheu; o que não tem tabela recebe um resumo zerado, para não tentar de novo.

- [ ] **Step 1: Testes que falham:** depois de rodar, `list_jobs()` traz `resumo["situacao"]` igual ao de `notas` e `linhas` igual ao total das bases; `list_jobs`, `list_bases` e `list_runs` funcionam com `data.use` e `data.ler` trocados por função que levanta erro (não tocam no DuckDB); as etapas registradas numa rodada completa são `["aplicando_estorno", "aplicando_cancelamento", "conciliando"]` e o resultado é idêntico ao de antes; `preencher` completa um job com `resumo` nulo, não repete na segunda chamada e sobrevive a job sem tabela; job `PENDING` já traz `bases`.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar. `preencher` roda numa thread `daemon` iniciada no `lifespan`, com `ler()`. A etapa grava só `pipeline_stage`. **Step 4:** PY completo, RUFF.
- [ ] **Step 5:** Commit `feat(backend): contagens guardadas e etapa da rodada`.

### Task 11: Períodos e "o que falta fazer"

Spec 8.1 e 8.5.

**Files:**
- Create: `backend/src/altool/domain/periodo.py`, `backend/src/altool/services/pendencias.py`, `apps/client/src/lib/periodo.ts`
- Modify: `services/bases.py` (`_enrich` ganha `periodoChave`), `services/conciliacoes.py`, `api/routers/conciliacoes.py`
- Test: `backend/tests/test_periodo.py`, `backend/tests/test_pendencias.py`, `apps/client/src/lib/periodo.test.ts`

**Interfaces (Produces):**

```python
def normalizar_periodo(texto: str | None) -> str | None     # "2025-12"
def o_que_falta(bases: Sequence[dict], concluidas: Sequence[dict], limite: int = 3) -> list[dict]
# bases: id, tipo, nome, periodo, linhas; concluidas: {"a": [periodo...], "b": [periodo...]}, só DONE com a etapa conciliacao
# → [{"periodo": "2025-12", "a": [{"id", "nome", "linhas"}], "b": []}], do mais novo ao mais antigo
```

```ts
export function rotuloPeriodo(chave: string): string;              // "2025-12" → "12/2025"
export function rotuloPeriodos(chaves: string[]): string;          // "10 e 11/2025"; "12/2025 e 01/2026"; mais de 4: "01/2025 a 08/2025"
export function periodoDoNome(arquivo: string): string;            // sugestão, ou ""
export function nomeSugerido(bases: Array<{ nome: string; periodoChave: string | null }>): string; // "Razão 223 Fornecedores 10 e 11/2025", até 80 caracteres
```

`GET /conciliacoes/pendencias` devolve `{"data": [...]}`. Os períodos das concluídas saem da fotografia, para valer mesmo com a base excluída.

- [ ] **Step 1: Testes que falham**

```python
@pytest.mark.parametrize("texto,chave", [
    ("12/2025", "2025-12"), ("1/2025", "2025-01"), (" 12-2025 ", "2025-12"), ("2025-12", "2025-12"),
    ("13/2025", None), ("dez/25", None), ("1º tri 2025", None), ("", None), (None, None)])
def test_normalizar(texto, chave): assert normalizar_periodo(texto) == chave

# pendencias
def test_so_depois_do_ultimo_conciliado(): ...   # 09 sem par, 10 conciliado, 11 com os dois lados, 12 só contábil → ["2025-12", "2025-11"]
def test_sem_nenhuma_conciliacao_mostra_as_tres_mais_novas(): ...
def test_lados_em_rodadas_diferentes_nao_contam(): ...  # uma rodada a=[10], b=[11] não concilia nem 10 nem 11
def test_periodo_que_nao_e_mes_nao_gera_aviso(): ...
```

```ts
it.each([['razao_122025.xlsx', '12/2025'], ['livro 2025-12.csv', '12/2025'], ['razao 12-2025 final.xlsx', '12/2025'], ['razao_202512.txt', '12/2025'],
  ['razao_20122025.xlsx', ''], ['razao_132025.xlsx', ''], ['102025_112025.xlsx', ''], ['razao.xlsx', '']])('período de %s', (nome, p) => expect(periodoDoNome(nome)).toBe(p));
```

e um caso por comentário de `rotuloPeriodos` e `nomeSugerido`.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar. Em `periodoDoNome`, número colado a outro dígito não conta, e dois períodos diferentes no nome dão `""`. **Step 4:** PY, RUFF, WEB.
- [ ] **Step 5:** Commit `feat: períodos comparáveis e o que falta conciliar`.

### Task 12: Lista de conciliações e primeiro uso

Spec 8.1 e 8.2.

**Files:**
- Create: `pages/conciliacoes/{Conciliacoes,LinhaConciliacao,LinhaPendencia,PrimeiroUso}.tsx`, `lib/arquivosPendentes.ts`
- Modify: `App.tsx`, `services/conciliacaoService.ts` (`fetchConciliacoes({ page, pageSize })`, `fetchPendencias()`), `hooks/useBases.ts` (`pageSize: 1000`), `types/global.d.ts`
- Delete: `pages/Conciliacoes.tsx`
- Test: `pages/conciliacoes/Conciliacoes.test.tsx`

**Interfaces:**
- Consumes: `resumo`, `bases`, `avisos` (Task 10), pendências (Task 11), `PainelExportar`, `PainelRodada` (Task 9).
- Produces: `guardarArquivos(lado: BaseType, arquivos: File[]): void` e `pegarArquivos(): { lado: BaseType; arquivos: File[] } | null` (entrega uma vez), para a Task 16.
- Endereços: Importar → `/bases/new?lado=FISCAL&periodo=12/2025`; Conciliar → `/conciliacoes/new?a=1&b=4`; Rodar de novo → `/conciliacoes/new?de=3`.

- [ ] **Step 1: Testes que falham:** "215 pendentes de 1.116 notas"; pendência de um lado só mostra "Falta a base fiscal de 12/2025" e leva ao endereço acima; com dois lados, "Ainda não conciliado", e lado com duas bases vai sem `a=` na URL; `RUNNING` com `pipeline_stage: 'conciliando'` mostra "Comparando as duas bases" e nenhum "%"; `PENDING` mostra "Na fila, começa quando a anterior terminar"; `FAILED` mostra "Não rodou", o erro e "Corrigir as regras" só com `config_conciliacao_id`; só estorno mostra "Não usada nesta rodada" e "32 linhas estornadas de 1.034"; duas bases do mesmo lado mostram "2 bases juntas" e os períodos; `resumo: null` não mostra zero nem quebra; "Mostrar mais antigas" traz a página 2; sem base nenhuma, o T vazio com as duas áreas de soltar.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar com `useInfiniteQuery` (20 por página); consulta a cada 2 s só com rodada ativa. Os textos de etapa ficam em `lib/conciliacaoStatus.ts`: "Preparando as bases", "Marcando estornos", "Separando notas canceladas", "Comparando as duas bases". "Corrigir as regras" aponta para `/configs/conciliacao/{id}` até a Task 19. **Step 4:** WEB, LINT, BUILD. Conferência visual com DEMO e com `DEMO_DIR` vazio (primeiro uso).
- [ ] **Step 5:** Commit `feat(client): conciliações em T e o que falta fazer`.

### Task 13: Nova conciliação

Spec 8.4 e 10.7.

**Files:**
- Create: `pages/conciliacoes/NovaConciliacao.tsx`, `pages/conciliacoes/escolhaInicial.ts`
- Modify: `App.tsx`; `backend/src/altool/services/{verificacao,conciliacoes}.py`
- Delete: `pages/NewConciliacao.tsx`, `components/SeletorDeBases.tsx`, `lib/etapas.ts` (se ficar sem uso)
- Test: `pages/conciliacoes/NovaConciliacao.test.tsx`, `backend/tests/test_verificacao.py`

**Interfaces (Produces):**
- `faltas: list[{"lado": "a" | "b", "coluna": str, "base": str, "mensagem": str}]`; `coluna` é o título da planilha (`base_columns.excel_name`, da base da regra primeiro), ou o nome interno se não houver. `str(ColunasAusentes)` continua uma frase por linha.
- `escolhaInicial(p: { url: URLSearchParams; bases: Base[]; regras: Regras; ultima?: JobConciliacao; de?: JobConciliacao }): Escolha`, com `Escolha = { nome: string; etapas: EtapaConciliacao[]; a: number[]; b: number[]; conciliacao?: number; estorno?: number; cancelamento?: number; mapeamento?: number }` e `Regras` = as quatro listas de configuração.

- [ ] **Step 1: Testes que falham.** `escolhaInicial`: `?a=1&b=4` marca as bases; uma regra só de um tipo já vem escolhida; com várias, a da última conciliação; regra inativa não entra; `?de=3` repete bases, regras, etapas e nome; base ou regra excluída desde então fica de fora. Tela: rodapé "Vai cruzar 1.899 linhas contábeis com 1.864 fiscais."; sem Conciliar nem Separar canceladas, o lado fiscal apaga e diz por quê; `faltas` aparece no lado certo; clique duplo em Conciliar envia um pedido; nome editado à mão não é sobrescrito ao marcar base. Backend: o `assert` da linha 61 de `test_verificacao.py` passa a esperar `[{"lado": "b", "coluna": "Nota", "base": "FISCAL 3", "mensagem": 'A coluna "Nota" (Chave_01) não existe na base "FISCAL 3".'}]`.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar. Corpo do pedido igual ao de `createConciliacao` hoje. Depois de enviar, volta para `/`. **Step 4:** WEB, LINT, BUILD, PY, RUFF. Conferência visual: a partir da `/`, conciliar o mês pendente em até 3 cliques.
- [ ] **Step 5:** Commit `feat: nova conciliação em T, com o erro no lado certo`.

---

# Parte 4: Bases

### Task 14: Lista de bases e leitura automática no app inteiro

Spec 8.5 (Lista).

**Files:**
- Create: `pages/bases/{Bases,CelulaBase}.tsx`, `pages/bases/agrupar.ts`, `components/LeitorAutomatico.tsx`
- Modify: `App.tsx`, `components/Layout.tsx`
- Delete: `pages/Bases.tsx`
- Test: `pages/bases/Bases.test.tsx`, `components/LeitorAutomatico.test.tsx`

**Interfaces (Produces):** `agruparPorPeriodo(bases: Base[], filtro: string): Array<{ chave: string; rotulo: string; mes: boolean; a: Base[]; b: Base[] }>`: meses do mais novo ao mais antigo, depois os textos livres, por fim "Sem período".

- [ ] **Step 1: Testes que falham:** `12/2025`, `12-2025` e `2025-12` caem no mesmo grupo; "1º tri 2025" vira linha própria, sem área de importar; filtro por nome ignora acento e maiúscula; base com aviso mostra a mensagem do mais grave; lendo mostra "Lendo o arquivo"; leitura com falha mostra o erro e "Ler o arquivo de novo"; com a preferência desligada mostra "Ler arquivo". `LeitorAutomatico`: chama `ingestBase` uma vez por base pronta; não repete depois de `FAILED`; não chama com a preferência desligada; funciona fora de `/bases`.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar. A condição de base pronta é a de hoje em `pages/Bases.tsx:269` (`readyForIngest`). Menu da base: Abrir, Ler o arquivo de novo, Excluir base (texto da tabela de confirmações). **Step 4:** WEB, LINT, BUILD, conferência visual.
- [ ] **Step 5:** Commit `feat(client): bases por período, nos dois lados`.

### Task 15: Uma base

Spec 8.5 (Uma base) e 9 (Avisos, Detalhes do arquivo).

**Files:**
- Create: `pages/bases/{UmaBase,MenuColuna,PlanilhaBase,DialogoRenomear,PainelArquivo}.tsx`
- Modify: `App.tsx`, `services/baseService.ts` (`patchBase(id, corpo)`)
- Delete: `pages/BaseDetails.tsx`, `components/ColunaValorCard.tsx` (`AvisosCard` fica: `AtribuicaoDetails` ainda usa)
- Test: `pages/bases/UmaBase.test.tsx`

**Interfaces:** Consumes `setColunaValor`, `setBaseColumnMonetary`, `createDerivedColumn` (`ABS`, `INVERTER`), `getDerivedColumnJobs`, `reuseMonetaryFlags`, `ListaDeAvisos`.

- [ ] **Step 1: Testes que falham:** o menu da coluna marca a coluna de valor atual e chama `setColunaValor` ao trocar; "Mostrar como dinheiro" chama `setBaseColumnMonetary` e desfaz na tela se falhar; "Criar cópia sem sinal" mostra o andamento na própria coluna e a coluna nova aparece ao terminar; a busca de coluna rola até ela; Renomear envia `{nome, periodo}` por PATCH e não aceita período vazio; base ainda não lida mostra "Ler arquivo" no lugar da planilha; valores monetários aparecem como `1.234,50`.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar. "Usar formato de outra base" lista bases do mesmo tipo e subtipo, como hoje. **Step 4:** WEB, LINT, BUILD. Conferência visual: planilha larga rola dentro do quadro, cabeçalho fixo.
- [ ] **Step 5:** Commit `feat(client): a planilha da base com as ações em cada coluna`.

### Task 16: Importar bases

Spec 8.6.

**Files:**
- Create: `pages/bases/{ImportarBases,ArquivoParaImportar}.tsx`
- Modify: `App.tsx`; Delete: `pages/NewBase.tsx`
- Test: `pages/bases/ImportarBases.test.tsx`

**Interfaces:** Consumes `periodoDoNome` (Task 11), `pegarArquivos` (Task 12), `createBases(FormData)` com os mesmos campos repetidos de `NewBase.tsx:199-206`.

- [ ] **Step 1: Testes que falham:** soltar à direita envia `tipo=FISCAL`; `razao_122025.xlsx` sugere `12/2025` e o nome sem extensão; `?lado=FISCAL&periodo=12/2025` preenche o período do próximo arquivo; PDF é recusado com motivo e os outros arquivos ficam; período vazio impede o envio, com o erro no campo e o foco nele; a base de referência não vem escolhida; coluna inicial "C" envia 3; clique duplo em "Importar 2 bases" envia uma vez; falha no envio mantém os arquivos na tela.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar; ao terminar, vai para `/bases`. **Step 4:** WEB, LINT, BUILD, conferência visual (soltar arquivos de `/tmp/altool-demo/planilhas`).
- [ ] **Step 5:** Commit `feat(client): importar soltando o arquivo no lado certo`.

---

# Parte 5: Regras

### Task 17: Onde cada regra é usada

Spec 8.7 (Excluir) e 10.7.

**Files:** Modify `backend/src/altool/services/{keys,configs}.py`, `api/routers/keys.py`; Test `backend/tests/test_configs_keys.py`.

**Interfaces (Produces):**
- `GET /keys-pairs`: cada par ganha `usos: [{"tipo": "conciliacao" | "atribuicao", "id": int, "nome": str}]` (regras de conciliação e atribuições não concluídas).
- Listas de `/configs/*`: cada item ganha `usos: int`, o número de conciliações feitas com ela.
- `DELETE /keys-pairs/{id}`: 409 com `{"error", "usos"}` se em uso; senão apaga o par e as chaves de lado sem outro par nem regra.

- [ ] **Step 1: Testes que falham:** par usado por atribuição `CREATED` dá 409 e o nome dela; por atribuição `DONE`, 204; excluir um par que divide a chave contábil com outro mantém a contábil e apaga a fiscal; chave de lado citada direto por uma regra antiga fica; `usos` da regra conta jobs.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar. **Step 4:** PY, RUFF. **Step 5:** Commit `feat(backend): usos de regras e chaves`.

### Task 18: Área Regras, com estorno, cancelamento e subtipos

Spec 8.7.

**Files:**
- Create em `pages/regras/`: `Regras.tsx` (lista e casca), `useRegras.ts`, `CamposDaRegra.tsx` (`SeletorBase`, `SeletorColuna`, `LinhaCampo`), `Estorno.tsx`, `Cancelamento.tsx`, `Subtipo.tsx`
- Modify: `App.tsx`
- Delete: `pages/{ConfigEstorno,NewConfigEstorno,EditConfigEstorno,ConfigCancelamento,NewConfigCancelamento,EditConfigCancelamento,ConfigSubtypes}.tsx`, `components/configs/{EstornoForm,CancelamentoForm}.tsx`
- Test: `pages/regras/Regras.test.tsx`

**Interfaces (Produces):**
- Rotas `/regras/:tipo/:id` e `/regras/:tipo/nova`, `tipo` ∈ `conciliacao | estorno | cancelamento | mapeamento | chaves | subtipos`. Cada endereço antigo só redireciona na tarefa que cria a tela nova. Até lá, o grupo aparece na lista e abre a tela antiga, e `/regras` continua na página provisória.
- `type FormularioRegra = FC<{ id: number | null; aoSalvar: (id: number) => void; aoExcluir: () => void }>`, implementado por cada tipo.
- `useSairSemSalvar(mudou: boolean): JSX.Element` (diálogo "Sair sem salvar?", com Continuar editando e Descartar).

- [ ] **Step 1: Testes que falham:** a lista mostra os seis grupos na ordem da spec; `/configs/estorno/3` redireciona para `/regras/estorno/3`, `/configs/estorno/new` para `/regras/estorno/nova`, e o mesmo em cancelamento e subtipos; Conciliação, Mapeamento e Chaves ainda abrem as telas antigas; estorno edita só o lado contábil e diz "O estorno só olha a base contábil"; salvar envia os mesmos campos de `ConfigEstorno` e `ConfigCancelamento` (`limite_zero` existente é preservado); trocar de regra com mudança pendente pede confirmação; "Usada em 3 conciliações. Mudanças valem a partir da próxima."; excluir subtipo em uso avisa quantas bases o usam.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar. Como `BrowserRouter` não tem bloqueio de navegação, a confirmação cobre os cliques da lista, da barra superior e `beforeunload`. **Step 4:** WEB, LINT, BUILD, conferência visual.
- [ ] **Step 5:** Commit `feat(client): área Regras com estorno, cancelamento e subtipos`.

### Task 19: Regras de conciliação e mapeamento

**Files:**
- Create: `pages/regras/{Conciliacao,Mapeamento}.tsx`, `pages/regras/chavesDaRegra.ts`
- Modify: `App.tsx`, `pages/conciliacoes/LinhaConciliacao.tsx` ("Corrigir as regras" → `/regras/conciliacao/{id}`)
- Delete: `pages/{ConfigConciliacao,NewConfigConciliacao,EditConfigConciliacao,ConfigMapeamento,NewConfigMapeamento,EditConfigMapeamento}.tsx`, `components/configs/{ConciliacaoConfigForm,MapeamentoForm}.tsx`
- Test: `pages/regras/Conciliacao.test.tsx`

**Interfaces (Produces):** `/configs/conciliacao*` e `/configs/mapeamento*` redirecionam. `paraEnvio(linhas: KeyRow[]): Array<{ key_identifier: string; keys_pair_id?: number; contabil_key_id?: number; fiscal_key_id?: number; ordem: number }>`: identificadores refeitos na ordem da tela (`CHAVE_1`, `CHAVE_2`…); linha `separate` não tocada sai com as duas chaves avulsas, como entrou.

- [ ] **Step 1: Testes que falham:** `paraEnvio` nos casos acima e depois de reordenar; regra nova começa com diferença aceita `1,00` e envia `1`; `2,50` envia `2.5`; as fichas mostram os títulos das colunas do par; subir a 2ª chave troca a ordem no envio; coluna da regra que não existe na base escolhida aparece como erro no campo, sem apagar a escolha; mapeamento usa `buildMappingState` e `serializeMappingState` e envia os mesmos pares que hoje.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar. **Step 4:** WEB, LINT, BUILD, conferência visual. **Step 5:** Commit `feat(client): regras de conciliação e mapeamento em T`.

### Task 20: Chaves numa tela só

**Files:**
- Create: `pages/regras/Chave.tsx`, `pages/regras/salvarChave.ts`
- Modify: `App.tsx`
- Delete: `pages/{ConfigKeys,KeysPairs}.tsx`, `pages/regras/IndiceProvisorio.tsx` (`ConfirmDeleteDialog` fica: a lista de atribuições ainda usa)
- Test: `pages/regras/Chave.test.tsx`

**Interfaces (Produces):**

```ts
export type RascunhoChave = { nome: string; descricao: string | null; a: LadoChave; b: LadoChave };
export type LadoChave = { chaveId: number | null; subtipo: string | null; colunas: string[] };
export async function salvarChave(parId: number | null, r: RascunhoChave, api: ApiChaves): Promise<number>; // id do par
export function outrosPares(par: KeysPair, pares: KeysPair[]): string[]; // nomes dos pares que dividem uma chave de lado
```

- [ ] **Step 1: Testes que falham:** `/configs/keys` e `/configs/key-pairs` levam a `/regras/chaves`; `/regras` abre a primeira regra existente, ou o convite para criar a primeira; nova chave cria a contábil, a fiscal e o par, nesta ordem; se a criação do par falha, as duas chaves criadas são apagadas; editar só as colunas fiscais não envia PUT da contábil; chave dividida com "Nota" pede confirmação citando "Nota"; lados com quantidades diferentes de colunas não salvam ("Os dois lados precisam do mesmo número de colunas"); chave avulsa aparece na lista com "falta o lado fiscal" e Completar cria o outro lado e o par; chave em uso mostra onde e não oferece excluir.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar. "Todos os subtipos" grava `base_subtipo: null`. A escolha de colunas é uma lista com caixas e ordem visível, não o select antigo. **Step 4:** WEB, LINT, BUILD, conferência visual: os seis grupos completos, nenhum link para `/configs`. **Step 5:** Commit `feat(client): chave dos dois lados numa tela só`.

---

# Parte 6: Atribuições, licença e fecho

### Task 21: Lista de atribuições e títulos no resultado

Spec 8.8 e 10.4.

**Files:**
- Create: `pages/atribuicoes/Atribuicoes.tsx`
- Modify: `App.tsx`, `services/atribuicaoService.ts`, `backend/src/altool/services/atribuicoes.py` (`results`)
- Delete: `pages/Atribuicoes.tsx`, `components/ConfirmDeleteDialog.tsx`
- Test: `pages/atribuicoes/Atribuicoes.test.tsx`, `backend/tests/test_atribuicoes.py`

**Interfaces (Produces):** `results` ganha `colunas: [{"nome", "titulo", "tipo": "copiada" | "chave" | "linha"}]`, copiadas primeiro, depois chaves (`rotulo_chave`), por fim "Linha na base" (`dest_row_id`), "Linha na origem" (`orig_row_id`) e "Casou por" (`matched_key`). `columns` continua igual.

- [ ] **Step 1: Testes que falham:** backend: ordem e títulos de `colunas`, com o título da planilha de origem; tela: "Achou par para 901 de 1.034 linhas"; a seta aponta para o destino, nos dois sentidos, com texto para leitor de tela ("da fiscal para a contábil"); `CREATED` mostra "Ainda não rodou" e Iniciar; filtro por situação; contagem nula não vira zero; lado contábil sempre à esquerda.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar. **Step 4:** PY, RUFF, WEB, LINT, BUILD, conferência visual. **Step 5:** Commit `feat: atribuições em T`.

### Task 22: Nova atribuição e resultado

**Files:**
- Create: `pages/atribuicoes/{NovaAtribuicao,ResultadoAtribuicao}.tsx`
- Delete: `pages/{NewAtribuicao,AtribuicaoDetails}.tsx`, `components/AvisosCard.tsx`
- Test: `pages/atribuicoes/NovaAtribuicao.test.tsx`, `pages/atribuicoes/ResultadoAtribuicao.test.tsx`

**Interfaces:** Consumes `createRun`, `startRun`, `getResults` (com `colunas`), `getExportStatus`, `downloadExportFile`, `ListaDeAvisos`.

- [ ] **Step 1: Testes que falham:** padrões `OVERWRITE` e gravar na base; rodapé "Vai copiar CFOP e Situação, trocar o que já existe e gravar na base contábil." e a versão sem gravar; inverter o sentido troca as bases e limpa as colunas escolhidas; clique duplo cria e inicia uma vez; se `startRun` falha, vai para o resultado, que oferece Iniciar; resultado mostra títulos, não `dest_row_id`; busca e página; Baixar XLSX gera quando não existe e baixa uma vez.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar. **Step 4:** WEB, LINT, BUILD, conferência visual. **Step 5:** Commit `feat(client): copiar colunas em um passo`.

### Task 23: Licença, 404 e limpeza do código

Spec 8.9 e 12.

**Files:**
- Create: `pages/licenca/{Ativar,Bloqueada}.tsx`
- Modify: `App.tsx`, `pages/NotFound.tsx` (dentro do `Layout`), `apps/client/package.json`, `README.md`, `docs/regras-de-negocio.md` (seção 8: regra inativa)
- Delete: `pages/License*.tsx`, `components/{StatusChip,PageSkeletonWrapper}.tsx`, `lib/baseStatus.ts` se sem uso, todo `components/ui/*` sem importação, `hooks/use-toast.ts` e `ui/toaster` se só o sonner restar
- Test: `pages/licenca/Licenca.test.tsx`

- [ ] **Step 1: Testes que falham:** chave vazia não envia; erro da API aparece sob o campo e o foco volta a ele; sucesso leva para `/`; bloqueada mostra "Sua licença expirou ou foi revogada" e "Verificar de novo"; endereço desconhecido mostra a barra superior, "Esta página não existe" e o link para Conciliações.
- [ ] **Step 2:** Ver falhar. **Step 3:** implementar.
- [ ] **Step 4:** Remover do `package.json` as dependências que ficaram sem importação: conferir cada uma com `grep -rn "<pacote>" apps/client/src apps/client/*.ts` antes. Esperadas: `recharts`, `embla-carousel-react`, `input-otp`, `vaul`, `react-day-picker`, `cmdk`, `date-fns`, `react-resizable-panels` e os `@radix-ui/*` sem uso.
- [ ] **Step 5:** `grep -rniE "lovable|sidebar|/configs/" apps/client/src apps/client/*.ts` só devolve os redirecionamentos, as variáveis `--sidebar-*` e chamadas à API. WEB, LINT, BUILD, conferência visual.
- [ ] **Step 6:** Commit `feat(client): licença e 404 no desenho novo, sem o que sobrou do Lovable`.

### Task 24: Verificação final

Spec 14.

- [ ] **Step 1:** PY, RUFF, WEB, LINT e BUILD, todos limpos.
- [ ] **Step 2:** Cada linha da tabela da spec 6: abrir o endereço antigo e o novo em DEMO.
- [ ] **Step 3:** As 12 telas do mockup em 900, 1024, 1366 e 1920px, claro e escuro, comparadas com o mockup. Só com o teclado: conciliar, abrir uma nota, exportar, excluir.
- [ ] **Step 4:** Uma base gerada com 200 mil linhas de cada lado: resultado aberto em até 1 s; lista e resultado respondendo durante uma rodada e durante uma exportação. Anotar os números.
- [ ] **Step 5:** `~/.claude/skills/impeccable/scripts/impeccable detect --json apps/client/src` uma vez; corrigir o que for real.
- [ ] **Step 6:** Rodar o app de mesa (`npm run desktop:dev`): janela 1024×768, sem internet, fonte Archivo carregada.
- [ ] **Step 7:** Commit do que a verificação corrigiu. Relatório ao usuário com o que não pôde ser conferido (Windows, licença real).
