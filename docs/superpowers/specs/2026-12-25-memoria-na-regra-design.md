# Memória na regra: aproveitar o mês anterior

Data: 25/12/2026. Situação: aprovado pelo usuário em 25/12/2026. Plano: `docs/superpowers/plans/2026-12-25-memoria-na-regra.md`.

O repositório é público. Os nomes de base e de coluna dos exemplos são inventados.

## 1. Intenção

Quem concilia todo mês quer importar os dois arquivos novos e conciliar com as regras do mês passado. Hoje
isso só funciona se as colunas tiverem exatamente o mesmo nome. A regra guarda o nome interno, em que cada
letra acentuada, espaço ou sinal vira `_`: "Período" é `per_odo` e "Periodo" é `periodo`. **Um acento a mais
no arquivo já impede a conciliação**, e a única saída é editar a regra, que então deixa de servir ao mês
antigo.

Medido com uma regra real de um mês sobre os arquivos de outro, com layout diferente:

| As 11 colunas da regra | Quantas |
|---|---|
| Nome igual, funciona hoje | 4 |
| Só muda acento, espaço ou pontuação | 5 |
| Nome diferente | 2, sendo uma a coluna de valor da fiscal |

É um par de meses só. Serve para mostrar os dois tipos de mudança, não com que frequência acontecem.

A ideia: a regra lembra os outros nomes que cada coluna dela já teve. O app reconhece o que dá para
reconhecer, pergunta o resto uma vez e não pergunta de novo.

## 2. Metas, não-metas e anti-metas

**Metas**

1. Com o mesmo layout do mês passado, nenhuma pergunta e nenhum clique a mais que hoje.
2. Com layout novo, resolver tudo em Nova conciliação, sem abrir nem alterar a regra.
3. O que foi confirmado uma vez vale nos meses seguintes, e os meses antigos continuam rodando.
4. Com várias regras, a que vem escolhida é a que serve para as bases marcadas.
5. Dá para ver e desfazer o que o app lembrou.

**Não-metas**

- Cadastro de clientes. Pode vir depois, sem desfazer nada daqui.
- IA. O Qwen poderia, mais tarde, ordenar as sugestões que sobram.
- Diagnóstico das diferenças e registro das explicações do contador.
- Atribuições: a cópia de colunas continua pedindo o nome exato.
- Descobrir sozinho em que linha está o cabeçalho.
- Juntar no mesmo lado bases que chamam a mesma coluna de nomes diferentes. Hoje isso já não roda; continua não
  rodando, com uma mensagem que explica (seção 7).

**Anti-metas: seria um fracasso mesmo funcionando se**

- uma comparação usasse uma coluna que ninguém confirmou para aquele layout;
- a coluna de valor fosse trocada pela errada porque o app sugeriu e a pessoa só clicou;
- uma conciliação já feita mudasse, ou deixasse de abrir ou exportar;
- a pessoa tivesse de responder a mesma pergunta todo mês.

## 3. Restrições

- O motor não muda. A tradução dos nomes acontece antes dele, na montagem da fotografia.
- A fotografia continua sendo a única fonte do export e da busca.
- Voltar para a versão anterior do app continua possível: só entram duas tabelas novas, e as regras não são
  reescritas.
- O app roda sem internet.
- Começar da `origin/master`, que já tem o redesign (PR #27) e a correção de memória (PR #28).
- A CI roda `ruff`, `pytest`, `eslint` e o build do front.

## 4. Caminhos considerados

| Caminho | Ganha | Perde |
|---|---|---|
| **A. Memória na regra** (escolhido) | Resolve as colunas renomeadas; quase nada novo para aprender | Com dois clientes de layout igual, não sabe qual é qual e sugere a última regra usada |
| B. Cadastro de clientes | Regras, formatos e histórico juntos, bom para muitos clientes no mesmo computador | Mais um cadastro, classificar o que já existe, e ainda precisaria da memória da A |
| C. Botão "Repetir mês" | O mais rápido de fazer | Não aprende: pararia nas mesmas 7 colunas |

O usuário escolheu a A em 25/12/2026.

## 5. Como o app encontra cada coluna

Para cada base marcada e cada coluna que as regras escolhidas usam naquele lado, nesta ordem:

| Situação | Quando | O que acontece |
|---|---|---|
| **igual** | O nome interno da regra existe na base, como hoje, e a coluna tem título na regra. A sem título: tabela abaixo | Usa, sem dizer nada |
| **lembrada** | Um nome foi confirmado para um layout parecido com o desta base | Usa. A tela mostra numa linha recolhida |
| **reconhecida** | Uma única coluna tem o mesmo título, sem contar acento, maiúscula, espaço e pontuação; ou um nome confirmado em outro layout existe aqui | Vem preenchida e **espera a confirmação** |
| **escolher** | Nenhuma das anteriores | Campo vazio, com sugestões. Espera a escolha |

**Só entram na comparação colunas iguais ou confirmadas.** Reconhecida sem confirmação é, para o servidor, coluna
que falta: a resposta é a de hoje (400 com `faltas`). A exceção é o mapeamento, explicado abaixo.

**Layout** é a lista de títulos da planilha, sem as colunas criadas pelo app. Dois layouts são parecidos quando
têm em comum pelo menos 80% dos títulos do maior deles, pela comparação de hoje das marcas de dinheiro (espaços
nas pontas e maiúsculas não contam; acento conta). É o que impede um nome confirmado para um cliente de entrar
calado na planilha de outro, onde "Valor" pode ser outra coisa. Uma coluna a mais ou a menos no mês seguinte não
faz o app perguntar de novo. Nos dois meses medidos, de layouts diferentes, a contábil tem no máximo 76% em comum e a
fiscal, menos de 10%. O 80% separa os dois, mas por pouco na contábil; falta conferir com dois meses de mesmo layout.

**Coluna sem título na regra.** O nome interno dela (`col_2`) conta desde a coluna A da planilha: existir na base
do mês não prova nada. Nesta ordem:

| Nesta base | Situação |
|---|---|
| Um nome foi confirmado para exatamente os mesmos títulos (pelo lugar) | **lembrada**; se é a de mesmo nome, **igual** |
| Os títulos são exatamente os da base da regra | a do mesmo lugar: **igual** com o mesmo nome, **reconhecida** com outro |
| Outros títulos, e o nome da regra existe | **reconhecida** com ela; **escolher**, com as duas no topo, se um título confirmado aponta para outra |
| Outros títulos, e o nome não existe | como as outras colunas |
| A base da regra foi excluída, e nada foi confirmado | **igual** se o nome existe: não há com que comparar |

As derivadas seguem a origem. No mapeamento, onde não se pergunta, a que só o nome reconhece fica de fora, com o
aviso `MAPEAMENTO_PARCIAL`. Na tela, a coluna sem título é dita pela letra: "Sem título, coluna C". Se há uma por
conferir, o título do painel é "1 coluna para conferir nesta base", e a linha dela diz "Na regra, esta coluna não tem
título. Confira se nesta base ela é a coluna C da planilha." ou, sem nenhuma preenchida, "Escolha a certa pela letra
dela na planilha.". Depois de confirmada, ela não aparece em "já conferidas": desfaz-se em Regras, com **Remover**.

**Lembrada**, em detalhe:

- o título confirmado precisa existir na base uma vez só, igual inclusive nos acentos e sinais: "Valor R%" não
  entra no lugar de "Valor R$";
- título vazio ou repetido só vale em layout idêntico, pelo lugar da coluna na lista de títulos; nos outros
  casos, *escolher*. O nome interno não serve: o da coluna sem título (`col_2`) conta desde a coluna A, e num mês
  em que a tabela começa em outra coluna ele é o de outra, também sem título;
- se vários layouts parecidos dão respostas diferentes, vale o mais parecido. No empate, *escolher*, com elas no
  topo.

**Reconhecida**, em detalhe:

- `dobrar` tira acentos, põe em minúsculas e deixa só letras, números e `%`. Título vazio não é comparado;
- o título da coluna da regra é o da base da regra. Se ela foi excluída, o que as outras bases dão a esse nome
  interno, se for um só (como `atribuicoes._titulo`). Sem nenhum, o próprio nome interno;
- mais de uma coluna possível: *escolher*, com elas no topo.

**Uma coluna para dois papéis.** A mesma coluna da base pode servir a papéis diferentes, como hoje: valor da
conciliação e soma do estorno, por exemplo. Só não pode ocupar dois lugares da mesma chave, nem dois dos três
campos do mesmo estorno. Reconhecidas assim, as duas caem em *escolher*; na confirmação, o app recusa e diz qual
já está em uso.

**`ABS`, `Inverter` e as cópias dos botões.** Se a regra usa uma derivada, quem é procurada é a coluna de origem,
e o painel mostra a origem. Achada, vale a derivada de mesmo efeito, nesta ordem:

1. a que já existe na base;
2. a que `garantir` vai criar, se é a de valor e a base ainda não tem coluna de valor, como hoje;
3. uma criada ao começar a rodada por `criar_manual`, que é o botão de hoje, com o nome que ele devolver;
4. para `inverter_a_x`, da Base A, que mantém o sinal: a própria coluna de origem, que tem o mesmo valor. Nunca
   `inverter_x`, que na Base A troca o sinal.

Assim, origem confirmada nunca termina em recusa, mesmo que a base tenha outra coluna de valor. O tipo da derivada
vem de `base_columns` na base da regra (`derivada`, `do_app`); se ela foi excluída, do prefixo do nome.

**Mapeamento.** Não muda situação, grupo nem valor de nota: só diz quais colunas ficam lado a lado no Comparativo e
no painel da nota. Por isso não entra no painel de confirmação e nunca impede de conciliar. Coluna reconhecida é
usada direto e aparece nos detalhes da rodada; a que não é achada fica no aviso `MAPEAMENTO_PARCIAL`, como hoje.

**Sugestões**, até 5, em *escolher*:

1. primeiro as que passam no teste do papel. Coluna de valor ou soma do estorno: parece dinheiro
   (`colunas_valor.sugerir`). Indicador de cancelamento: contém o valor de cancelada ou de válida da regra.
   Chave: sem teste;
2. entre elas, primeiro as que são abreviação uma da outra: mesma primeira letra, e as letras do título curto
   aparecem na ordem dentro do longo ("VL_ICMS_ST" e "Valor do ICMS ST");
3. depois, pela semelhança do texto.

Cada sugestão mostra até 3 valores de exemplo da base. O campo também oferece todas as outras colunas.

Nos cabeçalhos reais, os itens 2 e 3 puseram a coluna certa em primeiro nos dois casos que sobraram. Uma medição
anterior, só com semelhança e conteúdo, tinha posto em primeiro, para o valor, a base de cálculo, que é errada. Em
outras colunas dos mesmos arquivos a ordem ainda erra. Por isso **nenhuma sugestão vem marcada**.

## 6. O que fica guardado

Duas tabelas novas no SQLite, criadas em `_SCHEMA`:

```sql
CREATE TABLE IF NOT EXISTS layouts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lado TEXT NOT NULL,        -- 'a' ou 'b'
    titulos TEXT NOT NULL,     -- JSON, na ordem da planilha, sem as colunas do app
    UNIQUE (lado, titulos)
);
CREATE TABLE IF NOT EXISTS nomes_de_coluna (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dono TEXT NOT NULL,        -- 'chave', 'conciliacao', 'estorno' ou 'cancelamento'
    dono_id INTEGER NOT NULL,
    lado TEXT NOT NULL,
    coluna TEXT NOT NULL,      -- o nome interno que está na regra; de derivada, o da origem
    layout_id INTEGER NOT NULL,
    titulo TEXT NOT NULL,      -- o título na planilha; vazio se ela não tem
    posicao INTEGER NOT NULL,  -- o lugar dela em `layouts.titulos`, a partir de zero
    nome TEXT NOT NULL,        -- o nome interno na base confirmada, só para ler
    dinheiro INTEGER NOT NULL DEFAULT 0,
    visto_em TEXT,             -- para ler: "Livro de Entradas, 02/2030"
    created_at TEXT DEFAULT (datetime('now')),
    UNIQUE (dono, dono_id, lado, coluna, layout_id)
)
```

- **Dono** é quem guarda a coluna: a chave (`keys_definitions`), ou a regra de conciliação (valor, e as colunas
  de regra antiga sem chave cadastrada), de estorno ou de cancelamento. Uma chave usada por várias regras leva os
  nomes para todas.
- **Uma confirmação vale para todos os donos da rodada** que usam aquela coluna naquele lado. Ao procurar,
  juntam-se os nomes de todos eles.
- **Confirmar de novo no mesmo layout troca a resposta.** As de outros layouts ficam: um mês antigo não volta a
  perguntar.
- **Dinheiro:** guarda se a coluna da regra era dinheiro na base da regra. Ao começar cada rodada, junto com
  `garantir`, o app marca como dinheiro, na base, as colunas lembradas que têm essa anotação. Sem isso, a chave
  compararia certo no mês da confirmação e como texto no seguinte, ou depois de "Ler de novo", que refaz as marcas.
- **Regra editada:** ao salvar, saem os nomes de colunas que o dono não usa mais. **Dono excluído:** saem todos,
  na mesma transação, inclusive quando excluir um par apaga as chaves dele. Layout sem nenhum nome sai junto.
- "Apagar bases e conciliações" mantém os nomes, como mantém regras e chaves.

## 7. Na hora de rodar

- A fotografia sai com os nomes da base no lugar dos da regra, em `chaves`, `valor_a`, `valor_b`, `estorno`,
  `cancelamento` e `mapeamentos`. O motor, o export e a busca não percebem.
- **Várias bases no lado:** valem os nomes traduzidos, desde que cada coluna da regra tenha o mesmo nome interno em
  todas elas. Se não tiver, o app não junta: "Estas bases chamam a mesma coluna de nomes diferentes: Período e
  Competência. Concilie uma de cada vez". Juntar layouts diferentes exigiria alinhar também `ABS`, `Inverter` e as
  marcas de dinheiro no ZIP; fica para quando alguém precisar.
- `colunas_valor.garantir` e `previstas` recebem a coluna já traduzida.
- Ao começar, com a trava, nesta ordem: `garantir`, derivadas que faltam, marcas de dinheiro, fotografia.
- A fotografia ganha `nomes`: `[{lado, coluna, titulo, usada, tituloUsada}]`, só com o que foi trocado, inclusive
  no mapeamento. Fotografia sem `nomes` é de antes, e nada foi trocado.
- A tradução é refeita quando a rodada começa, como já acontece com a regra. Se um nome foi removido com ela na
  fila, ela falha com a mensagem de coluna ausente.
- Base ainda sendo lida não é conferida ao criar, como hoje. Se o layout mudou, a rodada falha com essa mesma
  mensagem, e "Rodar de novo" abre a tela com o painel.

## 8. Telas

### 8.1 Nova conciliação: o painel dos nomes

Aparece embaixo da base, no lado dela, assim que bases e regras estão escolhidas, sem esperar o **Conciliar**:

```
☑ Livro de Entradas, 02/2030
  5 colunas mudaram de nome nesta base

  Periodo      Período
  Divisao      Divisão
  NumeroNF     Número NF

  VL_ICMS_ST   [ Escolha a coluna de valor   ▾]
               Valor do ICMS ST     120,50; 0,00; 87,10
               Base do ICMS ST      980,00; 0,00; 610,00

  SIT_NF       [ Escolha a coluna            ▾]

  [Usar e lembrar]     Corrigir a regra
```

- As sugestões e os exemplos ficam dentro do campo, que abre com elas no topo. O desenho acima mostra o de
  valor aberto.
- **Reconhecida** também pode ser trocada.
- **Usar e lembrar** grava tudo daquela base de uma vez e só funciona com todos os campos preenchidos. Depois o
  painel vira uma linha: "5 colunas com outro nome, já conferidas", com **Ver**. Ali cada uma tem **Trocar**, para
  corrigir uma confirmação errada sem sair da tela. Nos meses seguintes aparece só essa linha.
- **Conciliar** com algo por conferir não envia: o foco vai para o painel, como nos outros problemas da tela.
- Duas bases do mesmo lado com a mesma mudança aparecem num painel só, com os nomes das duas.
- **Corrigir a regra** é o caminho de hoje, para quando a coluna deixou de existir.
- Se a coluna da regra é dinheiro na base da regra, a linha diz "dinheiro": a escolhida também será (seção 6).

### 8.2 Nova conciliação: a regra que serve

Hoje, com várias regras, vem a da última conciliação que terminou, seja de que cliente for. Passa a ser, em
cada tipo (conciliação, estorno e cancelamento):

1. a que a pessoa escolheu, ou a da conciliação que está sendo repetida;
2. a única ativa;
3. entre as que acham **todas** as colunas nas bases marcadas (iguais, lembradas ou reconhecidas): a da última
   conciliação ou, se ela não está entre elas, a usada mais recentemente;
4. se nenhuma acha todas, a da última conciliação, como hoje.

A escolha acompanha as bases marcadas até a pessoa mexer naquela regra. Quando a escolhida não é a da última
conciliação, uma linha explica: "Todas as colunas desta regra existem nestas bases". O mapeamento e as etapas
marcadas seguem como hoje.

### 8.3 O formato da base parecida

A marca de dinheiro muda como as chaves comparam e hoje depende de a pessoa lembrar de "Copiar formato de". O
redesign decidiu não escolher a referência sozinho, porque ela muda a coluna de valor. Isso fica: o app
**sugere**, e a pessoa clica.

- **Quando:** base lida e sem referência, e copiar o formato da parecida marcaria ao menos uma coluna que aqui está
  sem marca. Marcas que já existem, como a da coluna de valor, não escondem a sugestão.
- **Parecida:** do mesmo lado e do mesmo subtipo, se houver, com layout parecido (seção 5). As de mesmo nome
  vêm primeiro (sem contar acento, maiúscula, espaço, pontuação nem o período da própria base, que o nome do
  arquivo costuma trazer; vazio não é igual a nenhum), porque dois
  clientes podem ter o mesmo layout. Depois, vale a de período mais novo; no empate, a importada por último.
- **Onde:** na tela da base e embaixo dela em Nova conciliação: "Tem as mesmas colunas de Livro de Entradas,
  01/2030. **Usar o formato dela**".
- **O que faz:** o mesmo que "Usar formato de outra base" faz hoje: guarda a referência e copia as marcas de
  dinheiro. Não mexe na coluna de valor.

### 8.4 Regras: outros nomes

Na regra e na chave abertas, sob cada coluna que tem nomes lembrados: "Também aceita Período, como em Livro de
Entradas, 02/2030", com **Remover**. Remover tira esse nome dessa coluna em todas as regras e chaves que o têm, e a
linha diz quais: tirar só de uma não mudaria nada, porque as outras ainda o lembrariam. Vale na hora, sem
confirmação: na próxima vez, o app pergunta de novo. Não dá para acrescentar à mão; os nomes vêm das confirmações.

### 8.5 Detalhes da rodada

Um item novo, **Colunas com outro nome**, quando houver: "Período no lugar de Periodo, em Livro de Entradas,
02/2030". Vem de `fotografia.nomes` e inclui as do mapeamento.

## 9. API

| Chamada | O que faz |
|---|---|
| `POST /conciliacoes/nomes/conferir` | Recebe etapas, regras e bases como a criação. Devolve, por base, as colunas que não são *iguais*, e o motivo quando as bases de um lado não podem ser juntadas. Não grava nada |
| `POST /conciliacoes/nomes` | O mesmo corpo, mais `mostrado` e `confirmadas: [{baseId, coluna, usar}]`. Confere, grava e devolve a nova conferência |
| `GET /conciliacoes/regras-que-servem?a=1&b=2` | Por tipo, os ids das regras ativas que acham todas as colunas, da usada mais recentemente à mais antiga |
| `DELETE /nomes-de-coluna/{id}` | Esquece o nome, em todos os donos que o têm para a mesma coluna |
| `GET /bases/{id}/parecida` | A base cujo formato sugerir, ou nulo |

Resposta de `conferir`:

```json
{"bases": [{
  "lado": "b", "baseId": 12, "base": "Livro de Entradas, 02/2030",
  "colunas": [
    {"coluna": "periodo", "titulo": "Periodo", "papel": "chave", "dinheiro": false,
     "situacao": "reconhecida", "usar": "per_odo", "tituloUsar": "Período", "sugestoes": []},
    {"coluna": "vl_icms_st", "titulo": "VL_ICMS_ST", "papel": "valor", "dinheiro": true,
     "situacao": "escolher", "usar": null, "tituloUsar": null,
     "sugestoes": [{"coluna": "valor_do_icms_st", "titulo": "Valor do ICMS ST",
                    "exemplos": ["120,50", "0,00", "87,10"]}]}]
}], "impedimentos": []}
```

- `POST /conciliacoes/nomes` usa `tela_atrasada.conferir`: se a regra ou a base mudou em outra janela, responde
  409 e não grava. Coluna que não existe, que a regra não usa ou que já ocupa outro lugar da mesma chave ou estorno: 400,
  com a frase.
- As leituras usam `DuckDBStore.ler`, para não esperar uma conciliação em curso. `colunas_valor.sugerir` usa
  `use` hoje e precisa de uma variante.
- `conferir` só abre o DuckDB quando há coluna em *escolher*. Meta: até 1 segundo na maior base real. Medido
  nela, com 429 mil linhas: 0,3 a 0,4 segundo, depois que as sugestões passaram a ler uma amostra.
- As regras e as chaves passam a devolver `outrosNomes: [{id, lado, coluna, titulo, vistoEm, tambemEm}]`. O campo
  não entra na comparação de `tela_atrasada`.

## 10. Onde entra no código

| Parte | Papel |
|---|---|
| `domain/nomes_de_coluna.py` (novo) | `dobrar`, layouts parecidos, a situação de cada coluna e a ordem das sugestões. Sem banco, fácil de testar |
| `services/nomes_de_coluna.py` (novo) | Ler, gravar e esquecer nomes; conferir; regras que servem |
| `services/fotografia.py` | Traduz os nomes ao montar; grava `nomes` |
| `services/verificacao.py` | `_usos` passa a dizer também o papel e o dono de cada coluna |
| `services/conciliacoes.py` | `_conferir_colunas` e `process` usam a tradução; `process` cria as derivadas e marca o dinheiro |
| `services/configs.py`, `services/keys.py` | Limpam os nomes ao salvar e ao excluir; devolvem `outrosNomes` |
| `pages/conciliacoes` | Painel dos nomes (no lugar de `ColunasQueFaltam`, que fica para a recusa ao criar) e `escolhaInicial` |
| `pages/regras`, `pages/bases`, `pages/resultado/PainelRodada` | Outros nomes, sugestão de formato, detalhe da rodada |
| `docs/regras-de-negocio.md` | Seções 1.6.1, 1.7 e 2.8.1 |

Três entregas, cada uma útil sozinha, nesta ordem: **(1)** memória, tradução e painel, com 8.1, 8.4 e 8.5;
**(2)** a regra que serve, 8.2; **(3)** o formato da base parecida, 8.3.

## 11. Como saber que ficou certo

1. **Mesmo resultado com outros nomes.** Uma base de teste conciliada, e a mesma com os cabeçalhos trocados e
   confirmados, dão as mesmas notas, situações, grupos, valores e somas, e o mesmo ZIP, fora os cabeçalhos. Vale
   com estorno, cancelamento, mapeamento, `ABS`, `Inverter` e as cópias dos botões, nos dois lados.
2. **Nada sem confirmação.** Criar pela API com coluna só reconhecida devolve 400.
3. **Não pergunta duas vezes.** Uma segunda base com o layout novo, e outra com uma coluna a mais, não têm nada a
   conferir; a do layout antigo também não. O mesmo com três layouts alternados.
4. **O segundo mês é igual ao primeiro.** Chave com coluna de dinheiro renomeada compara como número no mês da
   confirmação, no seguinte e depois de "Ler de novo".
5. **Outro layout não herda calado.** "Valor" confirmado num layout, e uma base bem diferente que também tem
   "Valor": o app pergunta. "Valor R$" confirmado, e a base só tem "Valor R%": o app pergunta.
6. **Os outros casos da seção 5**, um teste para cada: título repetido, duas colunas da mesma chave na mesma da
   base, base com outra coluna de valor, base da regra excluída.
7. **Desfazer funciona.** Depois de Remover ou de Trocar, a conferência seguinte mostra a mudança, mesmo com o nome
   guardado numa chave e num estorno.
8. **O que já existe não muda:** a suíte atual e a conferência com o gabarito do contador continuam iguais.
9. **Nos arquivos reais**, fora do repositório: das 11 colunas, 4 iguais, 5 reconhecidas e 2 a escolher, com a
   certa entre as 3 primeiras; depois de confirmar, nenhuma pergunta. Layouts do mesmo cliente acima de 80%, e de
   meses com layout diferente, abaixo.

## 12. Decisões

**Do usuário:** o caminho A; aprovar este documento antes de qualquer código.

**Minhas, para o usuário conferir:**

1. As colunas a escolher vêm **vazias**. No primeiro esboço vinham preenchidas com a sugestão. Custa um clique a
   mais por coluna, uma vez por layout, e evita confirmar o valor errado sem ler.
2. Num layout bem diferente do confirmado, o app mostra e pergunta, em vez de usar sozinho o nome lembrado.
3. Juntar no mesmo lado bases que chamam a mesma coluna de nomes diferentes fica de fora por enquanto.
4. Atribuições ficam de fora por enquanto.
5. O formato da base parecida é sugerido, nunca aplicado sozinho.
6. Coluna lembrada que era dinheiro é marcada como dinheiro em toda rodada, mesmo que alguém tire a marca na base.
   Para não marcar, remove-se o nome.
7. O app cria sozinho a cópia sem sinal ou com sinal trocado que a regra usa, se a coluna de origem está na base.
   Hoje é preciso clicar no botão a cada mês.
8. O mapeamento não pede confirmação, porque só afeta o que aparece lado a lado.

**De quem for construir:** nomes de componentes e funções, a forma exata do campo com sugestões dentro do que o
redesign já usa, e como juntar as consultas para `conferir` ficar rápido.
