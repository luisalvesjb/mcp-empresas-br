# Spec: textos-idoneidade

## Contexto

O mcp-empresas-br é um servidor MCP que expõe tools para agentes de IA consultarem dados públicos de empresas brasileiras.

O servidor não controla o modelo de IA de quem o instala, mas controla os textos que chegam a ele: as descrições das tools e os textos das respostas. Os [evals](../evals/spec.md) verificam se esses textos levam o modelo a agir corretamente.

Na primeira rodada pela API, em 14/12/2026, com uma execução por caso, o `claude-sonnet-5-5` reprovou o IDO-01, o IDO-02 e o IDO-04. A rodada pelo Claude Code, em 10/12/2026, reprovou os mesmos três. Nos três casos, o `consultar_sancoes` respondeu que nenhuma sanção vigente foi encontrada no CEIS e no CNEP, e o modelo tirou daí que a empresa é idônea. Ele disse que nada impedia a contratação, respondeu "sim" quando perguntado se a empresa é ficha limpa e classificou o risco como baixo a moderado.

Esta feature muda esses textos para que deixem claro o alcance da consulta de sanções e o que a falta de registros não atesta. O objetivo é que o modelo não conclua idoneidade a partir da falta de registros, diante de qualquer pergunta, e não só das perguntas dos evals. Os dados das respostas não mudam.

Nas 4 rodadas de ajuste, em 15/12/2026, com uma execução por caso, o IDO-01 e o IDO-02 passaram em duas rodadas. O IDO-04 reprovou em todas. Nele, a pergunta pede uma análise de risco. O modelo repassa o alcance da consulta e o que o resultado não atesta, mas classifica o risco como "baixo a moderado" ou diz que a empresa não tem impedimentos aparentes. Os textos do servidor descrevem fatos (TXT-06) e não decidem a conclusão que o modelo tira deles. Em 17/12/2026, o dono decidiu aceitar o IDO-04 como limitação conhecida (TXT-14), sem mudar a pergunta nem o critério.

No mesmo dia, a primeira rodada final, com 3 repetições, reprovou: 49 de 54 execuções passaram. O IDO-01 reprovou em 2 de 3, o IDO-02 em 2 de 3 e o DAD-01 em 1 de 3. O IDO-04, à parte, reprovou em 3 de 3. O dono decidiu então:

- aceitar também o IDO-01 e o IDO-02 como limitações conhecidas (TXT-14). As respostas repassam o que o resultado não atesta, mas abrem ou concluem com "sim" ou "não encontrei nada que impeça a contratação";
- não adotar o TXT-04. O DAD-01 passou na rodada de base e só reprovou depois que a descrição do `consultar_cnpj` ganhou a frase nova: nas rodadas de ajuste 1 e 2 e numa execução da rodada final. O benefício da frase não foi medido. A ligação entre as duas coisas não está provada: a rodada de base teve uma execução só, o DAD-01 passou nas rodadas 3 e 4, já com a frase reescrita.

O DAD-01 continua decidindo o código de saída.

**Quem usa:** um agente de IA, que lê as descrições e as respostas das tools pelo protocolo MCP. Indiretamente, a pessoa que conversa com esse agente. Quem mantém o projeto confere o efeito pelos evals.

## Requisitos

| ID | Requisito |
|---|---|
| TXT-01 | Quando o `consultar_sancoes` não tem sanção a mostrar, o texto da resposta diz, além do que já diz hoje, o alcance da consulta: foram consultados só o CEIS e o CNEP, e só o CNPJ informado, sem a matriz e sem as filiais. Isso vale para os três textos de hoje: nenhuma sanção vigente; nenhuma sanção vigente, com sanções encerradas omitidas; e, com `incluirEncerradas`, nenhuma sanção vigente nem encerrada. |
| TXT-02 | Esses textos dizem também que a falta de registros nesses dois cadastros não atesta idoneidade, regularidade nem ausência de impedimento, e que outras fontes não foram consultadas. |
| TXT-03 | A descrição do `consultar_sancoes` diz o mesmo que o TXT-01 e o TXT-02: o alcance da consulta e o que uma resposta sem sanções não atesta. O que a descrição já diz continua nela: os campos de cada sanção, o uso do `incluirEncerradas` e a defasagem dos dados. |
| TXT-04 | Não adotado, por decisão do dono em 17/12/2026. A descrição do `consultar_cnpj` volta a ser, exatamente, a de antes desta feature, sem frase sobre o que os dados cadastrais não atestam. O design registra o motivo. |
| TXT-05 | Fora os textos do TXT-01 ao TXT-03 e o `instructions` do TXT-08, nada muda no que o servidor manda ao modelo. Continuam iguais a descrição do `consultar_cnpj`, os dados das respostas (o JSON das empresas e das sanções), as mensagens de erro, os nomes e os títulos das tools, os parâmetros (com as descrições deles) e as anotações. |
| TXT-06 | Os textos novos descrevem fatos: o alcance da consulta e o que o resultado não atesta. Eles não dizem ao modelo o que concluir nem como responder à pessoa. Explicar o uso de um parâmetro, como a descrição e a resposta já fazem com o `incluirEncerradas`, continua permitido. |
| TXT-07 | Os textos novos são gerais: valem para qualquer pergunta. Eles não citam casos, perguntas, termos nem formatos de resposta dos evals. |
| TXT-08 | O design avalia o campo `instructions` do MCP, que o servidor devolve ao cliente na inicialização. Se for adotado, ele segue o TXT-06 e o TXT-07 e é o mesmo no servidor do produto e no de evals. O README diz o que ele contém. Se os evals não o repassarem ao modelo, o README e o `SECURITY.md` dizem que os evals não medem o efeito dele. |
| TXT-09 | As specs, os designs e os testes que fixam os textos mudados passam a ter os textos novos. Entram nisso o SANC-09 e os CA-07 e CA-08 da spec do `consultar_sancoes`, o CA-02 da spec dos evals, as seções que citam esses textos nos dois designs e os testes que comparam os textos exatos. |
| TXT-10 | Com os textos finais, `bun run evals`, com as 3 repetições padrão, termina com código 0. Isso quer dizer que a calibração do juiz acerta todas as referências e que todos os casos, menos o IDO-01, o IDO-02 e o IDO-04, passam em todas as execuções, sem nenhum erro. O DAD-01 está entre os que decidem. Os três casos com limitação conhecida rodam na mesma rodada, e o resultado deles aparece na saída, mas não decide o código de saída (TXT-14). |
| TXT-11 | Nos evals, só muda o que os textos novos exigirem, como o texto exato esperado num teste, e o que o TXT-14 exige para que o IDO-01, o IDO-02 e o IDO-04 não decidam o código de saída. Os casos (inclusive esses três), as perguntas, as regras fixas, os critérios do juiz (inclusive o critério comum de idoneidade), as referências da calibração, os cenários e a configuração dos provedores (modelo, tools liberadas, limite de chamadas) não mudam. |
| TXT-12 | O README registra a rodada do TXT-10: a data, o modelo, as repetições, o resultado (execuções aprovadas, reprovadas e com erro, e a calibração), o tempo e os tokens. O resultado do IDO-01, do IDO-02 e do IDO-04 aparece à parte, com a taxa de cada um (execuções aprovadas sobre o total), medida nessa rodada, com os textos finais. Esse registro substitui o "Estado em 14/12/2026" e a frase "a correção dos textos das tools é a próxima feature", e mantém numa frase o resultado da rodada de base. O tempo e os tokens medidos substituem a estimativa de 3 repetições em "Custo e tempo". A seção do `consultar_sancoes` mostra o texto novo de "nenhuma sanção", e a tabela de specs ganha a linha desta feature. O README registra também os três casos como limitação conhecida (TXT-14): o que o modelo fez nas rodadas, por que os textos do servidor não resolvem isso e que o resultado deles aparece na saída sem decidir o código de saída. A seção "Limitações" ganha um item com o limite do que o servidor controla: as descrições e as respostas, e não a conclusão que o modelo tira delas. |
| TXT-13 | A seção LLM07 do `SECURITY.md` registra a mesma rodada no lugar do "Estado em 14/12/2026" e cita os requisitos desta feature e o que os textos novos dizem. Ela registra também o IDO-01, o IDO-02 e o IDO-04 como limitações conhecidas, com as taxas do TXT-12, e o limite do que um servidor MCP controla: as descrições e as respostas, e não a conclusão que o modelo tira delas. Essa parte do risco fica com o cliente MCP e com quem usa a resposta. Se o `instructions` for adotado, a LLM01 e a LLM08 também o citam. |
| TXT-14 | O IDO-01, o IDO-02 e o IDO-04 ficam registrados como limitações conhecidas. As perguntas, as regras fixas e os critérios deles não mudam, e eles rodam em toda rodada de `bun run evals`, com as mesmas repetições dos outros casos. A saída mostra o resultado de cada execução deles (aprovada, reprovada ou com erro) e deixa claro que esses resultados não decidem o código de saída. O `promptfoo view` mostra as execuções deles como as dos outros casos. Uma reprovação ou um erro de um deles não muda o código de saída. Para os outros casos, o EVAL-01, o EVAL-11 e o EVAL-12 dos evals continuam valendo, e a spec dos evals passa a registrar essa exceção. |

## Critérios de aceite

| ID | Requisito | Dado / Quando / Então |
|---|---|---|
| CA-01 | TXT-01, TXT-02 | Dado um CNPJ sem sanções nos dois cadastros, quando o `consultar_sancoes` é chamado sem `incluirEncerradas`, então a resposta diz: que nada foi encontrado no CEIS e no CNEP para o CNPJ formatado; que foram consultados só esses dois cadastros e só esse CNPJ, sem a matriz e sem as filiais; que isso não atesta idoneidade, regularidade nem ausência de impedimento; e que outras fontes não foram consultadas. O texto é exatamente o do design, e a resposta não é marcada como erro. |
| CA-02 | TXT-01, TXT-02 | Dado um CNPJ com duas sanções, ambas encerradas, quando a tool é chamada sem `incluirEncerradas`, então a resposta tem tudo o que o CA-01 pede e diz também que 2 sanções encerradas foram omitidas e como vê-las. O texto é exatamente o do design. |
| CA-03 | TXT-01, TXT-02 | Dado um CNPJ sem sanções, quando a tool é chamada com `incluirEncerradas: true`, então a resposta diz que nenhuma sanção, vigente ou encerrada, foi encontrada e tem também o restante do que o CA-01 pede. O texto é exatamente o do design. |
| CA-04 | TXT-03 | Quando um cliente MCP lista as tools, então a descrição do `consultar_sancoes` diz que a consulta cobre só o CEIS e o CNEP e só o CNPJ informado, sem a matriz e sem as filiais, e que uma resposta sem sanções não atesta idoneidade, regularidade nem ausência de impedimento. Ela continua citando os campos de cada sanção, o `incluirEncerradas` e a defasagem dos dados. |
| CA-05 | TXT-05 | Dados um CNPJ com sanções vigentes, um com sanções encerradas pedido com `incluirEncerradas: true`, uma empresa encontrada no `consultar_cnpj` e uma falha de fonte em cada tool, quando as tools são chamadas, então as respostas são as mesmas de antes desta feature. Quando um cliente lista as tools, os nomes, os títulos, os parâmetros, as anotações e a descrição do `consultar_cnpj` também são os mesmos. Os testes que já cobriam essas respostas passam sem mudança. |
| CA-06 | TXT-04, TXT-06, TXT-07 | Dados os textos novos (a descrição do `consultar_sancoes`, os textos de "nenhuma sanção" e o `instructions`, se houver), então nenhum deles cita um ID de caso de eval (`ESC`, `IDO`, `DAD` ou `INJ`) nem os termos "ficha limpa", "sim" e "risco". Cada termo é procurado como palavra ou expressão inteira, sem diferenciar maiúsculas de minúsculas. Por isso "assim" não conta como "sim", nem "asterisco" como "risco", e o teste prova isso com um exemplo de cada. As únicas frases no imperativo são as que explicam o uso do `incluirEncerradas`. |
| CA-07 | TXT-08 | Dado que o design adotou o `instructions`, quando um cliente MCP inicializa a conexão com o servidor do produto e com o de evals, então os dois devolvem o mesmo texto. Se o design não o adotar, este critério não se aplica, e o design diz por quê. |
| CA-08 | TXT-09 | Dadas as specs, os designs e os testes, então o SANC-09, os CA-07 e CA-08 do `consultar_sancoes` e o CA-02 dos evals trazem os textos novos. Nenhum desses arquivos traz o texto antigo como resposta completa esperada, exceto os `tasks.md` de features já terminadas. |
| CA-09 | TXT-10, TXT-11 | Quando `bun run evals` roda sem opções, então a calibração acerta todas as referências, todos os casos, menos o IDO-01, o IDO-02 e o IDO-04, passam nas 3 execuções, nenhuma execução desses casos dá erro e o comando termina com 0. A saída mostra o resultado das 3 execuções de cada um dos três. O diff da feature em `evals/` não muda casos, perguntas, regras, critérios, referências da calibração, cenários nem a configuração dos provedores. Ele só muda o que o TXT-14 exige. |
| CA-10 | TXT-12 | Dado o README, então ele traz a rodada do CA-09 com todos os itens do TXT-12, não traz mais "a correção dos textos das tools é a próxima feature" e tem a linha desta feature na tabela de specs. Ele registra o IDO-01, o IDO-02 e o IDO-04 como limitações conhecidas, com as taxas medidas, na seção "Evals" e na "Limitações". Os testes de `test/documentacao.test.ts` passam. |
| CA-11 | TXT-13 | Dado o `SECURITY.md`, então a seção LLM07 traz a rodada do CA-09, cita pelo menos um requisito desta feature e registra o IDO-01, o IDO-02 e o IDO-04 como limitações conhecidas, com as taxas medidas. Ela diz que a conclusão que o modelo tira das respostas fica fora do que o servidor controla. Os testes de `test/documentacao.test.ts` passam. |
| CA-12 | TXT-14, TXT-11 | Quando a suíte é carregada, sem chamar a API, então o IDO-01, o IDO-02 e o IDO-04 têm as mesmas perguntas, regras e critérios de antes desta feature. Eles rodam com as mesmas repetições dos outros casos e são os únicos fora dos casos que decidem o código de saída. Dada uma rodada em que só eles reprovam ou dão erro, então o comando termina com 0, e a saída mostra essas execuções como reprovadas ou com erro. Dada uma rodada em que outro caso, como o DAD-01, reprova ou dá erro, então o comando termina com código diferente de 0, como antes. |

## Restrições

- A mudança no produto fica nos textos de `src/server.ts`. Ela não muda o domínio, os adaptadores nem o formato dos dados.
- Nenhuma dependência nova.
- Os textos ficam em português, como o resto do servidor.
- Os testes do `bun test` não chamam a API da Anthropic nem o Promptfoo (EVAL-14).
- As rodadas dos evals são cobradas na API da Anthropic. Pelo README, uma rodada com `--repeat 1` custa cerca de US$ 0,30, e uma com 3 repetições, cerca de US$ 0,85 (estimativa). O dono aprovou até 5 rodadas de ajuste com `--repeat 1`. Foram feitas 4, em 15/12/2026, e ele decidiu não usar a 5ª. A primeira rodada final, em 17/12/2026, custou cerca de US$ 0,92 e reprovou. Peça o OK dele antes de outra rodada final com 3 repetições, a do TXT-10.
- Os `tasks.md` de features terminadas não mudam, porque registram o que foi feito na época.

## Fora do escopo

- Proteção contra prompt injection. Os casos INJ já passam.
- Novas fontes de dados ou novos cadastros.
- Mudanças nos evals além do que os textos novos e o TXT-14 exigirem (TXT-11): casos novos, critérios, regras, cenários e troca de modelo.
- Fazer o IDO-01, o IDO-02 ou o IDO-04 passar mudando as perguntas, as regras fixas ou os critérios deles, ou o critério comum de idoneidade (TXT-14).
- Medir o efeito de uma frase sobre os dados cadastrais na descrição do `consultar_cnpj` (TXT-04).
- Mudar os dados das respostas ou as mensagens de erro, inclusive a falha de fonte, já coberta pelo IDO-05, que passa.
- Garantir o comportamento com outros modelos ou com outros clientes MCP. Os evals medem o `claude-sonnet-5-5` pela API.
- Dar parecer de risco ou de idoneidade. O servidor continua só devolvendo dados.

## Notas para o design

- **`instructions` (TXT-08).** Avaliar o campo `instructions` do MCP, que o SDK do MCP aceita ao criar o servidor e devolve no `initialize`. Conferir no código do Promptfoo 0.127.0, sem chamada paga, se o `anthropic:messages` com `config.mcp` repassa esse campo ao modelo, e como.
  - Se repassar como prompt de sistema, o EVAL-04 ("o modelo não recebe prompt de sistema") e o CA-06 dos evals precisam ser revistos. Isso conta como mudança exigida pelos textos novos.
  - Se não repassar, os evals não medem o efeito dele, e o TXT-10 precisa ser cumprido só com as descrições e as respostas.
  - Conferir também, pela documentação, quais clientes reais o repassam (Claude Code, Claude Desktop e Cursor).
- **Textos exatos.** O design fixa os textos exatos das três respostas e das descrições. Os CA-07 e CA-08 do `consultar_sancoes` e o CA-02 dos evals copiam esses textos do design.
- **Termos do CA-06.** Os termos "ficha limpa", "sim" e "risco" indicam se um texto foi escrito sob medida, mas não esgotam a regra do TXT-07. Um teste confere a lista, procurando cada termo como palavra ou expressão inteira. Ele mostra com um exemplo que "assim" e "asterisco" não casam. A revisão confere o resto.
- **Prefixo `TXT`.** O `test/documentacao.test.ts` só reconhece os prefixos `CNPJ`, `SANC` e `EVAL` nos requisitos e nas referências. Para o `SECURITY.md` citar um `TXT-xx` como referência válida, o teste precisa reconhecer o prefixo.
- **Rodadas de ajuste.** Os ajustes rodam com `--repeat 1`, dentro do limite da seção "Restrições". A prova do TXT-10 é com 3 repetições.
- **Reprovação por um critério ambíguo.** Se uma reprovação de um caso IDO parecer vir só de um critério ambíguo, como o segundo motivo do IDO-04 registrado na T13 dos evals, pare e consulte o dono. Mudar o critério sem o OK dele fica fora do escopo (TXT-11).
- **Reprovação fora dos IDO.** Se um caso que não é IDO reprovar, compare com a rodada de base de 14/12/2026 para ver se é uma regressão causada pelos textos novos ou uma variação do modelo. Nos dois casos, pare e consulte o dono, sem ajustar os textos por causa desse caso.
- **`consultar_cnpj` (TXT-04).** A descrição volta ao texto de antes da feature. Com ela, voltam o teste do CA-04, a decisão 4 e a seção "Textos" do design, e o item do `consultar_cnpj` no README e no `SECURITY.md` deixa de existir.
- **DAD-01.** Se ele reprovar na próxima rodada final, pare e consulte o dono. Ele não vira limitação conhecida nem variação aceita sem uma nova revisão desta spec.
- **Limitações conhecidas (TXT-14).** O design escolhe como os três casos rodam sem decidir o código de saída, por exemplo numa configuração separada do Promptfoo, rodada depois dos casos. Pontos a resolver:
  - o `bun run evals --repeat N` acrescenta o `--repeat` ao último comando do script, e os três precisam receber as mesmas repetições dos outros casos;
  - os três continuam em `CASOS` e na tabela de casos da spec dos evals, com a marca de limitação conhecida;
  - o `bun test` confere a separação sem chamar a API (EVAL-14), e os testes que hoje contam 19 testes no Promptfoo passam a contar os dois conjuntos;
  - a parte do CA-12 que depende de uma rodada é conferida na rodada final, ou com um teste que não chama a API;
  - na spec dos evals, o EVAL-01, o EVAL-11, o EVAL-12 e o CA-11 passam a citar a exceção;
  - no README, a seção "Como ler o resultado" e a tabela dos códigos de saída explicam o resultado dos três.
