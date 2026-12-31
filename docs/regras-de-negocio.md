# 📋 Regras de Negócio - AL-Tool API

**Gerado em:** Fevereiro de 2026  
**Versão:** 1.0  
**Escopo:** Módulo API (`apps/api`)

> **Atenção.** O documento nasceu do código da v1 (Node). A referência hoje é a **conciliação
> feita pelo contador**; onde ela diverge da v1, vale o que está aqui. As seções 1.1, 1.5 a 1.7, 2.4 a
> 2.8.1, 2.11 a 2.13, 3.4, 3.5, 3.10, 4, 5, 7 e 8.2.1 descrevem o app atual (Python). As demais ainda descrevem a v1.

Este documento consolida todas as regras de negócio extraídas do código-fonte da API do AL-Tool, organizadas por domínio funcional.

---

## Índice

1. [Ingestão de Dados](#1-ingestão-de-dados)
2. [Conciliação](#2-conciliação)
3. [Atribuição](#3-atribuição)
4. [Estorno](#4-estorno)
5. [Cancelamento](#5-cancelamento)
6. [Licenciamento](#6-licenciamento)
7. [Exportação](#7-exportação)
8. [Mapeamento e Configurações](#8-mapeamento-e-configurações)
9. [Performance e Limites](#9-performance-e-limites)
10. [Apêndices](#apêndice-constantes-importantes)

---

## 1. Ingestão de Dados

### 1.1 Formatos de Arquivo Suportados

| Formato | Extensão | Leitura |
|---------|----------|---------|
| Excel | `.xlsx` | DuckDB (`engine/ingest.py`) |
| Excel binário e antigo | `.xlsb`, `.xls` | `python_calamine` |
| Texto | `.txt`, `.csv` | DuckDB, depois de convertido para UTF-8 (`engine/texto.py`) |

**Texto:**

- **Codificação:** pela marca no início do arquivo (UTF-8 ou UTF-16); sem marca, UTF-8 se o arquivo
  inteiro for válido; senão, cp1252, o padrão do Windows.
- **Separador:** `;`, tabulação, `|` ou `,`, o que mais aparece na linha do cabeçalho, fora de aspas.
- Nenhum tipo é adivinhado: zeros à esquerda ficam.
- Aspas soltas (`"ABC" LTDA`) fazem parte do texto.
- **Falha em vez de importar errado:** cabeçalho com uma coluna só, linha com mais colunas do que o
  cabeçalho (a mensagem diz o número da linha) e arquivo SPED, que não é uma tabela.

**PDF não é aceito.** Ele guarda texto posicionado, e não uma tabela: uma coluna deslocada trocaria
valores sem erro aparente.

### 1.2 Configuração de Header

```typescript
headerLinhaInicial: number  // Linha onde começa o header (1-indexed, padrão: 1)
headerColunaInicial: number // Coluna inicial do header (1-indexed, padrão: 1)
```

**Regras:**
- O header é extraído da linha especificada em `header_linha_inicial`
- Colunas antes de `header_coluna_inicial` são ignoradas
- Colunas sem nome recebem nomenclatura automática: `col_{índice}`

### 1.3 Sanitização de Nomes de Colunas

```typescript
// Regra de sanitização
nome.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_')
```

**Comportamento:**
- Nomes vazios → `col_{índice}`
- Caracteres especiais → substituídos por `_`
- Nomes duplicados → recebem sufixo numérico (`nome_2`, `nome_3`, etc.)

### 1.4 Inferência de Tipos

| Amostragem | Tipo Inferido | Condição |
|------------|---------------|----------|
| 1000 primeiras linhas | `real` | Todos os valores são numéricos |
| 1000 primeiras linhas | `text` | Pelo menos um valor não é numérico |

### 1.5 Leitura de valores

Tudo é importado como texto; o valor é lido pelo conteúdo na hora de conciliar
(`domain/valores.py`, espelhado em SQL por `engine/sql_valores.py`).

- Aceita formato brasileiro (`1.234,56`) e com ponto decimal (`1234.56`).
- Um texto como `1.234` só é lido como mil e tantos se a coluna usa vírgula decimal e nunca
  ponto decimal.
- Vazio, `-` e `NULL` contam como vazio, com valor 0.
- Um valor que não é número **não vira zero**: a linha sai como `04_Não Avaliado` /
  `Valor ilegível` e gera aviso.

### 1.6 Tabela de destino e linhas

- Cada importação cria uma versão: `base_{id}_v1`, `base_{id}_v2`… Uma versão usada por alguma
  conciliação é preservada; sem uso, é apagada.
- A leitura vai até a última linha do arquivo, mesmo com linhas em branco no meio ou com a
  planilha declarando menos linhas. A tela mostra quantas entraram e quais em branco ficaram fora.

### 1.6.1 Coluna de valor, `ABS` e `Inverter`

Cada base tem uma coluna de valor, e o app cria duas a partir dela (`services/colunas_valor.py`):

| Coluna | Base A (contábil) | Base B (fiscal) |
|--------|-------------------|-----------------|
| `ABS` | valor sem sinal | valor sem sinal |
| `Inverter` | valor original | valor × −1 |

- **Quem define:** a base de referência na importação, a tela da base, ou a primeira conciliação
  que usar a base. Vale o que vier primeiro, e a tela pode trocar depois.
- **Pela referência:** é a coluna com o mesmo título da de lá, pela regra das monetárias (1.7), e não a de
  mesmo nome interno: "Valor R$" e "Valor R%" dão o mesmo. Se o título não está na planilha, ou se repete
  numa das duas, ou se ela não tem título e as planilhas não têm os mesmos títulos (1.7), nenhuma é
  escolhida, e o aviso `COLUNA_VALOR_AUSENTE` pede para escolher.
- As três colunas ficam monetárias.
- Se a planilha já tem uma coluna com esse nome, a do app se chama `ABS (AL-Tool)`; a original não
  muda.
- Um valor ilegível é copiado como está. Vazio contaria como zero ao conciliar pela `ABS`.
- Trocar a coluna de valor tira as anteriores da lista, mas não da tabela: uma chave ou uma
  conciliação antiga pode usá-las.
- Uma atribuição que altera a coluna de valor recalcula as duas.
- Os botões "Adicionar novas colunas" criam `abs_x` e `inverter_x` para outras colunas. Ali, o
  `INVERTER` troca o sinal nos dois tipos de base.
- **Coluna que o app cria sozinho:** a regra pode usar uma `ABS`, `Inverter` ou cópia que a base
  não tem (2.8.1). Se a base ainda não tem coluna de valor, a origem da de valor da rodada (sem
  conciliação, a da soma do estorno) passa a ser ela, e o app cria a `ABS` e a `Inverter` de sempre:
  na Base A, `inverter_a_x`. Só para o que isso não cobre o app cria, ao começar a rodada, a mesma
  coluna do botão a partir da origem (`abs_x` ou `inverter_x`, monetária); no lugar de
  `inverter_a_x`, na Base A, que mantém o sinal, ele usa a própria `x`.
- **Quando sai uma coluna numerada:** o app nunca grava por cima ao rodar. Se o nome da cópia é de
  uma coluna da planilha, ela se chama `abs_x_2`, `abs_x_3`...: os valores da planilha nem são
  comparados. Se é de outra coluna criada pelo app, esta é usada quando já tem os mesmos valores;
  senão, a cópia é numerada. Coluna com título igual ao nome interno pode ser cópia antiga do app, e
  é tratada como criada por ele. O botão também refaz no lugar a cópia velha da mesma coluna e
  operação. Se o nome não diz de onde ela saiu (`abs_total_2`, numa base com `total` e `total_2`),
  ele numera; mas o botão de `total_2` a refaz no lugar quando a tabela não tem `abs_total`, porque
  então o `_2` não é número de desempate.
- **Limite:** uma coluna trazida por uma atribuição e chamada `abs_x` ou `inverter_x`, numa base que
  tem `x`, é lida como cópia de botão. Ela não serve a uma regra em cuja base a coluna veio da
  planilha, e o botão de `x` pode gravar por cima dela.

### 1.7 Depois da leitura

- A planilha enviada fica guardada, porque é dela que se lê de novo. Sai com a base excluída, ou na
  limpeza de arquivos da manutenção.
- **Colunas monetárias:** com base de referência (`reference_base_id`), já entram na lista como
  monetárias as colunas que são monetárias lá. A mesma regra vale para "Usar formato de outra base",
  na tela da base. Na dúvida, a coluna fica sem a marca: uma chave marcada por engano leria o vazio
  como zero, e a conciliação mudaria sem aviso.
  - **Com título:** o mesmo título, sem contar espaços nas pontas nem maiúsculas. Acento conta.
  - **Título repetido:** se as duas bases o têm o mesmo número de vezes, a primeira vale para a
    primeira, a segunda para a segunda. Se não, só marca quando todas as de lá são monetárias.
  - **Sem título:** só entre planilhas com exatamente os mesmos títulos, na mesma ordem (só os espaços nas
    pontas não contam), e pelo lugar entre eles, não pelo nome interno (`col_5`): a tabela pode começar
    em outra coluna. Se um título mudou ou uma coluna entrou, a sem título fica sem a marca. O mesmo vale
    para a coluna de valor herdada da referência (1.6.1). Entre planilhas sem título nenhum, a cópia pelo
    título não marca nada.
  - As que o app cria (`ABS` e `Inverter`) não contam, de nenhum dos lados: vêm da coluna de valor
    (1.6.1).
- **De que base copiar:** para uma base lida e sem referência (ou com a referência excluída), o app acha a
  base cujo formato sugerir, e só copia se a pessoa pedir (`GET /api/bases/{id}/parecida`). Ela já foi
  lida, é do mesmo lado e do mesmo subtipo, se a base tem um, e tem pelo menos 80% dos títulos do maior
  dos dois layouts em comum, pela comparação acima; nessa conta do layout, as colunas criadas pelo app não
  entram, mas a marca de uma cópia de botão (`abs_x`) ainda pode ser copiada para a de mesmo nome. Só entra a que
  marcaria ao menos uma coluna que aqui está sem marca, pelas mesmas regras da cópia. Entre elas,
  as de mesmo nome vêm primeiro, porque clientes diferentes podem ter o mesmo layout: o nome se compara sem
  acento, maiúscula, espaço nem pontuação, e sem o período da própria base ("Livro_122025", de 12/2025, é
  "Livro"; uma data completa ou outro período fica), e um nome vazio não é igual a nenhum. Depois, vale a de período
  mais novo (o que não é mês e ano fica por último) e, no empate, a importada por último. Sem uma de mesmo
  nome que marcaria algo, vale a de outro nome. Base sem título nenhum não recebe sugestão. A que está sendo lida de novo, ou cuja releitura falhou, vale com os
  dados que tinha.
- **Ler de novo** refaz as marcas: valem as da referência e a da coluna de valor, e as feitas à mão
  se perdem. O mesmo vale sem referência, ou se ela foi excluída: aí só fica a da coluna de valor.
- **Colunas lembradas** (2.8.1): ao começar cada rodada, o app marca como monetária, na base, a
  coluna usada no lugar de uma que era monetária na regra, também depois de **Ler de novo**. Vale a
  marca da coluna de origem: a de uma `ABS` não torna monetária a coluna de onde ela sai. Sem isso, a
  chave compararia como número no mês da confirmação e como texto no seguinte.

### 1.8 Pipeline de Streaming (IDEIA 5)

**Arquitetura:**
```
Disco ──► mmap (zero-copy) ──► TransformStream ──► WritableStream ──► SQLite
          (SO gerencia)        (parse+batch)       (bulk insert)
```

**Características:**
- **Backpressure automático** via Node.js streams
- **Nunca materializa arquivo completo** em memória
- **Buffer pooling** com 10 buffers de 1MB reutilizáveis
- **highWaterMark** de 64KB para streaming otimizado

### 1.9 Batch Sizes Dinâmicos por RAM

| RAM Disponível | Arrow Batch | XLSX Batch | Max Rows/TX |
|----------------|-------------|------------|-------------|
| < 6GB | 5.000 | 1.500 | 50.000 |
| 6-10GB | 10.000 | 3.000 | 100.000 |
| > 10GB | 20.000 | 5.000 | 200.000 |

### 1.10 Estados do Job de Ingestão

| Status | Descrição |
|--------|-----------|
| `PENDING` | Aguardando processamento |
| `RUNNING` | Em execução |
| `DONE` | Concluído com sucesso |
| `FAILED` | Falhou (erro em `erro`) |

---

## 2. Conciliação

### 2.1 Tipos de Base

| Tipo | Descrição |
|------|-----------|
| `CONTABIL` | Base A (contábil) |
| `FISCAL` | Base B (fiscal) |

**Regra:** Base contábil e fiscal **devem ser diferentes** (`baseContabilId !== baseFiscalId`).

### 2.2 Configuração de Chaves

#### Sistema de Chaves Centralizado (Atual)

```typescript
// Estrutura de chave
{
  key_identifier: string,      // Ex: "CHAVE_1", "CHAVE_2"
  keys_pair_id?: number,       // Referência ao par de chaves
  contabil_key_id?: number,    // Chave contábil direta
  fiscal_key_id?: number,      // Chave fiscal direta
  ordem: number                // Ordem de prioridade
}
```

**Regras:**
- Cada chave deve ter `keys_pair_id` **OU** (`contabil_key_id` **E** `fiscal_key_id`)
- `key_identifier` deve ser **único** dentro de uma configuração
- Chaves são processadas na ordem definida por `ordem`

#### Validação de Chaves

1. `contabil_key` deve ter `base_tipo = 'CONTABIL'`
2. `fiscal_key` deve ter `base_tipo = 'FISCAL'`
3. `base_subtipo` das chaves deve ser compatível com as bases selecionadas

### 2.3 Colunas de Conciliação (Valores)

```typescript
coluna_conciliacao_contabil: string  // Coluna de valor na Base A
coluna_conciliacao_fiscal: string    // Coluna de valor na Base B
inverter_sinal_fiscal: boolean       // Inverte sinal da Base B (× -1)
limite_diferenca_imaterial: number   // Tolerância para diferenças
```

### 2.4 Status de Conciliação

| Status | Código | Quando |
|--------|--------|--------|
| Conciliado | `01_Conciliado` | Os valores do grupo zeram, ou a linha é estorno com par |
| Encontrado c/Diferença | `02_Encontrado c/Diferença` | A chave existe dos dois lados e sobra diferença, **de qualquer tamanho** |
| Não Encontrado | `03_Não Encontrado` | A chave só existe de um lado, ou a linha não tem chave |
| Não Avaliado | `04_Não Avaliado` | Nota cancelada, estorno sem par ou valor ilegível |

### 2.5 Grupos

| Grupo | Status | Descrição |
|-------|--------|-----------|
| `Conciliado_Estorno` | 01 | Documentos que se estornam |
| `Diferença Imaterial` | 02 | Diferença até o limite configurado |
| `Sem chave` | 03 | Nenhuma chave preenchida |
| `NF Cancelada` | 04 | Nota cancelada na Base B |
| `Documentos estornados` | 04 | "Estorno c/" preenchido, sem par que zere |
| `Valor ilegível` | 04 | O valor não é um número |

### 2.6 Regras de Matching

Com várias chaves, o app faz três passadas, cada uma na ordem de prioridade das chaves:

1. grupos cuja diferença zera → `01_Conciliado`;
2. grupos com diferença até o limite → `02`, `Diferença Imaterial`;
3. grupos com diferença maior → `02`.

A linha sai na primeira passada que a resolve e não volta às seguintes. O que sobra é
`03_Não Encontrado`. Assim uma chave ampla não prende uma linha que outra chave conciliaria.

**Limite conhecido:** na Base B, as linhas que sobram de uma nota já conciliada ainda podem variar
com a ordem das chaves (20 de 429 mil na base real de teste).

### 2.7 Construção da chave

As colunas são unidas por `_` depois de normalizadas (`domain/chaves.py`):

- sem espaços nas pontas e em maiúsculas; só dígitos perde os zeros à esquerda;
- datas em qualquer formato aceito viram a mesma data;
- colunas monetárias comparam pelo valor (`10,5` = `10.50`), e vazio vale zero.

Se falta outra parte da chave, a linha não usa essa chave.

### 2.8 Ordem da conciliação

1. Estorno na Base A → 2. Cancelamento na Base B → 3. Conciliação A × B → 4. Avisos.

O job grava uma **fotografia** de bases, colunas, chaves e regras. O export lê só dela: mudar a
base ou a configuração depois não altera uma conciliação já feita. A exceção é o formato
monetário das colunas, que segue o atual. Uma conciliação feita antes da fotografia é exportada com
a base e a regra de hoje, mas as colunas de chave são as que o resultado dela já tem.

A rodada lê a regra de conciliação uma vez, ao começar: o que for salvo depois vale na próxima.

### 2.8.1 Conferência da configuração (`services/verificacao.py`)

- **Chaves:** a configuração guarda quais chaves usa e lê as colunas delas na hora de rodar. Editar
  uma chave vale na próxima conciliação. O tipo de base de uma chave usada por um par ou por uma
  regra não muda.
- **Chave que não existe:** um par ou uma regra só passa a citar uma chave que existe e é do lado em
  que entra. O que a regra já citava não é conferido ao editá-la, e as colunas gravadas continuam.
- **Chave sem colunas:** a conciliação nunca roda deixando uma chave da regra de fora. Se uma chave
  não tem colunas num dos lados, o app não cria nem inicia a conciliação e diz qual é.
- **Nome repetido:** se duas chaves da regra têm o mesmo identificador, ou uma não tem, todas são
  renomeadas pela ordem (`CHAVE_1`, `CHAVE_2`...), sem perguntar nada: nenhuma fica de fora.
- **Excluir chave:** um par usado por uma regra de conciliação, ou por uma atribuição não concluída
  (inclusive a que falhou, que pode ser iniciada de novo), não pode ser excluído. Excluir o par apaga
  também a chave de cada lado que nenhum outro par e nenhuma regra usa. Uma chave que está num par
  não é excluída sozinha. O que já foi feito continua abrindo.
- **Onde é usado:** as listas de pares dizem quais regras e atribuições usam cada um; as de regras,
  quantas conciliações da lista foram feitas, ou estão sendo feitas, com cada uma.
- **Excluir uma regra:** o que já foi feito continua abrindo. A conciliação que espera na fila com ela
  falha. As feitas antes da fotografia ainda a leem ao exportar: sem a regra de conciliação, não geram
  mais o ZIP; sem o mapeamento, o Comparativo sai sem os pares dele. As listas dizem quantas são
  (`usos_sem_copia`).
- **Colunas ausentes:** ao criar a conciliação, e de novo ao iniciar, o app confere chaves, valor,
  estorno e cancelamento. Se falta alguma coluna, não roda e diz qual e em que base.
- **O que a tela mostrou:** Nova conciliação manda as regras e as bases como as mostrou (`mostrado`). Se desde
  então, em outra janela, uma regra foi excluída, desativada ou mudou no que altera o resultado, ou se uma
  base foi excluída, foi ou está sendo lida de novo ou mudou de período, nada é criado (409,
  `TELA_ATRASADA`), e a tela diz o que mudou (`services/tela_atrasada.py`). Trocar só o nome não impede.
  Quem não manda `mostrado` usa o que houver. O que muda depois de criada, com ela na fila, vale quando
  ela rodar.
- **Pedido repetido:** o pedido de criação pode levar um `identificador`: repetido, devolve a conciliação que
  já existe. A tela repete o mesmo ao tentar de novo, enquanto o que muda o resultado é o que ela mostrava.
- **Regra excluída:** se a configuração de estorno, cancelamento ou mapeamento escolhida não existe
  mais, o job falha, em vez de rodar sem ela.
- **Mapeamento:** vale para qualquer base que tenha as colunas. Par sem coluna gera o aviso
  `MAPEAMENTO_PARCIAL`.
- **`SINAL_SUSPEITO`:** mais da metade dos grupos com par zeraria com "Inverter Sinal" na posição
  contrária. Grupos zero × zero não contam.
- **`INVERSAO_DUPLA`:** a coluna de valor da Base B é a `Inverter`, e "Inverter Sinal" está ligado.
- **Diferença imaterial:** uma configuração nova começa em R$ 1,00; vazio vale zero.

#### Colunas que mudaram de nome (`services/conferencia_de_nomes.py`)

A regra guarda o nome interno de cada coluna. Para cada base marcada, e para cada coluna que as
etapas escolhidas usam naquele lado, o app fica numa destas quatro situações, nesta ordem:

| Situação | Quando | O que acontece |
|----------|--------|----------------|
| **igual** | o nome da regra existe na base, e a coluna tem título na regra (a sem título, abaixo) | usa, sem dizer nada |
| **lembrada** | um nome foi confirmado numa planilha parecida com a da base | usa |
| **reconhecida** | uma única coluna tem o mesmo título, sem contar acento, maiúscula, espaço nem pontuação (o `%` conta); ou um nome confirmado em outra planilha existe aqui | vem preenchida e espera a confirmação |
| **escolher** | nenhuma das anteriores | campo vazio, com até 5 sugestões, nenhuma marcada |

Só entram na comparação colunas **iguais** ou **confirmadas**. Uma reconhecida sem confirmação é uma
coluna que falta: a conciliação não é criada. Cada base responde só por si: o nome confirmado numa
não vale em outra em que ninguém confirmou.

- **Planilha parecida:** os títulos, sem as colunas do app, têm em comum pelo menos 80% dos títulos
  da maior, sem contar espaços nas pontas nem maiúsculas; acento conta. Uma coluna a mais ou a menos
  não faz o app perguntar de novo, e um nome confirmado para um cliente não entra calado na planilha
  de outro.
- **Lembrada:** o título confirmado tem de estar na base uma vez só, igual também nos acentos e
  sinais. Título vazio ou repetido só vale em planilha com exatamente os mesmos títulos, pelo lugar
  da coluna entre eles, e não pelo nome interno: `col_2` pode ser outra se a tabela começa em outra
  coluna da planilha. Se planilhas parecidas dão respostas diferentes, vale a mais parecida; no
  empate, o app pergunta.
- **A mesma coluna em dois papéis** pode (valor e soma do estorno, por exemplo), mas não em dois
  lugares da mesma chave ou do mesmo estorno: aí o app pergunta, e recusa a confirmação que repetir.
  Também recusa respostas diferentes para planilhas com os mesmos títulos no mesmo lado.
- **Nome igual, coluna outra:** a coluna da base com o nome da regra é **igual**, também a que o
  app criou, menos nestes casos:
  - na base da regra ela é `ABS`, `Inverter` ou cópia, e a daqui, criada pelo app, não se sabe que
    saiu da coluna correspondente com o mesmo efeito;
  - na base da regra não é, mas a daqui é derivada de uma coluna diferente da que alguém confirmou
    para ela;
  - na base da regra ela com certeza veio da planilha (título diferente do nome interno), e a daqui é
    `ABS`, `Inverter` ou cópia do app, que também não se cria para substituí-la.

  Uma coluna trazida por atribuição serve pelo nome, com o limite de 1.6.1.
- **Coluna sem título na regra:** a base ter uma coluna com o mesmo nome interno (`col_2`) não prova que
  é a mesma, porque a tabela do mês pode começar em outra coluna da planilha. Vale, nesta ordem:
  1. a confirmada para uma planilha com exatamente os mesmos títulos, pelo lugar: **lembrada**, ou
     **igual**, sem dizer nada, se é a de mesmo nome;
  2. se os títulos são exatamente os da base da regra, a do mesmo lugar: **igual** se tem o mesmo nome,
     **reconhecida** se tem outro;
  3. se a base tem uma com o nome da regra, ela é **reconhecida**: a pessoa confirma uma vez para esses
     títulos. Se um título já confirmado aponta para outra, é **escolher**, com as duas no topo;
  4. senão, as situações de sempre.

  Uma base comparada com ela mesma, ou lida de novo sem mudar, nunca pergunta. A `ABS`, a `Inverter` e
  as cópias seguem a origem. Uma confirmada com o nome da regra não aparece na conferência nem nos
  detalhes da conciliação; desfaz-se em Regras, removendo o nome. Se a base da regra foi excluída e nada
  foi confirmado, não há com que comparar, e vale o nome. Duas regras da rodada que usam a mesma coluna,
  criadas com bases diferentes, fazem uma pergunta só. Se nelas o mesmo `col_2` quer dizer colunas
  diferentes, nenhuma resposta serve às duas: a saída é refazer uma das regras com a base da outra.

  Na tela, a sem título é dita pela letra na planilha ("Sem título, coluna C"), e a conferência avisa que
  ela não tem título na regra. **Limite:** ler de novo a base da regra com outra coluna inicial muda qual
  é a `col_2` da regra; confira a coluna em Regras.
- **`ABS`, `Inverter` e cópias:** quem se procura, se mostra e se lembra é a coluna de origem. Achada
  ela, vale a derivada de mesmo efeito: a que o app já marcou; a que a escolha da coluna de valor
  ainda vai criar; para a `Inverter` da Base A, a própria origem; ou uma cópia criada ao rodar
  (1.6.1).
- **Quem lembra:** a chave, para as colunas dela; a regra de conciliação, para a de valor e as de
  chave sem chave cadastrada; a regra de estorno ou de cancelamento, para as suas. Uma confirmação
  vale para todos os donos da rodada que usam a coluna naquele lado, e confirmar de novo na mesma
  planilha troca a resposta. A de outras planilhas fica: um mês antigo não volta a perguntar.
- **O que limpa:** editar a chave ou a regra tira os nomes das colunas que ela não usa mais; excluir
  o dono tira todos os dele. Remover um nome o tira de todas as chaves e regras que o têm para a
  mesma coluna. "Apagar bases e conciliações" mantém os nomes, como mantém regras e chaves. Uma
  conciliação já feita não muda.
- **Ao rodar:** a fotografia sai com os nomes da base e anota em `nomes` o que foi trocado. Os
  nomes são conferidos de novo: se um foi removido com a conciliação na fila, ela falha por coluna
  ausente. Fotografia sem `nomes` é de antes, e nada foi trocado.
- **Várias bases no mesmo lado:** só se juntam se cada coluna da regra tem o mesmo nome em todas
  elas; senão o app diz quais são os nomes e pede para conciliar uma de cada vez.
- **Limite:** duas bases contábeis com colunas de valor diferentes não se juntam quando a regra usa
  `inverter_a_valor`: uma usa essa coluna e a outra, a `valor`, embora os valores sejam os mesmos.
- **Mapeamento:** não muda situação, grupo nem valor, então não pede confirmação nem impede de
  conciliar. A coluna reconhecida é usada direto; a que não se acha fica no aviso
  `MAPEAMENTO_PARCIAL`, e também a sem título de que só o nome interno diz que é a mesma, porque aqui
  não se pergunta. **Limite:** uma `abs_x` que o app criou na base vale pelo nome, mesmo que
  tenha saído de outra coluna; só o Comparativo a mostra.

#### Regras que servem (`ConciliacaoService.regras_que_servem`)

`GET /conciliacoes/regras-que-servem?a=1&a=3&b=2` diz, para as bases marcadas em cada lado, que regras de
conciliação, estorno e cancelamento acham todas as colunas nelas.

- **Serve** a regra que, conferida sozinha, não tem nenhuma coluna em **escolher** nem impede juntar as
  bases do lado. A **reconhecida** serve, embora ainda falte confirmar, e também a regra que precisa de
  uma cópia que o app cria ao rodar. Com várias bases num lado, tem de servir a todas.
- **Lados:** a de conciliação precisa de base nos dois; a de estorno só olha a Base A, e a de
  cancelamento, a B. Sem base no lado, nenhuma serve. Base que não existe ou não foi lida não conta.
- **Limite:** com duas bases num lado, a que serve ainda pode ser recusada ao criar, se a regra usa
  `inverter_a_valor` e as bases têm colunas de valor diferentes, como se diz acima.
- **Ficam de fora** as regras inativas, as sem chave, com chave sem colunas ou sem alguma das colunas, e
  as que não se consegue ler, que não atrapalham as outras. Se é o banco que falha, a chamada falha, e não
  sai uma lista pela metade.
- **Ordem:** primeiro a da conciliação terminada mais recente que a usou naquela etapa; as nunca usadas
  no fim, da mais nova à mais antiga.
- Só confere nomes: não grava nada, não lê valores da planilha nem calcula sugestões.
- **Em Nova conciliação**, com mais de uma regra ativa de um tipo, vem a da última conciliação, se ela
  serve; senão, a primeira da lista, e a tela diz por quê. Se nenhuma serve, ou se a resposta não vem em
  5 segundos, fica a da última. A regra deixa de seguir as bases quando a pessoa a escolhe ou responde
  por uma coluna dela, e também quando vem de uma conciliação repetida. Conciliar não a prende: se o app
  recusa, a regra enviada fica na tela até as bases mudarem.

### 2.9 Uso de Workers

| Volume de Grupos | Estratégia |
|------------------|------------|
| < 500 grupos | Processamento síncrono |
| ≥ 500 grupos | Worker pool paralelo |

**Chunk Size:** 200 grupos por worker

### 2.10 Tabela de Resultados

- Nome: `conciliacao_result_{jobId}`
- Colunas fixas: `id`, `job_id`, `chave`, `status`, `grupo`, `a_row_id`, `b_row_id`, `value_a`, `value_b`, `difference`, `a_values`, `b_values`, `created_at`
- Colunas dinâmicas: Uma coluna para cada `key_identifier` (ex: `CHAVE_1`, `CHAVE_2`)

### 2.11 Busca nos resultados (`services/busca.py`)

- **Onde:** todas as chaves (padrão), uma chave ou qualquer coluna das bases. As de nota vêm
  primeiro na lista.
- Uma coluna é procurada nas duas bases quando tem o mesmo título ou quando uma chave ou o mapeamento
  liga as duas: "Nota Fiscal AA" também procura em "NotaFiscalAA".
- O termo vale como digitado ou normalizado: `000123` acha `123`. Numa coluna monetária, `1.234,50`
  acha o valor.
- A chave exata vem primeiro, e as linhas de A e B do mesmo grupo ficam juntas.
- Numa conciliação feita antes da fotografia existir, só as chaves.

### 2.12 Etapas isoladas

O usuário escolhe o que rodar: estorno, cancelamento e conciliação, juntos ou separados.

- **Só estorno** usa apenas a base contábil; **só cancelamento**, apenas a fiscal. Sem base
  escolhida, vale a da configuração da regra.
- Etapa marcada sem configuração não roda: o app pede para escolher. Etapa desmarcada não roda,
  mesmo que a configuração tenha sido informada.
- Linha que nenhuma etapa avaliou fica **sem status**. Não é `03_Não Encontrado`: ninguém procurou.
- O export traz só as bases usadas. O Comparativo só existe quando houve conciliação.

### 2.13 Vários períodos (`engine/uniao.py`)

Cada lado aceita mais de uma base. Uma nota de janeiro na contábil acha a de março na fiscal
quando as duas estão na mesma rodada.

- Com mais de uma base, o app junta as linhas numa tabela da conciliação
  (`conciliacao_{id}_a` e `_b`), casando as colunas pelo nome. Ela some quando a conciliação é excluída.
- O export ganha `Base de origem` e `Período da base`; a tela, a coluna "Período".
- A mesma base duas vezes no mesmo lado é recusada.
- Coluna usada em chave, valor ou regra tem de existir em **todas** as bases do lado. As demais
  ficam vazias onde faltam, com aviso.
- Cada base mantém a sua leitura de números: `1.234` pode ser mil em uma e um e pouco em outra.
- **Avisos:** duas bases do mesmo período (`PERIODO_REPETIDO`); chave com data ou período, que impede
  o encontro entre meses (`CHAVE_COM_PERIODO`); coluna que falta em alguma base
  (`COLUNA_FORA_DE_UMA_BASE`); estorno com bases de anos diferentes (`ESTORNO_ENTRE_ANOS`).

---

## 3. Atribuição

### 3.1 Conceito

Atribuição é o processo de **copiar valores de colunas** de uma base origem para uma base destino, baseado em **correspondência de chaves**.

### 3.2 Restrições de Bases

```typescript
// Regras de validação
origemId !== destinoId                              // Bases devem ser diferentes
tipoOrigem !== tipoDestino                          // Tipos devem ser diferentes
tipoOrigem ∈ ['FISCAL', 'CONTABIL']                // Tipos válidos
tipoDestino ∈ ['FISCAL', 'CONTABIL']               // Tipos válidos
```

### 3.3 Modos de Escrita

| Modo | Comportamento |
|------|---------------|
| `OVERWRITE` | Sobrescreve valores existentes |
| `ONLY_EMPTY` | Apenas preenche células vazias |

### 3.4 O que é copiado (`engine/atribuicao.py`)

- **Origem sem valor** (em branco ou `NULL`): o destino fica como estava. Zero é um valor e é copiado.
- **Chave repetida na origem:** se todas as linhas com valor concordam, a coluna é copiada. Se
  discordam, o destino fica como estava. A decisão é por coluna, e o app não soma nem junta valores.
- **`ONLY_EMPTY`:** o destino conta como vazio se está em branco, `NULL`, `0` ou `0.00`.
- **Coluna nova no destino:** sem valor a copiar, fica vazia.

Avisos: `ATRIBUICAO_AMBIGUA`, `ORIGEM_VAZIA` e `SEM_CORRESPONDENCIA`.

### 3.5 Chave

É a chave normalizada da conciliação (seção 2.7): `000123` casa com `123`, e uma parte vazia não
casa com nada. Com várias chaves, cada linha do destino usa só a primeira que casa. As duas pontas
da chave precisam ter o mesmo número de colunas.

### 3.6 Seleção de Colunas

- `selected_columns`: Lista de colunas a copiar da origem
- Colunas devem existir na base origem. Se a base foi lida de novo e não tem mais alguma, a
  atribuição falha e diz qual, pelo título.
- **Título das colunas copiadas:** é o da planilha de origem na hora da cópia, guardado com a
  atribuição (`fotografia`), junto do nome, do período e das linhas das duas bases. Reler ou excluir
  a base não o muda. Sem título na planilha, ou numa cópia antiga cuja base já foi relida ou
  excluída, aparece o nome interno.

#### Colunas sem título (`services/sem_titulo_na_atribuicao.py`)

O nome interno da coluna sem título (`col_2`) conta desde a coluna A da planilha: em outra planilha, pode
ser de outra coluna. A atribuição não pergunta: na dúvida, não copia nada e diz por quê, ao criar (409,
`SEM_TITULO`) e de novo ao rodar. "Mesmos títulos" quer dizer exatamente os mesmos, na mesma ordem. Coluna
com título não entra nestas regras, e a `ABS`, a `Inverter` e as cópias seguem a origem.

- **Na chave:** a chave não guarda de que base vieram as colunas. A sem título só serve se a base:
  - tem os mesmos títulos da base de uma regra de conciliação que usa a chave, com a coluna no mesmo lugar
    e com o mesmo nome interno; ou
  - tem os mesmos títulos de uma planilha em que alguém confirmou, em Nova conciliação, a coluna de mesmo
    nome interno (2.8.1).

  Uma chave que nenhuma regra usa e que ninguém confirmou é recusada. A saída é usar outra chave, ou dar
  um título à coluna na planilha, ler a base de novo e corrigir a chave.
- **Nas copiadas, a base de origem:** a coluna vale para a leitura em que foi escolhida. Trocada a base, ou
  lida de novo, a tela a desmarca e pede para conferir. Se a base é lida de novo entre criar e rodar, só
  roda se tem os mesmos títulos, com a coluna no mesmo lugar e com o mesmo nome interno.
- **Nas copiadas, a base de destino:** a cópia vai para a coluna de mesmo nome interno. Se o destino já tem
  uma, só copia se as duas planilhas têm os mesmos títulos, ou se foi uma atribuição que a criou.
  **Limite:** nesta, o app não confere se a de antes era a mesma coluna.
- Planilha sem título nenhum não prova nada para outra.

### 3.7 Atualização da Base Original

```typescript
update_original_base: boolean  // default: true
```

**Quando `true`:** Valores são copiados diretamente para a tabela da base destino.

O que foi gravado **continua na base** quando a atribuição é excluída: some só o resultado e o XLSX.
Ler a base de novo troca os dados dela pelos do arquivo, e o que foi copiado se perde.
A atribuição guarda qual era a leitura de cada base quando rodou (`bases.leituras`, que cresce a cada
leitura): se o número de hoje é outro, a cópia se perdeu. A de versão anterior não o tem, e compara a
hora da leitura com a da rodada. O app não afirma nem que a cópia se perdeu nem que continua lá quando
as duas são do mesmo segundo, quando a hora da rodada não está guardada (exportada e sem avisos), ou quando
uma leitura falhou da rodada em diante: ela pode ter trocado a tabela antes de falhar.

A versão anterior do app lê a base sem mudar `leituras` nem o número de linhas. Ao abrir, uma base que
trocou de tabela e tem uma leitura que esta versão não fez conta como lida de novo, e também a que tem
outro número de linhas. Todas são contadas a cada abertura, em segundo plano.

### 3.8 Tabela de Resultados

- Nome: `atribuicao_result_{runId}`
- Uma linha para cada linha do destino que achou par: a linha do destino, a da origem e a chave que
  casou; as colunas copiadas; e as chaves. As outras colunas do destino não entram.
- Na tela, as copiadas vêm primeiro, depois as chaves e, por fim, as três que dizem de que linha é.
- A tela conta as linhas a partir da 1, e o XLSX a partir da 0. Ela mostra a chave pelo nome que tinha
  quando a atribuição rodou.
- A busca olha o que a tela mostra, como ela escreve (`03/05/2024`, `1.034,00`) e como está guardado
  (`2024-05-03`, `1034`): as copiadas, inteiras ou em parte; as chaves; o nome da chave que casou; e, para
  um número inteiro, com ou sem ponto de milhar, a linha com exatamente esse número.
- Copiadas de mesmo título na planilha dizem também a letra da coluna: "Valor, coluna C". A coluna
  que o app criou não tem letra; a criada pela versão anterior, só quando é certo que não veio da planilha.
- Sem nenhum par, a cópia que grava ainda cria na base as colunas que ela não tinha, vazias. A tela diz quais.

### 3.9 Colunas Reservadas

Colunas que **NÃO** são sobrescritas durante atribuição:
- `id`
- `created_at`
- `updated_at`
- Colunas de resultado de conciliação

### 3.10 Colunas CHAVE_n

Para cada chave configurada, uma coluna `CHAVE_n` é criada contendo a chave normalizada da linha do destino.

### 3.11 Uso de Workers

| Volume de Matches | Estratégia |
|-------------------|------------|
| < 100 matches | Processamento síncrono |
| ≥ 100 matches | Worker pool paralelo |

### 3.12 Estados do Run

| Status | Descrição |
|--------|-----------|
| `CREATED` | Criada, ainda não iniciada |
| `PENDING` | Na fila |
| `RUNNING` | Em execução |
| `DONE` | Concluído com sucesso |
| `FAILED` | Falhou (erro em `erro`) |

Ao criar, a tela manda as colunas de cada chave como as mostrou. Se a chave mudou ou foi excluída desde
então, se uma das bases está sendo lida de novo, ou se a tabela de uma base já lida não tem mais uma
coluna escolhida, nada é criado (409, com `codigo`). Vale a tabela, e não a lista de colunas: a `ABS` de uma coluna de valor anterior sai da lista,
continua na tabela e serve de chave. A rodada usa as colunas com que foi criada: mudar a chave em Regras
vale a partir da próxima. Quem cria sem mandar as colunas usa as que a chave tiver na hora de rodar.
Se copia uma coluna sem título, a tela manda também quantas leituras a base de origem tinha
(`leiturasDaOrigem`): se o número mudou, nada é criado (3.6).

O pedido de criação pode levar um `identificador`: repetido, devolve a atribuição que já existe.

Só `CREATED` e `FAILED` podem ser iniciadas; pedir duas vezes roda uma. Na fila ou rodando, ela não
pode ser excluída.

---

## 4. Estorno

### 4.1 Conceito

Na Base A, "Estorno c/" cita o número do documento que a linha estorna.

### 4.2 Configuração

| Campo | Exemplo |
|-------|---------|
| `coluna_a` e `coluna_b` | "Estorno c/" e "Nº doc.", em qualquer ordem: a menos preenchida é a de estorno |
| `coluna_soma` | "Montante" |

`limite_zero` não é mais usado: o estorno precisa zerar no centavo.

### 4.3 Regra (`domain/estorno.py`)

Documentos ligados por citação formam um grupo. Em cada grupo:

1. se a soma inteira zera, todas as linhas são estorno;
2. senão, os pares que se citam e se anulam são estorno;
3. do que sobra, quem tem "Estorno c/" preenchido vira `Documentos estornados`; quem só foi
   citado segue para a conciliação.

### 4.4 Resultado

| Caso | Status | Grupo |
|------|--------|-------|
| Zerou | `01_Conciliado` | `Conciliado_Estorno` |
| Não zerou | `04_Não Avaliado` | `Documentos estornados`, com aviso |

---

## 5. Cancelamento

### 5.1 Conceito

Identificar registros na **Base B (fiscal)** marcados como cancelados, para exclusão da conciliação.

### 5.2 Configuração

```typescript
{
  coluna_indicador: string,      // Coluna que indica cancelamento
  valor_cancelado: string,       // Valor que indica cancelamento
  valor_nao_cancelado: string    // Valor que indica não-cancelamento
}
```

### 5.3 Regra de Identificação

Espaços e maiúsculas não importam, e `valor_cancelado` aceita vários valores separados por vírgula
(`S, Sim`). O app avisa quando aparece um indicador que não está na configuração, quando nenhuma
cancelada é encontrada e quando a conciliação roda sem essa regra.

### 5.4 Resultado

Registros cancelados recebem:
- `status = '04_Não Avaliado'`
- `grupo = 'NF Cancelada'`

---

## 6. Licenciamento

### 6.1 Status de Licença

| Status | Descrição |
|--------|-----------|
| `not_activated` | Licença não ativada (sem registro no banco) |
| `expired` | Licença expirada (`expires_at < now`) |
| `blocked_offline` | Bloqueado por validação offline expirada |
| `active` | Licença ativa e válida |

### 6.2 Validação Offline

```typescript
const OFFLINE_GRACE_DAYS = 37;  // dias permitidos após última validação online

// Regra
if (!lastSuccessOnlineValidation) → blocked_offline
if (now > lastSuccessOnlineValidation + 37 days) → blocked_offline
```

### 6.3 Fingerprint de Máquina

```typescript
fingerprint = sha256(`${hostname}|${platform}|${arch}|${cpuModel}`)
```

### 6.4 Ativação

```javascript
POST /api/license/activate
{
  "licenseKey": "XXXX-XXXX-XXXX-XXXX"
}
```

**Resposta do servidor de licenças deve conter:**
- `activation_token` ou `token` ou `activationToken`
- `expires_at` ou `expiresAt` ou `expires`

### 6.5 Período de Validação

```typescript
const DEFAULT_VALIDATION_DAYS = 30;  // intervalo entre validações online
```

---

## 7. Exportação

### 7.1 Arquivos (`engine/export_combined.py`)

Um ZIP com as planilhas escolhidas pelo usuário:

| Arquivo | Conteúdo | Cabeçalho | Linhas |
|---------|----------|-----------|--------|
| `Base_A.xlsx` | Base contábil | azul `#3C78D8` | `#E8F0FE` |
| `Base_B.xlsx` | Base fiscal | cinza `#78909C` | brancas |
| `Base_Comparativo.xlsx` | Base A sobre a Base B, com as colunas da A | azul | como na base de cada linha |

Depois das colunas da base vêm `Chave_01`, `Chave_02`…, `status`, `chave` e `grupo`. `chave` diz
qual chave casou a linha, `Estorno c/` ou `NULL`.

O Excel aceita 1.048.576 linhas por aba. Acima disso, o arquivo continua em `Resultado (2)`.

Cada conciliação grava o ZIP na própria pasta, `exports/{id}/nome.zip`, com o nome dela sem
acentos nem símbolos e com até 80 caracteres. Sem nome aproveitável, `conciliacao_{id}.zip`.
Excluir a conciliação apaga a pasta. Um ZIP gravado por versão anterior continua baixando de onde
está, e só é apagado se estiver dentro de `exports/` e nada mais apontar para ele. Arquivo aberto
em outro programa não impede a exclusão: fica no disco, e a resposta traz a contagem em
`failedFiles`.

### 7.2 Valores

- A coluna de valor, `ABS`, `Inverter` e as marcadas como monetárias são números, `#,##0.00`.
  Vazio vira 0,00; o que não é número sai com o texto original.
- **O contador usa duas colunas, e as duas saem sempre:**
  - **a de valor**, com o sinal original nas duas bases, para mostrar ao cliente que o material dele
    foi usado como veio;
  - **a `Inverter`**, para mostrar que zera. Na Base A é o valor; na Base B, o valor × −1 com
    "Inverter Sinal" desligado, e o original com ele ligado. Assim **a soma da `Inverter` no
    Comparativo é a diferença A − B**, e é zero no que conciliou. Uma devolução continua com o sinal
    contrário ao das outras notas.
- A `Inverter` exportada sai da coluna **conciliada**, e não da gravada na base: as duas só diferem com
  "Inverter Sinal" ligado, ou se a conciliação usou outra coluna que não a de valor da base (1.6.1).
  Uma conciliação feita antes de o app criar a coluna ganha uma no fim das colunas da base. Só com
  estorno ou só com cancelamento, ela sai como está na base.
- As demais colunas saem como texto, com datas em `dd/mm/aaaa` e `NULL` nos vazios. Nota e documento
  não perdem zeros, e um texto iniciado por `=` não vira fórmula.

### 7.3 Colunas do Comparativo

Cada coluna da Base A recebe a correspondente da B, nesta ordem de prioridade: a de valor e a
`Inverter` (7.2); as das chaves; `ABS`; o mapeamento do usuário; as de mesmo nome. Sem correspondência, sai
`NULL`, ou 0,00 nas numéricas.

---

## 8. Mapeamento e Configurações

### 8.1 Mapeamento de Colunas (`configs_mapeamento_bases`)

Define correspondência entre colunas de bases diferentes:

```typescript
{
  nome: string,
  base_contabil_id: number,
  base_fiscal_id: number,
  mapeamentos: [
    { coluna_contabil: string, coluna_fiscal: string },
    // ...
  ]
}
```

**Regras:**
- `base_contabil_id !== base_fiscal_id`
- Mapeamentos deve ter pelo menos um item válido
- Colunas devem existir nas respectivas bases

### 8.2 Definições de Chaves (`keys_definitions`)

```typescript
{
  nome: string,
  descricao?: string,
  base_tipo: 'CONTABIL' | 'FISCAL',
  base_subtipo: string,           // Nome de um subtipo; a API não confere se ele existe
  columns: string[]               // Lista de colunas que compõem a chave
}
```

**Validações:**
- Ao criar, `nome` e `columns` não podem ser vazios (400).
- `nome` pode se repetir, inclusive no mesmo tipo e subtipo. Quem identifica a chave é o id; a tela mostra o que
  distingue as de mesmo nome.
- `base_tipo` não muda enquanto um par ou uma regra de conciliação usa a chave (400).
- Não dá para excluir a que está em uso por um par, por uma regra ou por uma atribuição que ainda pode rodar (409).

### 8.2.1 Subtipos (`base_subtypes`)

O subtipo separa bases do mesmo tipo, como razão e balancete. Bases (`bases.subtype`) e chaves
(`keys_definitions.base_subtipo`) guardam o **nome** dele, e não o id.

- O nome é gravado sem espaço nas pontas e não pode ser vazio (400).
- Não há dois com o mesmo nome, sem diferença entre maiúsculas e minúsculas (409).
- **Renomear** troca o nome também nas bases e nas chaves que o usam, tudo ou nada. Vale quem tem o texto
  exatamente como estava gravado.
- **Excluir** não mexe nas bases nem nas chaves: elas continuam com o nome.
- A lista e a consulta de um trazem quantas `bases` e quantas `chaves` têm o nome dele.

### 8.3 Pares de Chaves (`keys_pairs`)

```typescript
{
  nome: string,
  contabil_key_id: number,   // Referência a keys_definitions (CONTABIL)
  fiscal_key_id: number,     // Referência a keys_definitions (FISCAL)
}
```

**Validações:**
- Os dois ids são obrigatórios ao criar, e cada chave precisa existir (400).
- `contabil_key_id` deve referenciar chave com `base_tipo = 'CONTABIL'`
- `fiscal_key_id` deve referenciar chave com `base_tipo = 'FISCAL'`
- `nome` e o par de ids podem se repetir, e o subtipo de um lado não é comparado com o do outro.
- Não dá para excluir o par em uso por uma regra ou por uma atribuição que ainda pode rodar (409). Ao excluir, vão
  junto as chaves dos lados que mais ninguém usa.

### 8.4 Configuração de Conciliação (`configs_conciliacao`)

```typescript
{
  nome: string,
  base_contabil_id: number,
  base_fiscal_id: number,
  keys: KeyItem[],                       // Referências a chaves centrais
  coluna_conciliacao_contabil: string,
  coluna_conciliacao_fiscal: string,
  inverter_sinal_fiscal?: boolean,       // default: false
  limite_diferenca_imaterial?: number    // default: 0
}
```

**Regras Deprecadas:**
- `chaves_contabil` e `chaves_fiscal` inline são **deprecados**
- Usar sistema de `keys` referenciando chaves centrais

### 8.5 Configuração de Estorno (`configs_estorno`)

```typescript
{
  base_id?: number,          // Opcional - pode ser determinado pelo contexto
  nome: string,
  coluna_a: string,          // Coluna de referência A
  coluna_b: string,          // Coluna de referência B
  coluna_soma: string,       // Coluna de valor para soma
  limite_zero?: number,      // Tolerância (default: 0)
  ativa?: boolean            // default: true; ver 8.7
}
```

### 8.6 Configuração de Cancelamento (`configs_cancelamento`)

```typescript
{
  base_id?: number,          // Opcional
  nome: string,
  coluna_indicador: string,  // Coluna que indica status
  valor_cancelado: string,   // Valor que indica cancelamento
  valor_nao_cancelado: string,
  ativa?: boolean            // default: true; ver 8.7
}
```

### 8.7 Regra inativa

Só as regras de estorno e de cancelamento têm `ativa`. Com `ativa = false`:

- A regra não é oferecida em Nova conciliação. Se todas as de um tipo estão inativas, a etapa não pode ser marcada.
- **Rodar de novo** uma conciliação que a usou deixa a regra de fora e diz isso na tela. Se só uma outra do mesmo
  tipo está ativa, ela entra no lugar.
- As conciliações já feitas não mudam, e a regra continua na lista de Regras, onde se ativa de novo.

Quem aplica isso é a tela. A API só confere o pedido que diz o que a tela mostrou (ver 2.8.1): sem isso, um que cita
uma regra inativa roda com ela.

### 8.8 Sugestão de regra

Em Nova conciliação, o app pode propor, a partir de duas bases, as chaves, a regra de conciliação e as
etapas de cancelamento e estorno, com a prova de cada parte (`services/sugestao_de_regra.py`,
`engine/cruzamento.py`, `engine/valores_da_regra.py`). Usa a mesma normalização e a mesma leitura de
valor da conciliação. Procurar não grava nada, e as colunas criadas pelo app (`ABS`, `Inverter` e as
cópias) ficam de fora.

#### Quando o convite aparece

Precisa de ao menos uma base lida marcada em cada lado. A busca só começa com o clique.

| Situação | O que aparece |
|----------|---------------|
| Não há regra de conciliação ativa | botão **Montar regra pelos dados** e, ao lado, "Criar regra de conciliação" |
| A escolhida não acha mais da metade das colunas dela nas bases | botão **Montar regra pelos dados** |
| Nos outros casos | link "Montar outra pelos dados" |

Havendo regra ativa, o convite só aparece com a etapa de conciliação marcada. Na conta da metade entram
só as colunas sem nome igual, lembrado ou reconhecido (2.8.1).

#### Qual base é usada

Com várias marcadas, a do período mais novo que existe nos dois lados (havendo duas dele, a importada
por último). Sem período em comum, a importada por último de cada lado, com o aviso de que podem ser de
meses diferentes. Base ainda não lida fica de fora, e o painel diz.

#### Coluna principal da chave

1. Comparam-se os valores distintos de cada par de colunas. Ficam de fora as de dinheiro (as marcadas e
   as que parecem) e as que, numa amostra das linhas, contêm o valor da linha, como
   `período_divisão_nota_valor`.
2. É candidato o par com ao menos 100 valores em comum e 50% do lado com menos valores. A ordem pesa a
   parte coberta e a quantidade em comum; no empate, a ordem da planilha. Sem candidato, não há
   proposta ("Nenhuma coluna liga estas duas bases. Crie a regra à mão.").
3. Coluna que junta outras, como `período_divisão_nota`, só é usada se não houver outro candidato. O
   mesmo vale para a que tem um valor em poucas linhas da amostra (prova fraca) e contém outra coluna
   que varia.
4. Fica a primeira ligação se ela se prova pelo valor: ao menos 10 notas batem, e são ao menos metade
   das que têm valor nos dois lados. Se não, entre as 5 primeiras, outra que se prove toma o lugar
   quando bate mais que o dobro, em notas e em parte. É o que afasta o número da linha.

#### Colunas que protegem a chave

São pares de colunas de poucos valores (até 200), como período e divisão, em que as duas bases
concordam numa amostra das notas em comum. Com todas as escolhidas juntas, em relação à principal
sozinha:

- ao menos 99% das notas em comum e 99% das linhas com par, de cada lado, continuam;
- quando o valor é claro, as notas em que ele bate não caem mais de 0,1%.

Entram no máximo três. A de período é testada antes; depois vêm as de mesmo título nas duas bases e as
de mais valores. Se os títulos são diferentes e a coluna não é de período, o par precisa concordar
também nas linhas e nas notas em que o valor não é o mais comum.

Coluna de data com dia nunca protege a chave, porque cada base pode lançar o mesmo documento em outro
dia. O período continua valendo: mês e ano, o primeiro dia de cada mês ou, com "período" no título, o
último dia de cada mês ou uma data só. Com ano de dois dígitos e ponto ou traço (`05.01.30`), só é data
com ao menos 10 valores diferentes, ou com "período" no título: um código de divisão tem a mesma forma.

A proposta diz quantas notas em comum pela principal ficam sem par com a chave inteira.

#### Coluna de valor e sinal

- Candidatas: as de dinheiro que não estão na chave, menos as que parecem alíquota (nada passa de
  R$ 1,00, ou até 20 valores diferentes, nenhum acima de 100, com 10 linhas ou mais para cada um).
- Para cada par, contam-se as notas em que a soma dos dois lados bate até R$ 1,00. Nota que soma zero
  num dos lados não conta. A contagem é de antes das etapas: inclui as notas que o cancelamento tira
  depois. Na base de demonstração, 2.441 na proposta são 2.424 conciliadas e 17 canceladas.
- **Clara** (vem preenchida): a primeira bate em ao menos metade das notas em comum, e a segunda em
  menos da metade do que a primeira.
- **Em dúvida** (todos os outros casos): nada vem marcado, e é preciso escolher para salvar. Aparecem
  até 5 opções, com a contagem de cada uma; colunas de conteúdo idêntico viram uma só. Se nenhuma bate,
  escolhem-se as duas colunas.
- Se a pessoa põe na chave uma coluna de dinheiro ou que contém o valor da linha, mesmo que só de um dos
  lados, o valor nunca é claro: as opções continuam à escolha, e o painel diz "A chave contém o valor:
  bater aqui não prova nada."
- "Inverter o sinal da fiscal" vem ligado quando mais notas batem com o sinal trocado.
- A regra salva aceita diferença de R$ 1,00.

#### Cancelamento e estorno

- **Cancelamento:** uma coluna da fiscal, que não seja de dinheiro nem tenha valor com vírgula. Fica a
  primeira que servir, nesta ordem:
  1. "canc" no título, 2 ou 3 valores, e um deles, só um, diz que é cancelada: `S`, `Sim`, `Cancelada`,
     `Cancelado`, também com `NF`, `NFe`, `Nota` ou `Nota fiscal` antes;
  2. qualquer título ("Situação da NF"), de 2 a 10 valores, e um deles, só um, é `Cancelada` ou
     semelhante;
  3. "anulad" no título, como no item 1;
  4. "canc" no título e 2 ou 3 valores, sem dizer qual é o de cancelada.

  Nos três primeiros vem marcado; no último, desmarcado, e quem marca escolhe o valor. Código sem
  palavra (`02`) numa coluna sem "canc" no título não é reconhecido. A prova diz quantas linhas saem da
  conta. Ao salvar, o "valor não cancelado" é o mais comum entre os outros.
- **Estorno:** colunas da contábil com "estorn" e com "doc" no título; havendo várias, o par com mais
  documentos provados. A prova exige que o documento citado exista na base e que a etapa anule as duas
  linhas (linha de valor zero não prova). No empate, comum no mês sem estorno, ficam as colunas com mais
  números distintos, primeiro a do documento: assim o texto do cabeçalho e a data do documento não
  passam na frente do número. Sem prova, vem desmarcado, com "Não há estornos nestas bases para
  confirmar".

#### O que a pessoa pode mudar

- As colunas da chave podem ser trocadas; as de proteção, também tiradas ou acrescentadas.
- A coluna de valor pode ser qualquer uma das duas bases, e o sinal pode ser ligado ou desligado.
- Cancelamento e estorno só se marcam ou desmarcam: as colunas deles se trocam depois, em Regras.
- Mudar a chave refaz as contagens. Escolher outro valor só as refaz se o par ainda não foi contado, ou
  se há estorno na proposta e a coluna da contábil é outra: a soma do estorno a segue. Até as contagens
  chegarem, não dá para salvar.

#### Espera, cancelamento e mensagens

- Uma busca por vez: uma nova cancela a anterior. Fechar o painel ou sair da tela cancela.
- Com trabalho nas filas (leitura, conciliação, exportação, atribuição ou cópia de coluna), a busca
  espera e diz "Esperando a conciliação em andamento terminar" ou "Esperando o trabalho em andamento
  terminar". Se um começa no meio, ela termina com "Uma conciliação começou..." ou "Outro trabalho
  começou..." (`services/buscas.py`).
- Em andamento, o painel diz a etapa: procurando a ligação, conferindo período e divisão, comparando os
  valores.
- Na falha, oferece "Procurar de novo". Se o mesmo pedido falha duas vezes seguidas, a busca seguinte
  recomeça sem a chave e o valor escolhidos.

#### Salvar e usar

- Cria as chaves, o par, a regra de conciliação e as etapas marcadas numa transação: tudo ou nada.
  Conciliar continua sendo outro clique.
- Chave com as mesmas colunas, na mesma ordem, e o mesmo tipo e subtipo é reaproveitada, assim como o
  par dessas chaves. As regras são sempre novas, comuns, editáveis em Regras.
- Se uma base foi excluída ou lida de novo depois da busca, ou está sendo lida, nada é criado (409,
  `BASE_MUDOU`), e a tela pede para procurar de novo. O mesmo se uma coluna escolhida não está mais na
  base (400, `COLUNA_SUMIU`).
- Em Nova conciliação, a etapa marcada no painel fica marcada com a regra nova; a desmarcada fica
  desmarcada; a que a proposta não traz fica como estava.

#### O que não é proposto

Mapeamento do Comparativo, regra com mais de uma chave, linha do cabeçalho, correção de uma regra que
já existe e marcação das colunas de dinheiro na base.

#### Constantes

| Constante | Valor | Onde |
|-----------|-------|------|
| `MIN_EM_COMUM` / `MIN_DO_MENOR` | 100 valores / 50% | `engine/cruzamento.py` |
| `MAX_PRINCIPAIS` | 5 ligações | `engine/cruzamento.py` |
| `MIN_BATIDAS` / `MIN_DA_PROVA` / `VEZES_A_PRIMEIRA` | 10 notas / 50% / 2 | `engine/cruzamento.py` |
| `AMOSTRA` | até 3.000 linhas | `engine/cruzamento.py` |
| `MAX_PROTECOES` / `MAX_VALORES` | 3 colunas / 200 valores | `engine/cruzamento.py` |
| `MIN_DE_DATAS_CURTAS` | 10 valores | `engine/cruzamento.py` |
| `MIN_MANTIDO` / `MAX_PERDA` | 99% / 0,1% | `engine/cruzamento.py` |
| `MIN_CLARO` / `MAX_DA_SEGUNDA` | 50% / 50% | `engine/valores_da_regra.py` |
| `MAX_OPCOES` / `DIFERENCA` | 5 opções / R$ 1,00 | `engine/valores_da_regra.py` |
| `MAX_ALIQUOTAS` / `MIN_LINHAS_POR_ALIQUOTA` / `MAIOR_ALIQUOTA` | 20 / 10 / 100 | `engine/valores_da_regra.py` |
| `_DIFERENCA_ACEITA` | R$ 1,00 | `services/sugestao_de_regra.py` |

---

## 9. Performance e Limites

### 9.0 Tempos medidos (app atual)

`python -m altool.tools.medir storage/ref` repete a medição. Máquina de desenvolvimento, 12 núcleos:

| Etapa | Antes | Agora |
|---|---|---|
| Importar 429 mil linhas × 73 colunas (`.xlsx`) | 44 s | 18 s |
| Conciliar 200 mil linhas | — | 1,6 s |
| Exportar o Comparativo (200 mil × 48) | 37 s | 5 s |
| Exportar as três planilhas (a Base B tem 160 colunas) | 176 s | 23 s |
| Conciliar 1,2 milhão de linhas (seis períodos por lado) | — | 32 s |
| Exportar 1,2 milhão de linhas, em duas abas | — | 24 s |

O `.xlsx` é escrito por `engine/xlsx_escrita.py`: o DuckDB monta o XML das linhas em lotes, e o
Python compacta e grava. O DuckDB trabalha com até 1 GB de memória e usa o disco além disso.

Juntar e ordenar milhões de linhas de uma vez não cabe nesse limite nem com o disco. Por isso o
resultado da conciliação é gravado um lado por vez, em partes de até 8 milhões de células
(`CELULAS_POR_PARTE`, em `engine/db.py`), na mesma ordem e com o mesmo conteúdo. Com 200 mil linhas por
lado, vai de uma vez só. A importação, a cópia e a união de bases
gravam as linhas na ordem em que leem, sem ordenar.

Se ainda assim faltar memória ou disco temporário, a operação falha com uma mensagem que pede para
fechar outros programas, liberar espaço no disco e, se continuar, dividir o arquivo. A tabela da
base e a do resultado não ficam pela metade.

As seções 9.1 em diante descrevem a v1.

### 9.1 Perfis de Hardware

| Perfil | RAM | CPUs | Características |
|--------|-----|------|-----------------|
| `low` | < 6GB | ≤ 2 | Modo conservador |
| `standard` | 6-10GB | 3-6 | Modo padrão (target: 8GB/i5) |
| `high` | > 10GB | > 6 | Modo performance |

### 9.2 Configurações por Perfil

#### Low Memory (< 6GB)
```typescript
{
    workers: { maxPoolSize: 2, minPoolSize: 1 },
    sqlite: { cachePages: -25000, mmapSize: 256MB },
    processing: { pageSize: 5000, batchSize: 2000 }
}
```

#### Standard (6-10GB)
```typescript
{
    workers: { maxPoolSize: 4, minPoolSize: 2 },
    sqlite: { cachePages: -50000, mmapSize: 512MB },
    processing: { pageSize: 10000, batchSize: 5000 }
}
```

#### High Performance (> 10GB)
```typescript
{
    workers: { maxPoolSize: 6, minPoolSize: 3 },
    sqlite: { cachePages: -100000, mmapSize: 1GB },
    processing: { pageSize: 20000, batchSize: 10000 }
}
```

### 9.3 Batch Sizes Dinâmicos (Baseado em RAM)

| RAM Total | Arrow Batch | XLSX Batch | Max Rows/Tx |
|-----------|-------------|------------|-------------|
| < 6 GB | 5.000 | 1.500 | 50.000 |
| 6-10 GB | 10.000 | 3.000 | 100.000 |
| > 10 GB | 20.000 | 5.000 | 200.000 |

### 9.4 Limites SQLite

| Limite | Valor | Uso |
|--------|-------|-----|
| `SQLITE_LIMIT_VARIABLE_NUMBER` | 999 | Máximo de variáveis em prepared statement |
| `SQLITE_LIMIT_COMPOUND_SELECT` | 500 | Máximo de SELECTs em UNION |
| Chunk Size (INSERT) | 50 | 50 rows × ~10 cols = 500 < 999 |
| Chunk Size (Query) | 500 | IDs por WHERE IN |

### 9.5 Limites de API

```typescript
DEFAULT_PAGE_SIZE = 20
MAX_PAGE_SIZE = 100
DEFAULT_RESULT_PAGE_SIZE = 50
```

### 9.4 Workers e Polling

| Worker | Intervalo Padrão | Configuração |
|--------|------------------|--------------|
| Conciliação | 5 segundos | `WORKER_POLL_SECONDS` |
| Ingestão | 5 segundos | `WORKER_POLL_SECONDS` |
| Derived Column | 3 segundos | `DERIVED_COLUMN_POLL_INTERVAL` |

### 9.5 Derived Column Processing

```typescript
FAST_MODE_THRESHOLD = 500000   // Usa UPDATE único abaixo deste limite
BATCH_SIZE = 50000             // Tamanho do batch para tabelas grandes
```

### 9.7 Light Tables (Otimização)

**Objetivo:** Reduzir I/O durante conciliação criando tabelas com apenas colunas necessárias.

```typescript
// Nome da tabela leve
base_{baseId}_light_{jobId}

// Colunas incluídas
- id (sempre)
- Colunas de chave
- Coluna de valor (se definida)
- created_at (se existir)
```

**Índices criados:**
1. Índice único em `id`
2. Índice composto nas colunas de chave
3. Índice na coluna de valor

### 9.8 Índices Automáticos

**Criados durante ingestão:**
- Índices nas colunas referenciadas em configurações de conciliação

**Criados durante pipeline:**
- Índices temporários nas colunas de JOIN
- Removidos após finalização do job

### 9.9 Índices Temporários

```typescript
// Criados para tabelas > TEMP_INDEX_THRESHOLD
const TEMP_INDEX_THRESHOLD = {
    low: 50000,
    standard: 100000,
    high: 150000
};
```

### 9.10 Limpeza e Manutenção

```typescript
// TTL para limpeza de resultados
CLEANUP_RESULTS_TTL_DAYS = 7   // dias após completion

// Endpoints de manutenção
POST /maintenance/cleanup          // Limpeza completa
POST /maintenance/cleanup/storage  // Apenas arquivos
POST /maintenance/cleanup/results  // Apenas resultados antigos
```

### 9.10 Limites de Memória para Arquivos

```typescript
MAX_SIZE_FOR_BUFFER = 2 GB   // Limite para leitura em buffer único
```

**Nota:** Arquivos maiores que 2GB requerem streaming ou processamento especial.

---

## Apêndice: Constantes Importantes

### Status de Jobs

```typescript
type JobStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
type IngestJobStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
type AtribuicaoRunStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
```

### Status de Conciliação

```typescript
const STATUS_CONCILIADO = '01_Conciliado';
const STATUS_FOUND_DIFF = '02_Encontrado c/Diferença';
const STATUS_NOT_FOUND = '03_Não Encontrado';
const STATUS_NAO_AVALIADO = '04_Não Avaliado';
```

### Grupos de Marcação

```typescript
const GROUP_ESTORNO = 'Conciliado_Estorno';
const GROUP_NF_CANCELADA = 'NF Cancelada';
const GROUP_DOC_ESTORNADOS = 'Documentos estornados';
```

### Colunas Ignoradas em Normalização

```typescript
const IGNORED_COLUMNS = ['id', 'created_at', 'updated_at'];
```

### Colunas Excluídas de Exportação de Atribuição

```typescript
const EXCLUDE_COLS = ['dest_row_id', 'orig_row_id', 'created_at', 'updated_at'];
```

---

## Variáveis de Ambiente

| Variável | Padrão | Descrição |
|----------|--------|-----------|
| `WORKER_POLL_SECONDS` | 5 | Intervalo de polling dos workers |
| `API_DEFAULT_PAGE_SIZE` | 20 | Tamanho padrão de página |
| `API_MAX_PAGE_SIZE` | 100 | Tamanho máximo de página |
| `API_RESULT_PAGE_SIZE` | 50 | Tamanho padrão para resultados |
| `EXPORT_CHUNK_SIZE` | dinâmico | Chunk de exportação |
| `EXPORT_ZIP_COMPRESSION_LEVEL` | 6 | Nível de compressão ZIP |
| `EXPORT_TEMP_INDEX_THRESHOLD` | dinâmico | Limiar para índices temp |
| `EXPORT_PARALLEL_BASES` | true | Exportação paralela |
| `DERIVED_COLUMN_POLL_INTERVAL` | 3000 | Polling derived column (ms) |
| `DERIVED_COLUMN_FAST_THRESHOLD` | 500000 | Limite para modo fast |
| `DERIVED_COLUMN_BATCH_SIZE` | 50000 | Batch size |
| `DERIVED_COLUMN_DEBUG` | false | Debug mode |
| `CLEANUP_RESULTS_TTL_DAYS` | 7 | TTL para cleanup |
| `LICENSE_API_BASE_URL` | - | URL do servidor de licenças |
| `LICENSE_API_SECRET` | - | API key do servidor |
| `NODE_ENV` | development | Ambiente de execução |

---

## Formatos de Arquivo Suportados

Ver a seção 1.1.

---

## Changelog

| Data | Versão | Descrição |
|------|--------|-----------|
| 01/02/2026 | 1.0 | Versão inicial extraída do código-fonte |
| 23/12/2026 | 1.1 | Valores, chaves, três passadas, estorno e cancelamento conforme o contador |
| 23/12/2026 | 1.2 | Exportação: números, sinal da Base B, coluna chave e limite de linhas |
| 24/12/2026 | 1.3 | Subtipos: nome único, e renomear leva junto bases e chaves |
| 24/12/2026 | 1.4 | Regra inativa; chaves e pares: nomes podem se repetir |
| 25/12/2026 | 1.5 | Exportação: a coluna de valor mantém o sinal original, e a `Inverter` é a que zera |
| 25/12/2026 | 1.6 | Colunas que mudaram de nome: confirmação, memória na chave e na regra, e cópias criadas ao rodar (1.6.1, 1.7 e 2.8.1) |
| 25/12/2026 | 1.7 | Quais regras servem para as bases marcadas (2.8.1) |
| 25/12/2026 | 1.8 | A base de que sugerir copiar o formato, a de mesmo nome, fora o mês, primeiro; a coluna sem título só recebe a marca entre planilhas de mesmos títulos (1.6.1 e 1.7) |
| 25/12/2026 | 1.9 | Atribuição: a coluna sem título só é usada quando é certo que é a escolhida (3.6) |
| 26/12/2026 | 2.0 | Sugestão de regra: o app propõe chave, valor, cancelamento e estorno a partir das duas bases (8.8) |
| 30/12/2026 | 2.1 | Sugestão de regra: cancelamento também pelo valor "Cancelada", e o estorno prefere o número do documento (8.8) |

---

*Documento gerado automaticamente a partir da análise do código-fonte do AL-Tool API.*
