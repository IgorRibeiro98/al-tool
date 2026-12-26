# Sugestão de regra: o app monta a regra a partir dos dados

Data: 26/12/2026. Situação: aprovado pelo usuário em 26/12/2026. Plano: `docs/superpowers/plans/2026-12-26-sugestao-de-regra.md`.

O repositório é público. Os nomes de base e de coluna dos exemplos são inventados; as contagens foram medidas em dois meses reais.

## 1. Intenção

No primeiro mês de um cliente, ou com uma planilha de formato novo, montar as chaves e a regra é o que mais toma tempo. Hoje é preciso criar uma chave de cada lado, ligá-las, criar a regra com as colunas de valor e, à parte, as regras de estorno e de cancelamento. Para isso, a pessoa precisa achar as colunas certas entre dezenas (164 numa das bases fiscais medidas).

A ideia: em Nova conciliação, com as duas bases marcadas, o app cruza os dados, propõe a regra inteira e **mostra a prova de cada parte**. A pessoa confere, corrige se quiser e salva.

A "Memória na regra" (1.1.0) mantém uma regra funcionando nos meses seguintes. Esta ajuda a criar a primeira.

## 2. Metas, não-metas e anti-metas

**Metas**

1. Sair de duas bases importadas para uma regra salva sem abrir a tela de Regras.
2. Cada parte proposta diz por que foi escolhida, com números que a pessoa entende.
3. Quando os dados não decidem, o app mostra as opções e pergunta.
4. No mês do gabarito, a regra proposta, com a coluna de valor do contador escolhida no empate, dá as mesmas 3 divergências já explicadas.

**Não-metas desta entrega**

- Qwen ou qualquer modelo (seção 9).
- Marcar as colunas de dinheiro da base. O critério de hoje (números com centavos) confunde valor com alíquota e peso; é o primeiro teste do Qwen.
- Mapeamento do Comparativo e regra com mais de uma chave.
- Descobrir em que linha está o cabeçalho.
- Corrigir uma regra que já existe.

**Anti-metas: seria um fracasso mesmo funcionando se**

- uma regra fosse salva ou usada sem a pessoa ver e confirmar;
- a coluna de valor viesse preenchida com a errada num quase empate;
- a prova fosse circular: uma chave que já contém o valor sempre "bate" no valor;
- a busca travasse as outras telas ou uma conciliação.

## 3. O que foi medido

Sem IA, lendo as duas bases de dois meses reais (39 mil × 429 mil linhas e 22 mil × 177 mil).

| | Mês 1 | Mês 2 |
|---|---|---|
| Notas da contábil que existem na fiscal | 22.811 de 22.837 | 9.633 de 9.655 |
| Notas em que o valor bate, na melhor coluna | 19.956 | 7.010 |
| Na segunda melhor | 530 | 6.925 |

Esta tabela usa só a nota na chave e deixa de fora as notas de até R$ 1,00. A busca pronta conta essas também, com a chave inteira: 20.640 e 1.030 no mês 1, em colunas diferentes da fiscal, e 7.624 e 7.484 no mês 2.

- **A chave aparece com clareza** nos dois meses.
- **O valor, nem sempre.** No mês 2, a coluna do contador ficou em segundo, por 85 notas. Com a mesma chave, só de nota, usar a primeira daria 741 linhas diferentes das dele, em 199.609; com a certa, 25. Destas, 3 já estavam explicadas, e as outras 22 são o próximo ponto.
- **Só a nota não basta para a chave.** Sem período e divisão, 22 linhas da fiscal, todas de valor zero, casam com a mesma nota de outra divisão. Contar quantas notas batem não revela isso: o número não muda.
- **O sinal aparece:** no mês 1, 20.633 notas batem com o mesmo sinal e 364 com o sinal trocado.
- **O cancelamento é reconhecível:** título com "canc" e dois valores, com o mais raro em menos de 1% das linhas.
- **O estorno não pôde ser provado:** nos dois meses, nenhum documento citado existe na base.
- **Tempo do rascunho:** 17 a 20 s para cruzar as colunas de texto e 45 a 77 s no total, sem otimizar.

São dois meses, e as planilhas já tinham colunas auxiliares do contador. Os limites da seção 5 são pontos de partida, e não garantias.

## 4. Caminhos considerados

| Caminho | Ganha | Perde |
|---|---|---|
| **Dados primeiro, Qwen depois** (escolhido pelo usuário) | Funciona em qualquer computador, sem baixar nada, e mostra a prova | O empate no valor fica para a pessoa |
| Dados e Qwen juntos | A primeira versão cobre mais campos | Demora mais, exige baixar 2,7 GB, e o acerto do modelo nestes casos não foi medido |
| Só o Qwen | O mais simples de escrever | Nada mostra se a proposta está certa |

## 5. Como o app decide

As comparações usam a mesma normalização e a mesma leitura de valor da conciliação (`engine/sql_chaves.py`, `engine/sql_valores.py`). As colunas criadas pelo app (`ABS`, `Inverter` e as cópias) ficam de fora.

### 5.1 Coluna principal da chave

1. Para cada coluna que não é dinheiro, os valores distintos de cada lado.
2. Os pares são ordenados pela parte do lado menor que existe no outro, com peso para quem tem mais valores em comum: uma coluna com 5 códigos coincide por acaso.
3. É candidato o par com ao menos 100 valores em comum e 50% do lado menor. Sem nenhum, o app diz que não achou uma ligação e oferece criar a regra à mão.
4. **Fica de fora a coluna que contém o valor da linha**, como uma chave pronta `período_divisão_nota_valor`. A pessoa ainda pode escolhê-la: o app aceita, e avisa (5.3).
5. **Fica de fora também a coluna que junta outras**, como `período_divisão_nota`: numa amostra, o texto dela contém os valores de duas ou mais colunas da mesma linha. As partes entram separadas. Ela só é usada se não sobrar nenhum outro candidato.
6. Em empate, vem a primeira na planilha.
7. **O número da linha liga por acaso**, porque vai de 1 em diante nos dois lados. Por isso, se os valores da primeira ligação não a provam, entre as 5 primeiras ganha a que se prova: batem ao menos 10 notas e metade das que têm valor nos dois lados, e mais que o dobro da primeira, em notas e em parte.
8. **Prova fraca não descarta:** um valor incomum achado em menos de 10 linhas da amostra não tira a coluna, a não ser que ela contenha também outra coluna que varia: aí vale como a que junta outras.

### 5.2 Colunas que protegem a chave

Entra também o par de colunas com poucos valores, como período, empresa e divisão, em que as duas bases **concordam**. Com todas as escolhidas juntas, em relação à coluna principal sozinha:

- ao menos 99% das notas em comum continuam em comum;
- ao menos 99% das linhas com par, de cada lado, continuam com par (uma parte vazia tira a linha da chave);
- as notas em que o valor bate não diminuem mais de 0,1%, quando a coluna de valor é clara.

**Data com dia não protege a chave**, em nenhum dos lados e com qualquer título: cada base pode lançar o mesmo documento em outro dia, e as duas só parecem concordar. No mês 2, uma data assim criava 22 divergências. É coluna de datas a que tem ao menos 95% dos valores diferentes assim, com ano entre 1990 e 2100: `2030-01-05`, `2030/01/05`, `05/01/2030`, `05-01-2030`, `05.01.2030` e `05/01/30`, com ou sem hora. `20300105` só conta se todos os números de 8 dígitos têm um ano desses; `05.01.30` e `05-01-30`, se todos os escritos assim são datas que existem e há ao menos 10 diferentes, ou "período" no título: um código de divisão pode ter a mesma forma. O período fica: mês e ano, o primeiro dia de cada mês, ou, com "período" no título, o último dia de cada mês ou uma data só em todas as linhas.

Colunas de títulos diferentes precisam concordar também nas notas em que o valor não é o mais comum: duas quase sempre "0" concordam sem ter relação. O período não precisa.

A prova diz quantas notas deixam de ter par. No mês 1, período e divisão tiram 26 de 22.811, e as que batem aumentam. Isso evita casar a mesma nota de outra divisão ou de outro mês. No máximo três. A de período é testada antes, mesmo com um valor só; depois vêm as de mesmo título nas duas bases e as de mais valores.

### 5.3 Colunas de valor e sinal

1. As candidatas são as que o critério de hoje chama de dinheiro, menos as que parecem alíquota: nada passa de R$ 1,00, ou são no máximo 20 valores diferentes, com 10 linhas ou mais para cada um e nenhum acima de 100. A pessoa ainda pode escolher uma dessas.
2. Para cada par, conta-se em quantas notas a soma dos dois lados bate até R$ 1,00, sem contar as de valor zero.
3. **Clara:** bate em ao menos metade das notas em comum, e a segunda bate em menos da metade do que a primeira. Vem preenchida.
4. **Em dúvida:** qualquer outro caso. O campo vem vazio, com até 5 opções e a contagem de cada uma, e é preciso escolher para salvar. Colunas de conteúdo idêntico viram uma opção só, com os outros títulos ao lado.
5. **Sinal:** "Inverter sinal" vem ligado se mais notas batem com o sinal trocado.
6. **A chave que a pessoa montou contém o valor**, mesmo que só de um dos lados: nunca é clara. Todas as opções continuam à escolha, com a frase "A chave contém o valor: bater aqui não prova nada."
7. A diferença aceita começa em R$ 1,00, como numa regra nova.

### 5.4 Cancelamento e estorno

- **Cancelamento:** coluna da fiscal com "canc" no título e 2 ou 3 valores. O valor de cancelada é `S` ou `Sim`, se houver; senão, a etapa vem desmarcada, e quem a marca escolhe o valor. A prova diz quantas linhas ficariam de fora.
- **Estorno:** colunas da contábil, pelo título ("estorno" e "doc"), e com prova só se algum documento citado existe na base e a etapa de estorno anularia mesmo as duas linhas. Sem prova, vem **desmarcado**, com a frase "Não há estornos nestas bases para confirmar".

## 6. O que a pessoa vê

Em Nova conciliação, com uma base lida de cada lado:

- **Não há regra de conciliação ativa, ou a escolhida não acha mais da metade das colunas dela:** o botão **Montar regra pelos dados**, com destaque. Sem regra ativa, "Criar regra" continua ao lado.
- **Nos outros casos:** só um link discreto, "Montar outra pelos dados", com a etapa de conciliação marcada. Se a regra só tem nomes a confirmar, quem resolve é a memória da 1.1.0, e o app não empurra uma regra nova.

Qual regra vem escolhida continua como hoje, também quando só há uma.

O app só procura quando a pessoa pede. Enquanto isso, diz o que está fazendo e permite cancelar; sair da tela também cancela. O resultado abre num painel:

```text
Regra proposta para Razão 01/2030 × Livro 01/2030

Chave       Nota Fiscal = Nº da nota          9.633 de 9.655 notas existem nas duas bases
            + Período = Período               separa meses
            + Divisão = Divisão
            As outras colunas evitam juntar notas diferentes de mesmo número.

Valor       Montante =  ( escolha )           Mais de uma opção bate em muitas notas:
                        ( ) ICMS ST           bate em 6.924 notas
                        ( ) ICMS ST ajustado  bate em 7.010 notas

[x] Cancelamento   Cancelada = S              tira 548 linhas da conta
[ ] Estorno        Estorno c/ e Nº doc.       Não há estornos nestas bases para confirmar

Nome da regra  [ Razão × Livro ]              [ Salvar e usar ]  [ Cancelar ]
```

- As colunas da chave e do valor podem ser trocadas por outras da base, e as que protegem a chave podem ser tiradas ou acrescentadas. Cancelamento e estorno só se marcam ou desmarcam; as colunas deles se trocam depois, em Regras.
- Trocar algo da chave refaz também o valor e o sinal, que dependem dela. O valor que a pessoa já escolheu continua escolhido, com a contagem nova. Enquanto refaz, não dá para salvar.
- **Salvar e usar** cria as chaves, a ligação entre elas, a regra e as de cancelamento e estorno marcadas, **tudo ou nada**, e as deixa escolhidas em Nova conciliação. Conciliar continua sendo outro clique.
- Chave ou par com as mesmas colunas e o mesmo subtipo é reaproveitado, e não duplicado.
- As etapas de cancelamento e estorno em Nova conciliação ficam como na proposta: a desmarcada aqui fica desmarcada lá, mesmo que exista uma regra antiga; a etapa que a proposta não traz fica como estava. O resto (bases, nome, mapeamento) não se perde.
- Coluna sem título é dita pela letra, como no resto do app.

## 7. Erros e bordas

- **Mais de uma base num lado:** a busca usa o período mais novo que existe nos dois lados e diz qual. Sem período em comum, usa a importada por último de cada lado e avisa que podem ser de meses diferentes. A conferência de nomes, que já existe, cuida das outras.
- **Base sendo lida de novo, excluída ou mudada** entre procurar e salvar: nada é criado, e a tela pede para procurar de novo.
- **Nenhuma coluna de dinheiro num lado, ou nenhuma nota bate:** a chave é proposta, e o valor fica para escolher, sem opção recomendada.
- **Contábil em que as linhas de uma nota se anulam:** notas de soma zero não contam como prova.
- **Falha no meio:** a tela diz o que houve e oferece procurar de novo (na busca) ou tentar de novo (ao salvar); "Criar regra" continua funcionando.

## 8. Restrições

- O motor de conciliação não muda, e a regra salva é uma regra comum, que se edita em Regras.
- Nenhuma tabela nova: a proposta só existe na tela até ser salva.
- O app roda sem internet, e nada sai do computador.
- **Tempo:** a meta é 30 s para 39 mil × 429 mil linhas, na máquina de desenvolvimento e com 4 núcleos. Uma amostra pode servir para descartar candidatos, mas toda contagem mostrada é exata. Medido: 5,4 s nesse tamanho, e 10,3 s no mês 2, que tem menos linhas e mais colunas. Refazer as contas leva 2,7 s e 6,0 s.
- **Memória:** cabe no limite de 1 GB que o app já usa. Medido: pico de 0,9 GB no processo inteiro.
- **Um trabalho pesado por vez:** com um trabalho nas filas (leitura, conciliação, exportação, atribuição ou cópia de coluna), a busca espera e diz isso. Um que comece durante a busca a cancela.
- A CI roda `ruff`, `pytest` e `mypy` no Linux e no Windows, e `eslint`, os testes das telas e o build no Linux.

## 9. Depois: o teste do Qwen

Só depois desta entrega, e fora do app: Qwen 3.5 4B, como o do Money Saver, com os títulos e alguns valores de exemplo. Três perguntas, com a resposta certa já conhecida:

1. no empate do valor, qual das opções é a do contador;
2. quais colunas são dinheiro, e quais são alíquota, peso ou quantidade;
3. qual é a coluna de cancelamento e quais são as de estorno, sem olhar o "canc".

Entra no app, em outro desenho, só se acertar mais do que as regras desta entrega. Com dois meses, o teste indica, mas não prova: quanto mais planilhas de formatos diferentes, melhor.

## 10. Critérios de aceite

1. Mês do gabarito: a proposta traz nota, período e divisão na chave; o valor vem em dúvida, com a coluna do contador entre as opções; escolhida ela, o resultado tem as mesmas 3 divergências.
2. O outro mês: a chave traz a nota, e o valor vem em dúvida entre a coluna com sinal, a primeira da lista, e a de valor absoluto que a própria planilha tem. As duas dão resultados diferentes em dezenas de notas.
3. Com dados inventados: a chave que contém o valor nunca é proposta; bases sem ligação não geram proposta; sinal trocado é percebido.
4. Salvar com um erro no meio não deixa chave nem regra sobrando.
5. Durante a busca, as outras telas respondem, e cancelar para o trabalho.
6. O tempo e a memória da seção 8, medidos: 5,4 s e 0,9 GB.

## 11. Decisões minhas, para conferir

- A busca só começa com um clique, porque leva vários segundos.
- A coluna de valor em dúvida nunca vem marcada, nem com a mais provável.
- Os limites (100 valores, 50%, 99%, três colunas de proteção) vêm de dois meses e podem mudar na implementação, se os critérios da seção 10 pedirem.
- Limites acrescentados na implementação: a prova pelo valor (5.1), a data e os títulos diferentes (5.2) e a alíquota (5.3), porque sem eles entravam colunas que só concordam ou batem por acaso.
- Coluna que junta outras fica de fora da chave, mesmo sendo do contador: as partes separadas são mais fáceis de conferir e de reconhecer no mês seguinte.
- A memória da 1.1.0 tem preferência sobre montar uma regra nova.
- Estorno ou cancelamento desmarcado na proposta também fica desmarcado em Nova conciliação.
- Uma chave só por regra. Quem precisa de uma segunda a acrescenta em Regras.
