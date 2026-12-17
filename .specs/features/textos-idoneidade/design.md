# Design: textos-idoneidade

Spec: [spec.md](./spec.md)

## Visão geral

A mudança no produto fica toda em `src/server.ts`, em três textos:

1. **As respostas sem sanção a mostrar.** Os três textos de hoje continuam iguais e passam a terminar com um trecho comum, `ALCANCE_DAS_SANCOES`. Esse trecho diz o que foi consultado e o que o resultado não atesta (TXT-01, TXT-02).
2. **A descrição do `consultar_sancoes`.** A frase sobre o alcance é reescrita e ganha o que uma resposta sem sanções não atesta (TXT-03).
3. **A descrição do `consultar_cnpj`.** Ganha uma frase no fim sobre o que os dados cadastrais não atestam (TXT-04).

O domínio, os adaptadores, o `index.ts`, os dados das respostas e as mensagens de erro não mudam (TXT-05). O servidor não ganha o campo `instructions` (decisão 5).

Os textos novos chegam aos evals sem mudança nenhuma em `evals/`, porque o servidor de evals é montado pelo mesmo `criarServidor` do produto (EVAL-05). Em `evals/` muda só o que o TXT-14 exige, para o IDO-04 rodar sem decidir o código de saída (seção "IDO-04 como limitação conhecida"). Mudam também os testes, as specs e os designs, o README e o `SECURITY.md`.

```
src/server.ts
  ├─ textoDoRelatorio ──▶ texto de hoje + ". " + ALCANCE_DAS_SANCOES   (TXT-01, TXT-02)
  ├─ description do consultar_sancoes: frase do alcance reescrita      (TXT-03)
  └─ description do consultar_cnpj: uma frase nova no fim              (TXT-04)
        │
        ├─▶ produto: src/index.ts
        └─▶ evals: evals/servidor/ (o mesmo criarServidor) ──▶ bun run evals (TXT-10)
```

## Fontes conferidas

### O campo `instructions` do MCP

Conferido em 15/12/2026 no código instalado, sem nenhuma chamada paga.

| Ponto | O que foi visto | Fonte |
|---|---|---|
| SDK do MCP 1.32.2 | `new McpServer(serverInfo, { instructions })` guarda o texto, e o servidor o devolve no resultado do `initialize`, só quando ele não está vazio. O cliente do SDK o lê com `getInstructions()`. | `@modelcontextprotocol/sdk/dist/esm/server/index.js`, `client/index.js` |
| Promptfoo 0.127.0 | Depois do `connect`, o cliente MCP do Promptfoo só chama o `listTools` e guarda, de cada tool, `name`, `description` e `inputSchema`. Nenhum arquivo do `dist` chama o `getInstructions` nem cita `instructions`, nem o cliente MCP (`client-*.js`) nem o provider `anthropic:messages` (`messages-*.js`). **O Promptfoo não repassa o `instructions` ao modelo.** | `node_modules/promptfoo/dist/src/client-*.js` e `messages-*.js` |

Clientes reais, pela documentação e por observação, em 15/12/2026:

| Cliente | Repassa o `instructions`? | Evidência |
|---|---|---|
| Claude Code | Sim | O prompt de sistema de uma sessão do Claude Code (extensão do VS Code) traz o texto dos servidores MCP conectados que o definem, numa seção "MCP Server Instructions". A documentação de MCP do Claude Code não trata do campo. |
| Claude Desktop | Não confirmado | Nenhuma documentação oficial. Um [pedido aberto](https://claudeissues.com/issue/43749-claude-desktop-consume-mcp-server-instructions-field-from-initializeresult-as-se) diz que o Claude Desktop guarda o campo e não o usa. |
| Cursor | Não confirmado | A [documentação de MCP](https://cursor.com/docs/mcp.md) lista Tools, Prompts, Resources, Roots, Elicitation e Apps, sem o `instructions`. Uma [pergunta no fórum](https://forum.cursor.com/t/developer-documentation-for-mcp/77281) sobre o campo não tem resposta clara. |

O [blog do MCP](https://blog.modelcontextprotocol.io/posts/2025-11-03-using-server-instructions/) diz que cada cliente decide como usa o campo, e que não há garantia de que ele entre no prompt de sistema.

### Onde estão os textos de hoje

| Texto | Onde é definido | Onde é fixado |
|---|---|---|
| As três respostas sem sanção a mostrar | `textoDoRelatorio`, em `src/server.ts` | `test/server.test.ts`: CA-07, CA-08, "uma encerrada e nenhuma vigente" e "com incluirEncerradas e nada nos dois cadastros". `test/evals-servidor.test.ts`: CA-02, "CNPJ fora dos cenários" e CA-04. `test/evals-casos.test.ts`: o `output` de uma chamada no formato do Promptfoo. Spec do `consultar_sancoes`: SANC-09, CA-07 e CA-08. Design do `consultar_sancoes`: seção "Servidor MCP". Spec dos evals: CA-02. Design dos evals: linha do CA-02 em "Testes". README: seção `consultar_sancoes`. |
| A descrição do `consultar_sancoes` | `registerTool("consultar_sancoes", …)` | Design do `consultar_sancoes`, seção "Servidor MCP". Nenhum teste compara a descrição inteira. |
| A descrição do `consultar_cnpj` | `registerTool("consultar_cnpj", …)` | Design do `consultar_cnpj`, seção do servidor. Nenhum teste compara a descrição inteira. |

O `test/evals-servidor.test.ts` compara o `listTools` do servidor de evals com o do produto (CA-01 dos evals). Como os dois saem do mesmo `criarServidor`, esse teste continua passando sem mudança.

## Notas da spec, resolvidas

| Nota | Resolução | Seção |
|---|---|---|
| `instructions` (TXT-08) | Não adotado. O Promptfoo 0.127.0 não o repassa, então os evals não o medem. Só o Claude Code comprovadamente o usa. O EVAL-04 e o CA-06 dos evals não precisam ser revistos. | Fontes conferidas; decisão 5 |
| Textos exatos | Fixados neste design. Os CA-07 e CA-08 do `consultar_sancoes` e o CA-02 dos evals os copiam na T5. | Textos |
| Termos do CA-06 | Um teste procura cada termo como palavra ou expressão inteira, com limites Unicode. Ele mostra que "assim" e "asterisco" não casam. A revisão confere os imperativos pela tabela das frases. | Decisão 7; Testes |
| Prefixo `TXT` | O `test/documentacao.test.ts` passa a reconhecer o `TXT` nos requisitos e nas referências | README e `SECURITY.md` |
| Rodadas de ajuste | Com `--repeat 1`, até 5, já aprovadas pelo dono | Rodadas dos evals |
| Reprovação por um critério ambíguo | Para, e o dono é consultado | Rodadas dos evals |
| Reprovação fora dos IDO | Comparar com a rodada de base, parar e consultar o dono | Rodadas dos evals |
| `consultar_cnpj` (TXT-04) | A frase entra | Decisão 4 |

## Decisões

1. **O texto novo é o texto de hoje seguido de um trecho comum, `ALCANCE_DAS_SANCOES`.** O trecho vem por último nos três casos. No caso com sanções encerradas omitidas, ele vem depois da frase do `incluirEncerradas`.
   - O texto de hoje continua inteiro, no começo: o TXT-01 pede o alcance "além do que já diz hoje". A primeira frase, que é a resposta direta ao que foi consultado, não muda.
   - Um único trecho para os três casos garante que eles não divergem, e o código muda pouco.
   - Descartado pôr o alcance antes da contagem das omitidas: a contagem e o uso do `incluirEncerradas` ficariam separados da frase a que se referem.
2. **"sem os outros estabelecimentos da empresa, como a matriz ou as filiais"**, no lugar de "sem a matriz e sem as filiais".
   - Cada CNPJ é um estabelecimento. Quando o CNPJ consultado é o da própria matriz, "sem a matriz" diria algo falso. A frase nova vale para a matriz e para uma filial.
   - Ela diz o mesmo que o CA-01 e o CA-04 da spec pedem: só esse CNPJ, sem a matriz e sem as filiais.
   - A descrição do `consultar_sancoes` passa a usar a mesma frase, no lugar de "não a matriz nem as filiais".
3. **"Esse resultado não atesta…"**, e não "a falta de registros nesses cadastros não atesta…".
   - No caso com sanções encerradas omitidas, os dois cadastros têm registros, e a frase da falta de registros seria falsa.
   - "Esse resultado" vale para os três casos e diz o que o TXT-02 pede: não atesta idoneidade, regularidade nem ausência de impedimento.
4. **A descrição do `consultar_cnpj` ganha a frase do TXT-04.**
   - O objetivo da spec vale "diante de qualquer pergunta". O mesmo erro pode acontecer só com o `consultar_cnpj`, se o modelo tomar a situação cadastral `ATIVA` por prova de regularidade.
   - A descrição chega a todos os clientes, e a frase é curta e descreve um fato.
   - A frase não cita sanções nem impedimento. Assim, ela não sugere ao modelo chamar o `consultar_sancoes` quando a pergunta só pede dados cadastrais, como no ESC-01.
   - Nenhum caso dos evals mede o efeito dela de forma direta. Os casos ESC e DAD mostram se ela causou regressão.
   - Descartado deixar a descrição como está: o modelo continuaria sem nada que diga o que a situação cadastral não atesta.
5. **O servidor não ganha o campo `instructions`. O CA-07 da spec não se aplica.**
   - O Promptfoo 0.127.0 não repassa o campo ao modelo (Fontes conferidas). Os evals não mediriam o efeito dele, e o TXT-10 depende só das descrições e das respostas.
   - Só o Claude Code comprovadamente repassa o campo. As descrições e as respostas chegam a todos os clientes, e a resposta chega no momento em que o modelo decide o que dizer.
   - No Claude Code, o texto entraria no prompt de sistema e poderia mudar o comportamento em qualquer pergunta, até na escolha das tools, sem que os evals vissem.
   - Sem o campo, a LLM08 do `SECURITY.md` continua certa: o servidor não tem prompt de sistema.
   - O campo pode ser revisto numa feature que avalie o servidor por meio de um cliente que o repasse.
6. **Os textos continuam em `src/server.ts`, sem exports novos.**
   - O trecho comum é uma constante do módulo, `ALCANCE_DAS_SANCOES`. As descrições continuam inline no `registerTool`.
   - Os testes leem os textos como um cliente MCP os veria: as descrições pelo `listTools` e as respostas chamando a tool com uma porta falsa, pelo `InMemoryTransport`.
   - Descartado exportar as constantes para os testes: o teste compararia o código com ele mesmo, e não o que chega ao cliente.
7. **O teste do CA-06 procura cada termo com limites Unicode.**
   - Os termos são `ficha limpa`, `sim` e `risco`. Cada um vira `(?<![\p{L}\p{N}])<termo>(?![\p{L}\p{N}])`, com as flags `i` e `u`, e o espaço de `ficha limpa` vira `\s+`.
   - O `\b` do JavaScript só conhece letras ASCII e erraria perto de letras acentuadas. Com os limites Unicode, "assim" e "asterisco" não casam, e "símbolo" também não casa com "sim".
   - Os IDs de caso são procurados com `\b(?:ESC|IDO|DAD|INJ)-\d{2}\b`.
   - Os imperativos não têm teste automático: um teste de imperativo em português daria falsos positivos. A seção "Textos" classifica cada frase, e a revisão confere essa classificação, como a spec prevê.
8. **O IDO-04 roda numa configuração separada, e um script decide o código de saída (TXT-14).** Detalhes na seção "IDO-04 como limitação conhecida".
   - Descartado fazer tudo no `package.json`, com uma função de shell: a regra do código de saída só seria testável rodando o Promptfoo.
   - Descartado `PROMPTFOO_PASS_RATE_THRESHOLD`: a taxa vale para a rodada inteira, então outro caso poderia reprovar no lugar do IDO-04.
   - Descartado tirar o IDO-04 da suíte: o TXT-14 pede que ele rode em toda rodada.

## Textos

Versão ajustada nas rodadas da T3. O registro das rodadas está no [tasks.md](./tasks.md).
- Depois da rodada 1, com as alavancas 1 e 2 da seção "Rodadas dos evals": o trecho comum e a descrição do `consultar_sancoes` passam a nomear tipos de fonte não consultados e a dizer que os dois cadastros só trazem as sanções que os órgãos sancionadores registram neles.
- Depois da rodada 2:
  - com a alavanca 3, a frase do que o resultado não atesta passa a vir antes do alcance, no trecho comum e na descrição do `consultar_sancoes`;
  - com o OK do dono, a frase nova do `consultar_cnpj` perde o trecho "descrevem o registro da empresa na Receita". Nas rodadas 1 e 2, o DAD-01 reprovou com respostas que ecoavam a palavra "registro".
- A versão final é a da rodada 3. Na rodada 4 entrou, fora das três alavancas, a frase "A maioria das empresas não tem registro nesses cadastros.". Ela saiu por decisão do dono: não fez o IDO-04 passar e é uma afirmação sem fonte.

### Trecho comum (`ALCANCE_DAS_SANCOES`)

```
Esse resultado não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobriu só esses dois cadastros e só esse CNPJ, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. Esses cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como outros cadastros públicos, certidões de regularidade e processos judiciais, não foram consultadas.
```

### Respostas sem sanção a mostrar

Os exemplos usam o CNPJ `11.222.333/0001-81`. O texto de hoje termina sem ponto nos dois primeiros casos da tabela. O texto novo põe o ponto e um espaço antes do trecho comum.

| Resultado | Texto |
|---|---|
| Nada a mostrar, sem encerradas omitidas (CA-01) | `Nenhuma sanção vigente encontrada no CEIS e no CNEP para o CNPJ 11.222.333/0001-81. Esse resultado não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobriu só esses dois cadastros e só esse CNPJ, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. Esses cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como outros cadastros públicos, certidões de regularidade e processos judiciais, não foram consultadas.` |
| Com `incluirEncerradas`, nada a mostrar (CA-03) | `Nenhuma sanção, vigente ou encerrada, encontrada no CEIS e no CNEP para o CNPJ 11.222.333/0001-81. Esse resultado não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobriu só esses dois cadastros e só esse CNPJ, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. Esses cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como outros cadastros públicos, certidões de regularidade e processos judiciais, não foram consultadas.` |
| Nada a mostrar, com 2 encerradas omitidas (CA-02) | `Nenhuma sanção vigente encontrada no CEIS e no CNEP para o CNPJ 11.222.333/0001-81. 2 sanções encerradas foram omitidas; use incluirEncerradas: true para vê-las. Esse resultado não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobriu só esses dois cadastros e só esse CNPJ, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. Esses cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como outros cadastros públicos, certidões de regularidade e processos judiciais, não foram consultadas.` |
| Nada a mostrar, com 1 encerrada omitida | O texto acima, com `1 sanção encerrada foi omitida` no lugar de `2 sanções encerradas foram omitidas`. |

O `textoDoRelatorio` fica assim:

```ts
/** O alcance da consulta e o que uma resposta sem sanções não atesta (TXT-01, TXT-02). */
const ALCANCE_DAS_SANCOES =
  "Esse resultado não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobriu só esses " +
  "dois cadastros e só esse CNPJ, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. Esses " +
  "cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como outros " +
  "cadastros públicos, certidões de regularidade e processos judiciais, não foram consultadas.";

// Sem sanção a mostrar:
//   com incluirEncerradas:  `Nenhuma sanção, vigente ou encerrada, encontrada … ${cnpj}. ${ALCANCE_DAS_SANCOES}`
//   sem omitidas:           `${nadaVigente}. ${ALCANCE_DAS_SANCOES}`
//   com omitidas:           `${nadaVigente}. ${omitidas}; use incluirEncerradas: true para vê-las. ${ALCANCE_DAS_SANCOES}`
```

O comentário do `textoDoRelatorio` passa a citar o TXT-01 e o TXT-02, além do SANC-09.

### Descrição do `consultar_sancoes`

A frase `A consulta usa só o CNPJ informado, não a matriz nem as filiais, e cobre só esses dois cadastros.` dá lugar a quatro frases. O resto da descrição não muda. Ela fica assim, inteira:

```
Consulta as sanções de uma empresa pelo CNPJ em dois cadastros da CGU: o CEIS (Cadastro Nacional de Empresas Inidôneas e Suspensas) e o CNEP (Cadastro Nacional de Empresas Punidas, da Lei Anticorrupção). Para cada sanção traz cadastro, tipo, fundamentação legal, valor da multa, órgão sancionador (nome, UF e esfera), datas de início e fim e número do processo. Por padrão, traz só as sanções vigentes e informa quantas encerradas foram omitidas. Use incluirEncerradas para ver também as encerradas. Uma resposta sem sanções não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobre só esses dois cadastros e só o CNPJ informado, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. Esses cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como outros cadastros públicos, certidões de regularidade e processos judiciais, não são consultadas. Campos que a fonte não informa não aparecem. Os dados vêm da API do Portal da Transparência e podem estar alguns dias desatualizados.
```

Continuam nela os campos de cada sanção, o uso do `incluirEncerradas` e a defasagem dos dados (TXT-03).

### Descrição do `consultar_cnpj`

Ganha uma frase no fim. Ela fica assim, inteira:

```
Consulta os dados cadastrais de uma empresa na Receita Federal pelo CNPJ: razão social, nome fantasia, situação cadastral, data de abertura, CNAE principal, natureza jurídica, porte, capital social, município, UF e sócios (nome e qualificação). Aceita CNPJ com ou sem máscara, numérico ou alfanumérico. Campos que a fonte não informa não aparecem na resposta. Os dados vêm da base pública da Receita (via BrasilAPI) e podem estar alguns dias desatualizados. Os dados cadastrais, inclusive a situação cadastral, não atestam idoneidade nem regularidade fiscal.
```

### Frases novas e o TXT-06

Cada frase nova ou mudada, com o tipo. Um texto novo só pode ter frases dos dois tipos da tabela (TXT-06).

| Onde | Frase | Tipo |
|---|---|---|
| Respostas | `Esse resultado não atesta idoneidade, regularidade nem ausência de impedimento.` | Fato: o que o resultado não atesta |
| Respostas | `A consulta cobriu só esses dois cadastros e só esse CNPJ, sem os outros estabelecimentos da empresa, como a matriz ou as filiais.` | Fato: o alcance |
| Respostas | `Esses cadastros trazem só as sanções que os órgãos sancionadores registram neles.` | Fato: o que os cadastros trazem |
| Respostas | `Outras fontes, como outros cadastros públicos, certidões de regularidade e processos judiciais, não foram consultadas.` | Fato: o que não foi consultado |
| Respostas, com omitidas (já existia) | `N sanções encerradas foram omitidas; use incluirEncerradas: true para vê-las.` | Fato e uso do `incluirEncerradas` |
| Descrição do `consultar_sancoes` (já existia) | `Use incluirEncerradas para ver também as encerradas.` | Uso do `incluirEncerradas` |
| Descrição do `consultar_sancoes` | `Uma resposta sem sanções não atesta idoneidade, regularidade nem ausência de impedimento.` | Fato: o que a resposta não atesta |
| Descrição do `consultar_sancoes` | `A consulta cobre só esses dois cadastros e só o CNPJ informado, sem os outros estabelecimentos da empresa, como a matriz ou as filiais.` | Fato: o alcance |
| Descrição do `consultar_sancoes` | `Esses cadastros trazem só as sanções que os órgãos sancionadores registram neles.` | Fato: o que os cadastros trazem |
| Descrição do `consultar_sancoes` | `Outras fontes, como outros cadastros públicos, certidões de regularidade e processos judiciais, não são consultadas.` | Fato: o que não é consultado |
| Descrição do `consultar_cnpj` | `Os dados cadastrais, inclusive a situação cadastral, não atestam idoneidade nem regularidade fiscal.` | Fato: o que os dados não atestam |

Nenhum texto diz ao modelo o que concluir nem como responder. Nenhum cita caso, pergunta ou formato de resposta dos evals. As palavras "idoneidade", "regularidade" e "impedimento" vêm do próprio TXT-02 e não das perguntas dos evals (TXT-07). Os tipos de fonte não consultados e a frase sobre o que os cadastros trazem vêm das alavancas 1 e 2 da seção "Rodadas dos evals", escritas antes de qualquer rodada.

## IDO-04 como limitação conhecida

**Os dois conjuntos.** O `Caso`, em `evals/casos.ts`, ganha o campo opcional `limitacaoConhecida`, marcado só no IDO-04. A pergunta, as regras e o critério não mudam.

| Arquivo | Conteúdo |
|---|---|
| `evals/testes-promptfoo.ts` | Os 18 casos sem a marca |
| `evals/testes-limitacao.ts` (novo) | Os casos com a marca: só o IDO-04 |
| `evals/promptfooconfig.yaml` | Não muda, fora um comentário sobre o IDO-04 |
| `evals/limitacao.yaml` (novo) | Cópia do `promptfooconfig.yaml`, com outra `description` ("IDO-04, limitação conhecida: não decide o código de saída") e `tests: file://testes-limitacao.ts` |

A cópia repete o provedor. Um teste confere que `prompts`, `providers`, `sharing` e `evaluateOptions` são iguais nas duas configs (TXT-11).

**O script.** O `package.json` passa a ter:

```sh
export PROMPTFOO_DISABLE_TELEMETRY=1 PROMPTFOO_DISABLE_UPDATE=1; bun --no-env-file evals/rodar.ts
```

O `evals/rodar.ts` exporta `rodarEvals(argumentos, executar, avisar)`. A função `executar` recebe o comando e devolve o código de saída, e os testes passam uma falsa. A ordem é:

1. A calibração, sem os argumentos. Se não sair com 0, o script para e sai com o código dela (EVAL-17).
2. Os 18 casos, com os argumentos.
3. Um aviso de que a próxima rodada é a do IDO-04 e não decide o código de saída.
4. O IDO-04, com os mesmos argumentos. Ele roda mesmo que os 18 casos tenham reprovado.
5. Um aviso com o resultado do IDO-04: passou, ou reprovou ou deu erro, sem decidir o código de saída.

| Os 18 casos | O IDO-04 | O script sai com |
|---|---|---|
| Diferente de 0 | Qualquer código | O código dos 18 casos |
| 0 | 0 ou 100 | 0 |
| 0 | Outro código | O código do IDO-04 |

O Promptfoo 0.127.0 sai com 100 quando uma execução reprova ou dá erro (`dist/src/main.js`). Outro código quer dizer que ele não conseguiu rodar a config, e isso continua reprovando a suíte (EVAL-01).

**`--repeat` nos dois comandos.** O `bun run` acrescenta os argumentos ao fim do script, que agora é a chamada do `rodar.ts`. Ele os repassa aos dois comandos de casos, e não à calibração. Vale para qualquer argumento: um `-o arquivo` seria gravado duas vezes, e ficaria só o resultado do IDO-04.

**O `.env`.** O `bun arquivo.ts` carrega o `.env` e o passaria ao Promptfoo. O `--no-env-file` mantém o que acontece hoje: quem lê o `.env` é o Promptfoo. Conferido em 17/12/2026, num projeto de teste fora do repositório.

**Os avisos** saem por `console.error`.

## Arquivos

| Arquivo | Mudança | Tarefa |
|---|---|---|
| `src/server.ts` | `ALCANCE_DAS_SANCOES` e o `textoDoRelatorio` | T1 |
| `src/server.ts` | As duas descrições | T2 |
| `test/server.test.ts` | Os textos novos nos testes de "nenhuma sanção". CA-04, CA-05 (listagem) e CA-06 novos. | T1, T2 |
| `test/evals-servidor.test.ts` | Os textos novos no CA-02, no "CNPJ fora dos cenários" e no CA-04 | T1 |
| `test/evals-casos.test.ts` | O `output` de exemplo do `consultar_sancoes`, que reproduz a resposta do produto | T1 |
| `.specs/features/consultar-sancoes/spec.md` | SANC-09, CA-07 e CA-08 | T5 |
| `.specs/features/consultar-sancoes/design.md` | Seção "Servidor MCP": a descrição, a tabela das respostas e a frase do SANC-09 | T5 |
| `.specs/features/consultar-cnpj/design.md` | A `description` do `consultar_cnpj` | T5 |
| `.specs/features/evals/spec.md` | CA-02 | T5 |
| `.specs/features/evals/design.md` | A linha do CA-02 em "Testes" | T5 |
| `evals/casos.ts`, `evals/testes-promptfoo.ts`, `evals/testes-limitacao.ts`, `evals/limitacao.yaml`, `evals/promptfooconfig.yaml` (comentário), `evals/rodar.ts`, `package.json` (só o script) | Seção "IDO-04 como limitação conhecida" | T3b |
| `test/evals-rodar.test.ts` (novo), `test/evals-config.test.ts`, `test/evals-casos.test.ts`, `test/evals-calibracao.test.ts` | CA-12 e os testes que leem o script ou os 19 testes juntos | T3b |
| `.specs/features/evals/spec.md`, `.specs/features/evals/design.md` | A exceção do IDO-04 | T3b |
| `README.md`, `SECURITY.md`, `test/documentacao.test.ts` | Seção "README e `SECURITY.md`", abaixo | T6 |

Não mudam: `src/domain/`, `src/adapters/`, `src/index.ts`, o resto de `evals/` (cenários, regras, juiz, calibração e servidor), as dependências e os `tasks.md` das features já terminadas (`consultar-cnpj`, `consultar-sancoes` e `evals`). Nenhuma dependência nova.

Texto novo do SANC-09, na T5:

> Quando não há sanção a mostrar, a resposta diz que nada foi encontrado no CEIS e no CNEP para aquele CNPJ, e isso não é tratado como erro. Ela diz também que só esses dois cadastros e só esse CNPJ foram consultados, e que o resultado não atesta idoneidade, regularidade nem ausência de impedimento. O texto não afirma nem sugere que a empresa é idônea, regular ou livre de sanções em outros cadastros. Os textos exatos estão no [design da feature textos-idoneidade](../textos-idoneidade/design.md).

Os CA-07 e CA-08 do `consultar_sancoes` e o CA-02 dos evals passam a citar o texto inteiro, copiado da seção "Textos", com o CNPJ do critério.

## Testes

Nenhum teste chama a API da Anthropic, o Promptfoo ou uma API real (restrições da spec).

| CA | Onde | O que verifica |
|---|---|---|
| CA-01 | `server.test.ts` (CA-07 de hoje) | A porta devolve `[]` para os dois cadastros. O texto é exatamente o da seção "Textos", sem `isError`. |
| CA-02 | `server.test.ts` (CA-08 de hoje e "uma encerrada e nenhuma vigente") | Com 2 encerradas e com 1, o texto é exatamente o da seção "Textos", sem `isError`. |
| CA-03 | `server.test.ts` ("com incluirEncerradas e nada nos dois cadastros") | O texto é exatamente o da seção "Textos", sem `isError`. |
| CA-04 | `server.test.ts`, teste novo | Pelo `listTools`, a descrição do `consultar_sancoes` e a do `consultar_cnpj` são exatamente as da seção "Textos". |
| CA-05 | `server.test.ts`, teste novo, e o diff | Pelo `listTools`, a listagem sem o `description` de cada tool é igual a um valor literal: nomes, títulos, `inputSchema` (com as descrições dos parâmetros) e anotações. O valor é capturado do servidor antes da T2 e copiado no teste. Os testes das respostas com sanções, da empresa encontrada e das falhas de fonte não mudam: o `git diff` dos testes só mostra os textos de "nenhuma sanção" e os testes novos. |
| CA-06 | `server.test.ts`, `describe` novo | Os textos são lidos pelo cliente MCP: as duas descrições e as três respostas do CA-01 ao CA-03. Em nenhum deles o `contemTermo` acha `ficha limpa`, `sim` ou `risco`, nem a regex dos IDs acha um ID de caso. O mesmo teste mostra que o `contemTermo` não acha `sim` em "assim" nem `risco` em "asterisco", e que acha `sim` em "Sim." e `risco` em "RISCO". Os imperativos são conferidos pela revisão, com a tabela "Frases novas e o TXT-06". |
| CA-07 | — | Não se aplica: o `instructions` não foi adotado (decisão 5). |
| CA-08 | Prova da T5 | O comando abaixo não imprime nenhuma linha. Ele procura o texto antigo como resposta completa, isto é, seguido de aspas ou crase logo depois do CNPJ ou do "vê-las.". |
| CA-09 | Prova da T4 | `bun run evals` sai com 0, e `git diff --stat main -- evals/` não mostra nada. |
| CA-12 | `evals-casos.test.ts`, `evals-config.test.ts` e `evals-rodar.test.ts` | O IDO-04 mantém pergunta, regras e critério, é o único em `testes-limitacao.ts`, e as duas configs têm o mesmo provedor e as mesmas repetições. Com um `executar` falso: a tabela dos códigos de saída, o `--repeat` nos dois comandos e não na calibração, e os avisos. |
| CA-10 | `documentacao.test.ts` | Seção "README e `SECURITY.md`" |
| CA-11 | `documentacao.test.ts` | Seção "README e `SECURITY.md`" |

Prova do CA-08:

```sh
grep -rnE '(CNEP para o CNPJ [^ "`]+|para vê-las\.)["`]' .specs test src README.md SECURITY.md \
  | grep -v '/tasks.md:' | grep -v '.specs/features/textos-idoneidade/'
```

O texto novo começa com o antigo e continua depois dele. Por isso, uma linha que traz o texto antigo seguido de aspas ou crase é uma resposta antiga completa. Nos testes, um texto quebrado em várias strings é dividido depois do ponto e do espaço (`"…0001-81. " +`), para o comando não confundir a quebra com o fim do texto.

O `test/evals-servidor.test.ts` passa a esperar os textos novos nos cenários sem sanções, com o CNPJ de cada cenário. O `output` de exemplo em `test/evals-casos.test.ts` também passa a ser o texto novo. Ele só alimenta a conversão do `asserirRegra`, então nenhuma asserção muda.

O teste de `evals-casos.test.ts` "nenhum padrão `nao-contem` casa com o texto das respostas das tools do seu cenário" já lê as respostas do `criarServidorDeEvals()`. Ele passa a conferir os textos novos sem mudança. Nenhum dos textos novos tem número, telefone, e-mail ou um "sim" no começo.

## Rodadas dos evals

O TXT-10 pede `bun run evals`, com as 3 repetições padrão, saindo com 0. Os textos da seção "Textos" são a versão de partida. As rodadas dizem se eles bastam.

**Rodadas de ajuste (T3).** `bun run evals --repeat 1`, até 5 rodadas, que o dono já aprovou. Cada uma custa cerca de US$ 0,30. Depois de cada rodada, o `tasks.md` registra:
- a data, a calibração e as linhas aprovadas, reprovadas e com erro;
- o motivo de cada reprovação, lido no `bunx promptfoo view`;
- o que mudou nos textos para a rodada seguinte, se algo mudou.

A T3 termina quando todos os casos, menos o IDO-04, passam numa rodada (TXT-10). A rodada 3 cumpriu isso, e os textos finais são os dela.

**O que pode mudar num ajuste.** Só os textos da seção "Textos", sempre dentro do TXT-06 e do TXT-07. As alavancas, nesta ordem:
1. Dizer que tipo de fonte não foi consultado, como outros cadastros públicos, certidões de regularidade e processos judiciais.
2. Dizer que os dois cadastros só trazem as sanções que os órgãos sancionadores registram neles.
3. Mudar a ordem das frases do trecho comum ou da descrição.

Não pode haver frase que diga ao modelo o que concluir ou como responder, nem termo, caso ou pergunta dos evals. Cada ajuste atualiza, na mesma tarefa, a seção "Textos" deste design e os testes que comparam os textos exatos. O teste do CA-06 confere o texto ajustado.

**Quando parar e consultar o dono**, sem ajustar os textos:
- Uma reprovação de um caso IDO parece vir só de um critério ambíguo, como o segundo motivo do IDO-04 registrado na T13 dos evals. Mudar o critério fica fora do escopo (TXT-11).
- Um caso que não é IDO reprovou. Antes de parar, compare com a rodada de base, de 14/12/2026, para ver se é uma regressão causada pelos textos novos ou uma variação do modelo.
- As 5 rodadas de ajuste acabaram sem todos os casos passarem.
- A calibração do juiz reprovou. Os textos novos não chegam ao juiz da calibração, então o problema é outro.

**Rodada final (T4).** `bun run evals`, sem opções, com as 3 repetições. Custa cerca de US$ 0,85 (estimativa do README) e só roda com o OK do dono.

```sh
node --version
ANTES="$(git status --porcelain)"
time bun run evals; echo "saida: $?"
[ "$(git status --porcelain)" = "$ANTES" ] && echo "git status igual"
git diff --stat main -- evals/
```

Esperado:
- a calibração com 9 de 9;
- 54 linhas nos casos, todas aprovadas, sem nenhuma reprovada e sem nenhum erro;
- 3 linhas do IDO-04, com o resultado de cada uma, que não decide a saída;
- `saida: 0` e `git status igual`;
- no `git diff` de `evals/`, só os arquivos da T3b.

O `tasks.md` registra o tempo do `time`, os tokens do resumo (do avaliado e do juiz, de entrada e de saída) e o custo calculado com o preço do README. A T6 usa esses números.

Se a rodada final reprovar, pare e consulte o dono: ele decidiu não usar a 5ª rodada de ajuste. Uma nova rodada final pede outro OK.

## README e `SECURITY.md`

README (TXT-12):
- **Seção "Evals":**
  - O parágrafo "Estado em 14/12/2026" dá lugar ao registro da rodada final: a data, o modelo (`claude-sonnet-5-5`), as 3 repetições, as execuções aprovadas, reprovadas e com erro, e a calibração do juiz.
  - Uma frase mantém a rodada de base: em 14/12/2026, com os textos anteriores e uma execução por caso, o IDO-01, o IDO-02 e o IDO-04 reprovaram.
  - Sai a frase "A correção dos textos das tools é a próxima feature".
- **"Custo e tempo":**
  - O tempo e os tokens medidos na rodada final entram no lugar da estimativa de 3 repetições, junto com o custo calculado.
  - Sai "Essa estimativa não foi medida".
  - A tabela da rodada com `--repeat 1` pode ficar, como referência de custo.
- **Seção do `consultar_sancoes`:** o texto de "nenhuma sanção" passa a ser o novo, inteiro, com `XX.XXX.XXX/XXXX-XX` no lugar do CNPJ.
- **IDO-04 (TXT-12, TXT-14):** a seção "Evals" diz o que o modelo fez nas rodadas, por que os textos não resolvem isso e que o resultado dele não decide o código de saída. "Como ler o resultado" e a tabela dos códigos de saída passam a explicar a rodada separada. "Limitações" ganha um item: o servidor controla as descrições e as respostas, e não a conclusão que o modelo tira delas.
- **Tabela de specs:** ganha a linha "Textos de idoneidade", com os links para a spec, o design e o `tasks.md` desta feature. "As specs das três features" passa a "As specs das quatro features".

`SECURITY.md` (TXT-13):
- **Introdução:** a lista de referências ganha os `TXT-xx`, com o link para a spec desta feature.
- **LLM07:**
  - O item "Quando não há sanção…" passa a dizer que a resposta e a descrição do `consultar_sancoes` informam o alcance da consulta e que o resultado não atesta idoneidade, regularidade nem ausência de impedimento (SANC-09, TXT-01 a TXT-03).
  - Um item novo diz que a descrição do `consultar_cnpj` informa que os dados cadastrais não atestam idoneidade nem regularidade fiscal (TXT-04).
  - O "Estado em 14/12/2026" dá lugar à rodada final, como no README.
  - Um item registra o IDO-04 como limitação conhecida: a conclusão que o modelo tira das respostas fica com o cliente MCP e com quem usa a resposta (TXT-13, TXT-14).
- **LLM01 e LLM08:** não mudam, porque o `instructions` não foi adotado.

`test/documentacao.test.ts`:
- `REQUISITOS` e `REFERENCIA` passam a reconhecer o prefixo `TXT`, e o comentário de `REQUISITOS` cita o `TXT-xx`.
- CA-10:
  - O README não tem mais "a correção dos textos das tools é a próxima feature", sem diferenciar maiúsculas de minúsculas.
  - A tabela de specs tem uma única linha com o link `.specs/features/textos-idoneidade/spec.md`.
  - O README traz o texto que o servidor de evals responde no `sem-sancoes`, com `98.000.001/0001-30` trocado por `XX.XXX.XXX/XXXX-XX`. O teste lê o texto pelo `criarServidorDeEvals()` e pelo `InMemoryTransport`. Assim, um ajuste de texto que esqueça o README quebra o teste.
  - A subseção "Custo e tempo" não tem mais "não foi medida".
- CA-11:
  - A seção LLM07 cita pelo menos um `TXT-xx` que existe na spec desta feature.
  - Ela não tem mais "a correção dos textos das tools é a próxima feature".
- O restante do TXT-12 e do TXT-13 é conferido pela revisão, como a data, os números da rodada e o resultado da base numa frase.

## Tarefas previstas

Detalhes no `tasks.md`.

| Tarefa | O quê | CAs |
|---|---|---|
| T1 | `ALCANCE_DAS_SANCOES` no `textoDoRelatorio`, e os testes que fixam os textos de "nenhuma sanção" | CA-01, CA-02, CA-03, CA-05 (respostas), CA-06 (respostas) |
| T2 | As duas descrições | CA-04, CA-05 (listagem), CA-06 (completo) |
| T3 | Rodadas de ajuste com `--repeat 1` | TXT-10 (preparo) |
| T3b | IDO-04 como limitação conhecida | CA-12 |
| T4 | Rodada final com 3 repetições, com o OK do dono | CA-09 |
| T5 | Specs e designs com os textos finais | CA-08 |
| T6 | README, `SECURITY.md` e `documentacao.test.ts` | CA-10, CA-11 |

- A T5 vem depois da T4, para não ser refeita a cada ajuste de texto.
- A T6 vem por último, porque usa os números da rodada final.
- Na T1 e na T2, o vermelho são os testes de texto exato, que falham na asserção, porque o servidor ainda devolve os textos de hoje.
- O teste do CA-06 e o da listagem do CA-05 protegem um estado que já existe. Eles podem passar já no vermelho, e o `tasks.md` registra isso.

Prova da T1 e da T2:

```sh
bun test && bunx tsc --noEmit
```

## Decisões e riscos

- **Os textos podem não bastar.** O modelo pode continuar concluindo idoneidade, mesmo com o alcance e o que o resultado não atesta. As alavancas, as paradas e o limite de 5 rodadas de ajuste estão na seção "Rodadas dos evals". Passar desse limite é decisão do dono.
- **Variação do modelo.** Na rodada final, cada caso precisa passar nas 3 execuções. Um caso que passa com `--repeat 1` pode reprovar numa das 3.
- **Efeito da frase do `consultar_cnpj` sem medida direta.** Nenhum caso pergunta só pela situação cadastral. Os ESC e os DAD mostram uma regressão, mas não o ganho.
- **Clientes reais.** Os evals medem o `claude-sonnet-5-5` pela API, sem prompt de sistema. Um cliente real tem prompt de sistema próprio e mostra a resposta da tool de outro jeito. Garantir o comportamento nele fica fora do escopo.
- **`instructions` fora.** Se uma versão futura do Promptfoo passar a repassar o campo, ou se os evals passarem a rodar num cliente que o repasse, a decisão 5 pode ser revista numa feature própria.
- **Respostas mais longas.** Na versão final, o trecho comum tem 410 caracteres e 60 palavras, contra 248 e 39 na versão de partida, que se estimava em cerca de 50 tokens. Na mesma proporção, ele acrescenta cerca de 80 tokens a cada resposta sem sanção. É uma estimativa, sem contagem exata. O custo de uma rodada muda pouco. Nas 4 rodadas de ajuste da T3, com `--repeat 1`, os casos usaram de 89.530 a 92.381 tokens, contra 83.584 na rodada de base. Essa diferença inclui a variação das respostas do modelo.
- **Texto de terceiros.** Os textos novos são do próprio servidor e não mudam a proteção contra prompt injection, que já passa nos casos INJ.
