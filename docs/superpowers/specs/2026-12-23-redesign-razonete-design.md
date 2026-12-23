# Redesign do AL-Tool: direção Razonete

Data: 23/12/2026. Situação: aprovado pelo usuário em 23/12/2026.

Mockup navegável, com dados fictícios: `.superpowers/redesign/razonete.html` (fora do Git). A barra escura
no topo troca de tela e de tema e não faz parte do app. Onde o mockup e este documento divergirem, vale
este documento.

## 1. Intenção

O app foi montado no Lovable e parece genérico: barra lateral com 11 itens (7 são configuração), cartões
iguais em toda tela, números soltos em destaque. O pedido é mudar layout, usabilidade, estrutura das
páginas, diálogos e menus, mantendo as cores.

A aparência genérica também esconde o trabalho. Quem usa o app quer saber **quais notas não batem e por
quê**, e hoje, numa janela de 1366×820:

- a tabela de resultados começa a 963px do topo, fora da primeira tela;
- a tabela mede 1343px em 995px visíveis, e a coluna Status fica escondida à direita;
- cada nota aparece em duas linhas separadas, uma contábil e uma fiscal, e a pessoa compara de cabeça;
- "Conciliado" e "Não Encontrado" saem com o mesmo cinza.

A ideia central é o **razonete**, a conta em T que todo contador desenha: contábil à esquerda, fiscal à
direita e, na espinha, a relação entre os dois. O T é a estrutura de todas as telas em que os dois lados
aparecem. É o elemento marcante; o resto fica quieto.

## 2. Metas, não-metas e anti-metas

**Metas**

1. Abrir uma conciliação e ver as notas com diferença sem rolar, inclusive na janela padrão de 1024×768.
2. Uma nota por linha, com os dois lados e a diferença juntos.
3. Quatro itens no menu, em vez de onze.
4. Tudo o que o app faz hoje continua possível. A tabela da seção 6 diz para onde foi cada tela.
5. Ninguém deve olhar o app e reconhecer um modelo pronto.

**Não-metas**

- Mudar o motor: regras de conciliação, estorno, cancelamento, atribuição, leitura de arquivos e o conteúdo
  do ZIP continuam iguais. O motor só passa a avisar em que etapa está.
- Versão para celular. O app é de mesa. Largura mínima suportada: 900px.
- Trocar as cores, criar logotipo ou traduzir o app.
- Tratar pendências no app (marcar como resolvida, comentar). É ideia para depois.

**Anti-metas: seria um fracasso mesmo funcionando se**

- um número da tela divergisse do ZIP exportado, fora o sinal do valor fiscal, que já hoje é oposto de
  propósito (seção 9, Exportar);
- a pessoa precisasse de mais cliques que hoje para conciliar um mês com regras já prontas;
- as telas voltassem a ser grades de cartões iguais com ícone em bolinha;
- uma conciliação antiga deixasse de abrir.

## 3. Restrições

- Base atual: React 18, Vite, Tailwind 3, Radix/shadcn, TanStack Query, react-hook-form com zod. Fica tudo.
- O app roda sem internet: fontes e imagens vão no pacote.
- O repositório é público: nenhum dado de cliente em teste, captura, issue ou commit.
- Conciliações feitas em versões anteriores, inclusive as que não têm fotografia, continuam abrindo.
- A CI roda `ruff`, `pytest`, `eslint` e o build do front.

## 4. Caminhos considerados

| Direção | Ideia | Ganha | Perde |
|---|---|---|---|
| **A. Razonete** (escolhida) | Conta em T em todas as telas | Identidade própria do assunto; compara os dois lados na mesma linha | Mostra menos colunas por lado; pede ajuste na API para juntar as linhas por nota |
| B. Mesa de conferência | Lista de pendências à esquerda, nota aberta à direita | Boa para tratar uma por uma | Parece cliente de e-mail; ruim para ver o conjunto |
| C. Fechamento do mês | O mês como centro, com etapas | Boa para quem fecha todo mês | Força um fluxo; atrapalha rodadas avulsas ou com vários períodos |

O usuário viu as três em mockup navegável e escolheu a A.

## 5. Decisões do usuário

- Manter as cores.
- Mudar layout, usabilidade, estética, estrutura das páginas, diálogos e menus.
- Direção A, Razonete.
- Aprovar este documento antes de qualquer código.

## 6. Estrutura e navegação

Sai a barra lateral. Entra uma barra superior de 50px: marca do leão, **Conciliações, Bases, Atribuições,
Regras**, busca (só no resultado) e Preferências (engrenagem). O item atual tem sublinhado verde de 3px.

| Hoje | Passa a ser |
|---|---|
| `/` (Dashboard) e `/conciliacoes` | `/` **Conciliações**. `/conciliacoes` redireciona |
| `/conciliacoes/new` | igual. Aceita bases e regras já marcadas pela URL |
| `/conciliacoes/:id` | igual: **Resultado** |
| `/bases`, `/bases/new`, `/bases/:id` | iguais |
| `/atribuicoes`, `/new`, `/:id` | iguais |
| `/configs/conciliacao`, `/estorno`, `/cancelamento`, `/mapeamento` | `/regras/:tipo/:id` e `/regras/:tipo/nova` |
| `/configs/keys` e `/configs/key-pairs` | `/regras/chaves/:id`, uma tela só (seção 8.7) |
| `/configs/subtypes` | `/regras/subtipos/:id` |
| `/license/activate`, `/license/blocked` | iguais, sem barra superior |
| Limpezas no Dashboard e "Ingestão automática" em Bases | **Preferências** |

Os endereços antigos de `/configs` redirecionam para o equivalente em `/regras`.

**Preferências** é um menu: tema (Claro, Escuro, Do sistema), "Ler arquivos assim que chegam" (a chave
`autoIngestEnabled` de hoje), as duas limpezas e a validade da licença, só quando `expiresAt` vier
preenchido.

## 7. Linguagem visual

**Cores.** As variáveis de `src/index.css` não mudam de valor. Entram três, derivadas das que existem, só
para traços finos, onde a cor original some no fundo:

| Variável | Claro | Escuro | Uso | Contraste |
|---|---|---|---|---|
| `--linha` | cor do texto a 48% | cor do texto a 38% | contorno de campos | 3,2 e 3,3 |
| `--marca-aviso` | `38 92% 38%` | `--warning` | marca de Com diferença | 3,5 e 8,3 |
| `--marca-erro` | `--destructive` | `0 84% 60%`, o vermelho do claro | marca de Não encontrado, ícone de excluir | 3,6 e 4,7 |

Áreas grandes (barra proporcional, fundo da coluna Diferença) usam `--warning`, `--success` e o vermelho
como estão, porque o texto ao lado já diz o mesmo. O verde primário aparece na ação principal, no item atual
e na seleção; não vira cor de texto no tema claro. O contorno de foco usa a cor do texto. Ação que apaga tem
texto normal e ícone vermelho.

**Tipo.** Archivo, uma família só, no lugar da Inter: `@fontsource-variable/archivo/wdth.css` (licença
OFL, arquivo latino de 90 KB). Títulos com largura 88% e peso 650 a 700. Números sempre tabulares. Corpo
em 14px, apoio em 13px, título da página em 22px.

**A espinha.** Linha horizontal de 3px sob os cabeçalhos Contábil e Fiscal e duas verticais de 2px em
volta da coluna central, na cor do texto. Linhas de dados têm 32px de altura e um fio de 1px.

**Situação** sempre com forma, cor e texto:

| Situação | Marca | Cor |
|---|---|---|
| Com diferença | meio círculo | `--marca-aviso` |
| Não encontrado | anel | `--marca-erro` |
| Não avaliado | traço | `--muted-foreground` |
| Conciliado | círculo cheio | `--success` |

A ordem é sempre essa, da que pede ação à resolvida. O prefixo `01_`, `02_` não aparece na tela; no ZIP
nada muda.

**Botões.** Uma ação principal por tela, em verde. As outras têm contorno ou só texto. O verbo é o mesmo
do começo ao fim: "Excluir conciliação" termina em "Conciliação excluída".

**Fora:** cartão como estrutura de página, número gigante com rótulo, rótulo em caixa-alta, ponto médio
como separador, seta em botão, fonte monoespaçada em dados, faixa colorida na lateral, animação de
entrada.

**Movimento.** Só em resposta a uma ação: painel lateral (180ms), menu e recolher (120ms). Com
`prefers-reduced-motion`, nenhum.

## 8. Telas

### 8.1 Conciliações (`/`)

Uma linha por conciliação, da mais nova para a mais antiga: base contábil à esquerda, a conciliação na
espinha (nome, barra proporcional, "215 pendentes de 1.116 notas"), base fiscal à direita. Pendente é
tudo o que não é Conciliado. Ações: **Nova conciliação** (principal) e **Importar base**.

- **O que falta fazer** vem antes, em até 3 linhas, só para períodos **mais novos que o último conciliado**,
  para o aviso não ficar para sempre. Um período está conciliado quando alguma base contábil e alguma fiscal
  dele entraram numa conciliação concluída que comparou as duas bases. Rodada só de estorno, só de
  cancelamento ou que falhou não conta.
  Com base de um lado só: "Falta a base fiscal de 12/2025" e **Importar 12/2025**.
  Com os dois lados: "Ainda não conciliado" e **Conciliar**, que abre Nova conciliação. O lado com uma base
  vem marcado. O lado com várias vem desmarcado e pede a escolha, porque bases marcadas juntas são unidas.
- **Várias bases do mesmo lado:** "2 bases juntas" e os períodos; os nomes aparecem ao passar o mouse e
  nos Detalhes.
- **Rodando:** barra em movimento, sem percentual, e a etapa ("Marcando estornos", "Comparando as duas
  bases"). O motor não sabe quanto falta, e um número inventado enganaria. **Na fila:** "Na fila, começa quando a anterior
  terminar". **Falhou:** "Não rodou", a mensagem do erro e **Corrigir as regras**, quando houver regra.
- **Etapa isolada:** o lado não usado mostra "Não usada nesta rodada", e a espinha, "32 linhas estornadas
  de 1.034".
- **Menu da linha:** Detalhes da rodada, Rodar de novo, Exportar, Excluir conciliação.
- São 20 por vez, com **Mostrar mais antigas**. Hoje a tela só alcança as 20 primeiras.

### 8.2 Primeiro uso

Sem nenhuma base, a `/` mostra o T vazio: uma área para soltar o arquivo contábil, outra para o fiscal e,
no meio, o que acontece depois. Soltar um arquivo leva a Importar já preenchido. Com base e sem
conciliação, valem as linhas de "o que falta fazer".

### 8.3 Resultado (`/conciliacoes/:id`)

A tela mais importante. De cima para baixo:

1. **Título**, data e "Detalhes da rodada"; **Exportar** (principal) e o menu.
2. **Barra proporcional e filtros** com a contagem em notas. Abre no primeiro filtro que tiver notas, na
   ordem da seção 7. O último filtro é **Todas**. À direita, **Colunas**.
3. **O T**, uma linha por nota: colunas da contábil, valor, **Diferença** na espinha, valor, colunas da
   fiscal. O lado que não existe fica tracejado e diz "só existe na fiscal" ou "só existe na contábil".
   O cabeçalho fica fixo.
4. **Rodapé** com a página e as somas dos valores de todas as notas do filtro, e não só as da página. A soma
   das diferenças aparece só em Com diferença.
5. **Painel da nota** selecionada: por que ela está ali e a comparação campo a campo. Fica recolhido em
   janelas com menos de 860px de altura e lembra a última escolha.

**Coluna Diferença.** Em Com diferença, o número com sinal. Em Conciliado, 0,00, ou "estorno". Em Não
encontrado e Não avaliado, só a marca: ali não houve comparação, e um número pareceria uma diferença apurada.

**Por que a nota está ali**, a partir do grupo gravado:

| Grupo | Texto |
|---|---|
| Encontrado com diferença, BASE A ou B MAIOR | A nota bate, o valor não. Casou por *nome da chave* |
| Diferença Imaterial | A diferença está dentro do valor aceito na regra |
| Não encontrado | Só existe na contábil, ou Só existe na fiscal |
| Sem chave | Falta o dado da chave nesta linha |
| Documentos estornados | Cita um estorno, mas não achou o par que zera |
| NF Cancelada | Nota cancelada na base fiscal |
| Valor ilegível | O valor não é um número |

**Campo a campo.** Só se comparam colunas que o app sabe que são a mesma: as das chaves, o valor e o
mapeamento (`fotografia.pares_ligados`). As demais visíveis aparecem embaixo, cada uma do seu lado, sem
destaque. O destaque usa a leitura normalizada do motor: `000123` e `123` não divergem. Se um lado tem
várias linhas, só o valor somado é comparado.

**Nota** é o grupo de linhas que casaram pela mesma chave (`key_id` + `chave_valor`). Linha sem par,
estornada, cancelada ou ilegível conta como uma nota.

**Nota com várias linhas** ocupa uma linha só: mostra a primeira, a soma do grupo e "+2". O painel lista
todas as linhas dos dois lados.

**Valor fiscal** aparece com o sinal usado na comparação, para que contábil menos fiscal dê a diferença da
tela. Se a regra inverte o sinal, o cabeçalho diz "Valor (sinal invertido)".

**Colunas.** De saída, cada lado mostra as colunas da primeira chave (menos a de valor), depois as
mapeadas, até caber: 3 por lado em 1024px. O menu lista todas as colunas da base. A escolha fica neste
computador, por regra de conciliação.

**Busca.** Procura em todas as situações: os números dos filtros passam a contar só o que ela achou. A
escolha de coluna, que existe hoje, fica dentro do campo.

**Ordem.** A do arquivo contábil, com as notas só da fiscal no fim. Clicar em "Diferença" põe as maiores
primeiro, sem olhar o sinal.

**Rodadas sem comparar as bases** (só estorno, só cancelamento ou os dois) não têm espinha: tabela simples,
uma base por vez, com o seletor Contábil ou Fiscal quando as duas foram usadas. Os filtros são os grupos que
existirem: Estornadas, Estorno sem par, Canceladas, Valor ilegível, e Sem marca para as demais.

### 8.4 Nova conciliação

O T vira formulário: bases contábeis à esquerda, regras no meio, bases fiscais à direita. No meio: nome,
**Conciliar as duas bases**, **Marcar estornos**, **Separar notas canceladas**, cada um com a regra a usar,
e o mapeamento do Comparativo, recolhido. O rodapé fixo resume: "Vai cruzar 1.899 linhas contábeis com
1.864 fiscais" e tem **Conciliar**.

- Lado que nenhuma etapa usa fica apagado, com o motivo.
- Tipo com uma regra só já vem escolhido. Com várias, vem a da última conciliação.
- O nome é sugerido pelas bases e pelos períodos e pode ser trocado.
- Se a regra pede uma coluna que a base não tem, o erro aparece no lado certo e diz qual coluna e qual base
  (a API já devolve isso em `faltas`).
- Depois de enviar, volta para `/` com a linha em progresso no topo.

### 8.5 Bases e uma base

**Lista.** T com o período na espinha e as bases de cada lado. O período continua sendo texto obrigatório na
importação, com MM/AAAA como dica. Para agrupar, `12/2025`, `12-2025` e `2025-12` são o mesmo; o que não for
mês e ano ("1º tri 2025") vira uma linha própria, depois dos meses, e não gera aviso de falta. Período sem par mostra a área tracejada
**Importar base fiscal** ou **contábil**. Base sem período fica no fim, em "Sem período". Cada base mostra
linhas, subtipo quando houver, "Lendo o arquivo", erro ou o aviso mais grave. Com a leitura automática
desligada, a base mostra **Ler arquivo**. Filtro por nome no topo.

**Uma base.** A planilha ocupa a tela: lista de colunas com busca à esquerda e as primeiras 50 linhas à
direita. O que hoje são cartões separados fica no **menu de cada coluna**: Coluna de valor da base, Mostrar
como dinheiro, Criar cópia sem sinal (ABS), Criar cópia com sinal trocado (Inverter). A coluna de valor tem
fundo verde claro. Avisos aparecem numa linha sob o título e abrem um painel com exemplos. Menu da base:
Renomear ou trocar período, Detalhes do arquivo, Usar formato de outra base, Ler o arquivo de novo,
Excluir base.

### 8.6 Importar bases

Duas metades, Contábil e Fiscal. **O lado em que o arquivo é solto define o tipo.** Cada arquivo pede nome
e período; subtipo, base de referência e posição do cabeçalho ficam em "Mais opções". Vários arquivos por
envio, como hoje.

- O nome vem do arquivo. O período é sugerido quando o nome traz mês e ano sem dúvida (`122025`,
  `12-2025`, `2025-12`); senão, fica vazio e precisa ser preenchido. É sempre editável.
- A base de referência não vem escolhida, porque ela muda a coluna de valor.
- PDF é recusado na hora, com o motivo. SPED falha na leitura, como hoje, e o erro aparece na linha da base.

### 8.7 Regras

Lista à esquerda, por tipo, com **+** em cada grupo; a regra aberta à direita, no mesmo T. Regra que só
olha um lado deixa o outro vazio e diz por quê.

| Tipo | O que se edita |
|---|---|
| Conciliação | bases da regra, chaves em ordem, valor comparado de cada lado, inverter sinal, diferença aceita (nova regra começa em R$ 1,00) |
| Estorno | base contábil, documento estornado, número do documento, valor, ativa |
| Cancelamento | base fiscal, coluna que indica, valor de cancelada, valor de válida, ativa |
| Mapeamento | bases e pares de colunas |
| Chaves | nome, descrição, subtipo de cada lado, colunas de cada lado na mesma ordem |
| Subtipos | nome |

**Chaves numa tela só.** Hoje são duas: a chave de cada lado e o par que as une. A nova edita o par e grava
as duas chaves junto, pela API que já existe.

- Chave usada em mais de um par: ao salvar, a tela avisa quais outros pares mudam.
- Chave antiga sem par aparece com o outro lado vazio e **Completar**.
- Regra antiga que aponta duas chaves sem par continua igual até alguém mexer naquela linha.

**Regra ativa** passa a valer: regra inativa some de Nova conciliação. Hoje a opção existe e não tem efeito.

Sair com mudança não salva pede confirmação. **Excluir.** Chave usada por alguma regra continua não podendo ser excluída, e a tela diz por quais; passa a
valer também para atribuição ainda não concluída. Excluir uma chave apaga o par e as chaves de cada lado que
nenhum outro par ou regra usa. As outras regras podem sempre ser excluídas: conciliações feitas guardam a sua
cópia.

Uma linha sob o título diz onde a regra é usada e que mudanças
valem a partir da próxima rodada.

### 8.8 Atribuições

**Lista** no T: bases nas pontas e, na espinha, o sentido da cópia (a seta aqui é informação), as colunas e
"Achou par para 901 de 1.034 linhas". Filtro por situação, como hoje.

**Nova.** O botão central troca o sentido. O lado de origem lista as colunas a copiar; o de destino tem
"Gravar também na base". Os padrões são os de hoje: trocar pelo da origem e gravar na base. O rodapé diz por
extenso o que vai acontecer: "Vai copiar CFOP e Situação, trocar o que já existe e gravar na base contábil". No meio, as chaves em ordem e o que fazer se a célula já tem valor: **Manter o que
está lá** (zero conta como vazio) ou **Trocar pelo da origem**. "Copiar colunas" cria e já inicia. Hoje são
dois passos.

**Resultado.** Tabela com as colunas copiadas primeiro e as chaves depois, nomes como na planilha, no lugar
de `dest_row_id` e `matched_key`. Avisos no painel lateral, busca, paginação e **Baixar XLSX** (gera se
preciso).

### 8.9 Licença e página não encontrada

**Ativar:** marca, uma frase, campo da chave e **Ativar**. O erro aparece sob o campo. **Bloqueada:** mesmo
desenho, com "Sua licença expirou ou foi revogada" e **Verificar de novo**. **404:** barra superior normal,
"Esta página não existe" e um link para Conciliações.

## 9. Diálogos, painéis e menus

- **Painel lateral direito** (360px) para o que se lê ou configura sem perder a tela: Exportar, Detalhes da
  rodada, Avisos, Detalhes do arquivo.
- **Diálogo central** só para confirmar o que não tem volta e para "Renomear ou trocar período".
- **Menu de três pontos** para ações de uma linha; a que apaga fica por último, separada e em vermelho.
- Nenhum formulário de criação abre em diálogo.

**Exportar:** Base_A, Base_B e Comparativo. Vem marcado só o Comparativo; em rodada sem conciliação, as
bases usadas. Fica a explicação de hoje sobre o sinal: no Comparativo, o valor fiscal sai com o sinal que faz
a soma ser contábil menos fiscal. **Gerar ZIP** mostra o progresso no próprio painel e baixa sozinho quando termina. Se já há
um ZIP pronto, aparece **Baixar o último**.

**Confirmações.** O título diz o que será apagado, o texto diz o que vai junto e o que fica, e o foco
começa em **Manter**.

| Ação | O que o diálogo diz |
|---|---|
| Excluir conciliação | Apaga o resultado e o ZIP. Bases e regras continuam |
| Excluir base | Apaga a base e o arquivo guardado. Conciliações já feitas continuam abrindo |
| Excluir regra | Conciliações já feitas não mudam |
| Excluir chave | Só abre se ninguém usa. Se estiver em uso, a tela diz onde e não oferece excluir |
| Apagar só os arquivos | Apaga as planilhas originais guardadas e os ZIPs. Bases e resultados continuam. Para ler uma base de novo, será preciso importá-la outra vez |
| Apagar bases e conciliações | Apaga bases, conciliações, atribuições e arquivos. Regras, chaves e subtipos continuam. Pede para digitar APAGAR |

**Avisos rápidos** (toast) só para confirmar algo que saiu da tela. Erro de campo fica no campo; erro de
rodada, na linha dela.

## 10. O que muda no backend

As regras do motor não mudam, e `/resultado` continua como está.

**1. `GET /conciliacoes/{id}/notas`**: `page`, `pageSize` (50), `situacao` (`dif`, `nao`, `nav`, `conc`; vazio
é Todas), `grupo` e `lado` (`a` ou `b`) para rodadas sem comparação, `search`, `searchColumn`, `ordem`
(`arquivo` ou `diferenca`), `colunasA`, `colunasB`.

```json
{
  "page": 1, "pageSize": 50, "total": 143, "totalPages": 3,
  "resumo": {"situacao": {"dif": 143, "nao": 192, "nav": 45, "conc": 1655}, "grupo": {}},
  "somas": {"a": 3604596.52, "b": 3596219.97, "diferenca": 8376.55},
  "colunas": {
    "a": [{"nome": "nota_fiscal", "titulo": "Nota Fiscal", "monetaria": false, "padrao": true}],
    "b": []
  },
  "data": [{
    "id": "CHAVE_2|20035", "situacao": "dif", "grupo": "Encontrado com diferença, BASE A MAIOR",
    "chave": "CHAVE_2", "chaveValor": "20035",
    "valorA": 35557.63, "valorB": 35372.93, "diferenca": 184.70,
    "linhasA": 1, "linhasB": 3,
    "a": {"nota_fiscal": "20035"}, "b": {"nota_fiscal": "20035"}
  }]
}
```

- `resumo` respeita a busca e ignora o filtro. `grupo` vem preenchido só em rodadas sem comparação; a chave
  vazia é "Sem marca".
- `somas` respeita busca e filtro e soma uma vez por nota, porque `value_a` e `value_b` já são a soma do
  grupo em cada linha.
- `diferenca` só tem número em `dif` e `conc`; em `nao` e `nav` é nula, e `somas.diferenca` ignora essas notas.
- `valorA` é nulo quando não há linha contábil; `valorB`, quando não há fiscal. `a` e `b` são a primeira
  linha de cada lado.
- Os valores das colunas saem da tabela da base fotografada, pela linha, como `_por_periodo` já faz. Sem
  fotografia, usa só `a_values` e `b_values`.
- `colunasA` e `colunasB` são conferidas contra a lista da base antes de entrar no SQL.

**2. `GET /conciliacoes/{id}/notas/{notaId}`**, para o painel: `campos` (título e valor de cada lado, e
`igual`: verdadeiro, falso ou nulo quando não se compara), e as linhas dos dois lados, até 50 por lado, com
base e período.

**3. Leitura sem espera.** Hoje há uma conexão com uma trava, presa durante a conciliação e a exportação
inteiras. Com os dados que a lista e o resultado passam a pedir, a tela congelaria. `DuckDBStore` ganha um
acesso só de leitura, com cursor próprio e fora da trava. Em teste avulso com o DuckDB 1.5.4, a pior leitura
levou 8 ms durante uma escrita de 11 s. Falta provar isso com as tabelas do app, inclusive ao excluir uma
base ou conciliação durante uma leitura.

**4. Listas.** Contagens ficam no SQLite, em colunas novas, e as listas não consultam o DuckDB.

- `GET /conciliacoes`: `bases` (id, nome, período e linhas de cada lado), `resumo` em notas, `avisos`
  (quantidade). Gravado ao terminar a rodada.
- `GET /bases`: `rowCount`, gravado ao ler o arquivo, e o aviso mais grave.
- `GET /atribuicoes/runs`: linhas casadas e total do destino, gravados ao terminar.
- Para o que já existe, o app preenche em segundo plano ao abrir. Até lá, a linha aparece sem o número.
- `GET /conciliacoes/{id}` ganha os `id` das bases, para Rodar de novo. O resultado da atribuição ganha o
  título de cada coluna.

**5. Etapa da rodada.** `pipeline_stage` só recebe `queued` e `done`. Passa a receber as etapas que o front já
sabe traduzir (`aplicando_estorno`, `aplicando_cancelamento`, `conciliando`), sem percentual.

**6. ZIP por conciliação.** Dois problemas que existem hoje: o arquivo leva só o nome da conciliação, e duas
com o mesmo nome gravam uma por cima da outra; e excluir a conciliação deixa o ZIP no disco. Cada conciliação
passa a ter a sua pasta (`exports/{id}/nome.zip`), apagada junto com ela. ZIP antigo só é apagado se nenhuma
outra conciliação apontar para o mesmo arquivo.

**7. Erros e usos.** `faltas` passa a trazer o lado e o título da coluna, além da frase. As regras e chaves
passam a informar onde são usadas.

## 11. Teclado e acessibilidade

- Resultado: ↑ e ↓ trocam a nota, Enter abre ou recolhe o painel, `/` vai para a busca.
- Esc fecha, nesta ordem: diálogo, menu, painel lateral.
- Foco sempre visível. Todo botão só com ícone tem nome. Contraste mínimo de 4,5:1 em texto e 3:1 em marcas
  e contornos de campo, nos dois temas, com as variáveis da seção 7.
- O T é uma tabela para leitor de tela, com os cabeçalhos dizendo o lado ("Valor, contábil").
- Alvos de clique com pelo menos 28px de altura.

## 12. O que sai do código

`lovable-tagger`, `@fontsource/inter`, `AppSidebar`, `Dashboard`, `MetricCard`, `StatusChip`, os cerca de 25
componentes de `components/ui` sem uso e as dependências que só eles puxam (entre elas `recharts`,
`embla-carousel-react`, `input-otp`, `vaul`, `react-day-picker`).

## 13. Ordem de entrega

Cada etapa deixa o app inteiro funcionando.

1. **Fundação:** fonte, variáveis, barra superior, Preferências, peças comuns (T, marca de situação, barra
   proporcional, painel, diálogo, menu), rotas e redirecionamentos.
2. **Resultado:** leitura sem espera, `/notas` com testes, ZIP por conciliação e a tela nova. É a etapa de
   maior ganho.
3. **Conciliações, Nova conciliação e primeiro uso**, com os campos novos da lista.
4. **Bases, uma base e Importar.**
5. **Regras e Chaves.**
6. **Atribuições, licença, 404** e a limpeza da seção 12.

## 14. Como saber que deu certo

- **Números:** para o cenário de teste do backend, `resumo` e `somas` de `/notas` batem com a contagem por
  chave feita direto na tabela de resultado. A soma das diferenças de Com diferença bate com a soma da coluna
  de valor das mesmas linhas no Comparativo exportado.
- **Casos cobertos por teste:** nota 1:1, 1:N, N:N, sem par dos dois lados, estorno, cancelada, valor
  ilegível, etapas isoladas, vários períodos, sinal invertido, base excluída, conciliação sem fotografia, duas
  conciliações com o mesmo nome, leitura durante uma rodada e durante uma exportação.
- **Tela:** em 1024×768, pelo menos 8 notas visíveis ao abrir o resultado, sem rolagem horizontal da página.
  Conferir também 900, 1366 e 1920px, claro e escuro.
- **Cliques:** com regras prontas e bases importadas, conciliar um mês em até 3 cliques a partir da `/`.
- **Tamanho:** uma conciliação de 200 mil linhas abre o resultado em até 1 segundo na máquina de
  desenvolvimento. É meta; ainda não foi medida.
- `ruff`, `pytest`, `eslint` e o build passam. Detector do impeccable sem achado novo.

## 15. Decisões minhas, para conferir

Mudam o que o app faz:

1. O app abre em Conciliações; não há mais Dashboard.
2. "O que falta fazer", "Rodar de novo" e a sugestão de período pelo nome do arquivo são novidades.
3. Chaves e pares viram uma tela só.
4. "Regra ativa" passa a ter efeito: inativa some de Nova conciliação.
5. "Copiar colunas" cria e já inicia a atribuição, com os padrões de hoje (troca valores e grava na base).
6. Em Exportar, vem marcado só o Comparativo.
7. Apagar bases e conciliações pede para digitar APAGAR.
8. ZIP em pasta própria por conciliação, apagado junto com ela.

Mudam só a aparência ou o texto:

9. "Nota" é o nome da unidade em toda a tela, mesmo quando a chave é outro documento.
10. Diferença só aparece onde houve comparação.
11. Rodada em andamento mostra a etapa, sem percentual.
12. Três variáveis de cor novas para traços finos. A paleta não muda.

## 16. A cargo de quem constrói

Nomes e divisão de componentes, forma do SQL de agrupamento, índices, virtualizar ou não a tabela, detalhes
de espaçamento dentro da linguagem da seção 7 e o texto exato de mensagens não citadas aqui.
