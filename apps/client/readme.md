# AL-Tool, a tela

O frontend do AL-Tool: uma aplicação React de uma página só, servida pelo backend em Python e aberta dentro do Electron.
Nada vem da internet em produção: a fonte (Archivo) e os ícones vão no pacote.

## Tecnologias

| O quê | Para quê |
|-------|----------|
| React 18, TypeScript, Vite | A aplicação, os tipos, o build e o servidor de desenvolvimento |
| React Router | Endereços |
| TanStack Query, Axios | Pedidos à API, cache e consulta repetida do que está rodando |
| Tailwind CSS, shadcn/ui (Radix) | Estilo, e a base dos diálogos, menus e campos |
| Sonner, Lucide | Avisos rápidos e ícones |
| Vitest, Testing Library | Testes |

## Pastas

```
apps/client/
├── public/                 # Ícone do app
├── src/
│   ├── App.tsx             # Rotas e a conferência da licença
│   ├── index.css           # As cores dos dois temas e os estilos gerais
│   ├── components/         # Barra superior, Layout, Preferências
│   │   ├── razonete/       # As peças do desenho: o T, campos, painel, situação
│   │   └── ui/             # A base do shadcn/ui, só com o que se usa
│   ├── hooks/              # O que mais de uma tela usa
│   ├── lib/                # Funções sem tela: formato, período, situação
│   ├── pages/              # Uma pasta por área
│   │   ├── atribuicoes/
│   │   ├── bases/
│   │   ├── conciliacoes/
│   │   ├── licenca/
│   │   ├── regras/
│   │   └── resultado/
│   ├── services/           # Um arquivo por parte da API
│   ├── test/               # Preparo dos testes, e os que valem para o app todo
│   └── types/
├── tailwind.config.ts
└── vite.config.ts
```

O teste de uma tela fica ao lado dela.

## Páginas

| Página | Endereço | O que tem |
|--------|----------|-----------|
| Conciliações | `/` | As contas em T, o que falta conciliar e, sem nada cadastrado, o primeiro uso |
| Nova conciliação | `/conciliacoes/new` | Bases dos dois lados e as regras |
| Resultado | `/conciliacoes/:id` | As notas por situação, os detalhes da rodada e a exportação |
| Bases | `/bases` | Por período, contábil e fiscal |
| Importar bases | `/bases/new` | Arquivos dos dois lados, com período e subtipo |
| Uma base | `/bases/:id` | A planilha importada e a coluna de valor |
| Atribuições | `/atribuicoes` | As cópias de colunas de uma base para outra |
| Nova atribuição | `/atribuicoes/new` | Bases, chaves e colunas a copiar |
| Resultado da atribuição | `/atribuicoes/:id` | As linhas que receberam as colunas |
| Regras | `/regras/:tipo/:id` | Conciliação, estorno, cancelamento, mapeamento, chaves e subtipos |
| Ativar licença | `/license/activate` | Só quando o licenciamento está ligado e falta ativar |
| Licença bloqueada | `/license/blocked` | Licença vencida, revogada ou há tempo demais sem confirmar |

Os endereços antigos (`/conciliacoes` e `/configs/*`) levam aos novos. O que não existe mostra "Esta página não existe",
com a barra do app.

## Desenvolvimento

Precisa de Node 20 e do backend rodando (`npm run backend:dev`, na raiz; ver o [README do backend](../../backend/README.md)).

```bash
npm install                             # na raiz do repositório
npm run client:dev                      # http://localhost:8080
npm --workspace=apps/client test
npm --workspace=apps/client run lint
npm run client:build                    # gera apps/client/dist
```

| Variável | O que é |
|----------|---------|
| `VITE_API_BASE_URL` | Onde está a API. Sem ela, `/api`, no mesmo endereço da tela, que é como o app instalado funciona |

Em desenvolvimento também vale `/api`: o Vite repassa esses pedidos a `http://127.0.0.1:3000`, a porta do backend, que não
aceita pedido de outra origem. Para outra porta, mude `server.proxy` em `vite.config.ts`.

## Convenções

- **Cores:** só pelas variáveis de `src/index.css`, com as classes do Tailwind (`bg-card`, `text-muted-foreground`). Um
  teste confere os valores.
- **Pedidos à API:** sempre por uma função de `src/services`, dentro de uma consulta do TanStack Query. O que está rodando é
  consultado de novo até terminar.
- **Erros:** a API responde `{ "error": "..." }`. A frase aparece onde a ação foi feita, e diz o que fazer.
- **Textos:** em português, em frase normal, com o mesmo verbo do botão à confirmação.

## Outros documentos

- [README principal](../../README.md)
- [Regras de negócio](../../docs/regras-de-negocio.md)
- [Desenho da interface](../../docs/superpowers/specs/2026-12-23-redesign-razonete-design.md)
- [App de mesa](../desktop/readme.md)
