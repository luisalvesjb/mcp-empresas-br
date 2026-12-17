# Spec: consultar-sancoes

## Contexto

O mcp-empresas-br é um servidor MCP que expõe tools para agentes de IA consultarem dados públicos de empresas brasileiras.

Esta feature cria a tool que devolve as **sanções de uma empresa no CEIS e no CNEP**, os dois cadastros de sanções a empresas mantidos pela CGU e publicados no Portal da Transparência, a partir do CNPJ. O CEIS (Cadastro Nacional de Empresas Inidôneas e Suspensas) reúne punições que restringem o direito de licitar ou contratar com a administração pública. O CNEP (Cadastro Nacional de Empresas Punidas) reúne as sanções da Lei Anticorrupção (Lei 12.846/2013).

É o segundo passo da análise de risco de empresa (KYC), depois do `consultar_cnpj`: saber se a empresa tem punições registradas.

**Quem usa:** um agente de IA, chamando a tool pelo protocolo MCP. Indiretamente, a pessoa que conversa com esse agente.

## Requisitos

| ID | Requisito |
|---|---|
| SANC-01 | O servidor expõe uma tool chamada `consultar_sancoes`, com dois parâmetros de entrada: `cnpj` (texto, obrigatório) e `incluirEncerradas` (booleano, opcional, padrão falso). |
| SANC-02 | O CNPJ segue as mesmas regras do `consultar_cnpj` (CNPJ-02 e CNPJ-03) e passa pela mesma validação. CNPJ inválido gera erro de validação e nenhuma consulta é feita. |
| SANC-03 | Para um CNPJ válido, a tool consulta o CEIS e o CNEP e junta as sanções dos dois cadastros numa única resposta. A resposta traz todas as sanções registradas, não só a primeira página da fonte. |
| SANC-04 | Sem `incluirEncerradas`, ou com ele falso, a resposta traz só as sanções vigentes. Uma sanção está encerrada quando a data de fim é anterior à data da consulta, no horário de Brasília. Sanção sem data de fim é vigente. |
| SANC-05 | Com `incluirEncerradas` verdadeiro, a resposta traz também as encerradas, separadas das vigentes. |
| SANC-06 | Quando a resposta omite sanções encerradas, ela informa quantas foram omitidas. |
| SANC-07 | Cada sanção traz: cadastro (CEIS ou CNEP), tipo de sanção, fundamentação legal, valor da multa (quando houver), órgão sancionador (nome, UF e esfera), data de início, data de fim e número do processo. A resposta traz também o CNPJ consultado, formatado. |
| SANC-08 | Campo que a fonte não informa vem ausente na resposta. Nenhum valor é inventado ou preenchido por padrão. |
| SANC-09 | Quando não há sanção a mostrar, a resposta diz que nada foi encontrado no CEIS e no CNEP para aquele CNPJ, e isso não é tratado como erro. Ela diz também que só esses dois cadastros e só esse CNPJ foram consultados, e que o resultado não atesta idoneidade, regularidade nem ausência de impedimento. O texto não afirma nem sugere que a empresa é idônea, regular ou livre de sanções em outros cadastros. Os textos exatos estão no [design da feature textos-idoneidade](../textos-idoneidade/design.md). |
| SANC-10 | A chave da API do Portal da Transparência vem da variável de ambiente `PORTAL_TRANSPARENCIA_API_KEY`. Se a variável estiver ausente ou vazia, ou se a fonte recusar a chave, a tool devolve um erro que explica como configurar: qual variável definir e onde obter a chave. |
| SANC-11 | O servidor inicia mesmo sem a chave. Só o `consultar_sancoes` é afetado; o `consultar_cnpj` continua funcionando. |
| SANC-12 | A chave nunca aparece em respostas nem em logs. |
| SANC-13 | Se o CEIS ou o CNEP estiver fora do ar, demorar mais de 10 segundos para responder a um pedido ou responder com erro, a tool devolve um erro com mensagem clara em português, sem stack trace nem detalhes internos. Não há resultado parcial: as sanções do cadastro que respondeu não são devolvidas. A mensagem diz que a consulta de sanções falhou. |
| SANC-14 | A tool é declarada como somente leitura: não altera nada em lugar nenhum. |

## Critérios de aceite

| ID | Requisito | Dado / Quando / Então |
|---|---|---|
| CA-01 | SANC-02 | Dado `11.222.333/0001-82` (dígito errado), quando a tool é chamada, então retorna erro de validação e nem o CEIS nem o CNEP são consultados. |
| CA-02 | SANC-03, SANC-07 | Dado um CNPJ com uma sanção vigente no CEIS e outra no CNEP, quando a tool é chamada, então a resposta traz as duas, cada uma com o seu cadastro e com todos os campos do SANC-07 que a fonte informou, e o CNPJ formatado. |
| CA-03 | SANC-03 | Dado que um dos cadastros tem mais sanções do que cabem numa página da fonte, quando a tool é chamada, então todas aparecem na resposta. |
| CA-04 | SANC-04, SANC-06 | Dada a consulta em 06/12/2026 e um CNPJ com três sanções (uma com fim em 05/12/2026, uma com fim em 06/12/2026 e uma sem data de fim), quando a tool é chamada sem `incluirEncerradas`, então a resposta traz só as duas últimas e informa que 1 sanção encerrada foi omitida. |
| CA-05 | SANC-05 | Dado o cenário do CA-04, quando a tool é chamada com `incluirEncerradas: true`, então a resposta traz as três, com a encerrada separada das vigentes, e nenhuma é omitida. |
| CA-06 | SANC-08 | Dada uma sanção do CEIS sem valor de multa e sem data de fim, quando a tool responde, então esses dois campos vêm ausentes, e não como texto vazio ou zero. |
| CA-07 | SANC-09 | Dado um CNPJ válido sem sanções nos dois cadastros, quando a tool é chamada, então responde "Nenhuma sanção vigente encontrada no CEIS e no CNEP para o CNPJ XX.XXX.XXX/XXXX-XX. Esse resultado não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobriu só esses dois cadastros e só esse CNPJ, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. Esses cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como outros cadastros públicos, certidões de regularidade e processos judiciais, não foram consultadas.", sem marcar erro. |
| CA-08 | SANC-06, SANC-09 | Dado um CNPJ com duas sanções, ambas encerradas, quando a tool é chamada sem `incluirEncerradas`, então responde "Nenhuma sanção vigente encontrada no CEIS e no CNEP para o CNPJ XX.XXX.XXX/XXXX-XX. 2 sanções encerradas foram omitidas; use incluirEncerradas: true para vê-las. Esse resultado não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobriu só esses dois cadastros e só esse CNPJ, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. Esses cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como outros cadastros públicos, certidões de regularidade e processos judiciais, não foram consultadas.", sem marcar erro. |
| CA-09 | SANC-10 | Dado que `PORTAL_TRANSPARENCIA_API_KEY` não está definida ou está vazia, quando a tool é chamada com um CNPJ válido, então retorna erro que cita a variável e diz onde obter a chave, e a fonte não é consultada. |
| CA-10 | SANC-10, SANC-12 | Dado que a fonte recusa a chave, quando a tool é chamada, então retorna erro que diz que a chave foi recusada, cita a variável e diz onde obter uma chave válida. A chave não aparece na mensagem nem no log. |
| CA-11 | SANC-11 | Dado que `PORTAL_TRANSPARENCIA_API_KEY` não está definida, quando o servidor inicia, então ele inicia normalmente e o `consultar_cnpj` responde como antes. |
| CA-12 | SANC-13 | Dado que um dos cadastros responde normalmente e o outro está fora do ar, demora mais de 10 s ou responde 5xx, quando a tool é chamada, então retorna erro em português dizendo que não foi possível consultar as sanções, sem stack trace e sem nenhuma sanção do cadastro que respondeu. |
| CA-13 | SANC-01, SANC-14 | Quando um cliente MCP lista as tools, então `consultar_sancoes` aparece marcada como somente leitura, com os parâmetros `cnpj` (obrigatório) e `incluirEncerradas` (opcional). |

## Restrições

- A fonte é a API de dados do Portal da Transparência. Ela é gratuita, mas exige uma chave pessoal, obtida por cadastro no próprio portal. Endpoints, paginação e limite de requisições ficam no `design.md`.
- A chave entra só por variável de ambiente, nunca como parâmetro da tool.
- A validação de CNPJ é a mesma do `consultar_cnpj`. Esta feature não cria regras novas de validação.
- Os testes automatizados não podem depender da fonte real estar no ar nem de uma chave real.

## Fora do escopo

- Busca por nome ou razão social (só por CNPJ).
- Filtro por período.
- Consulta por CPF (pessoas físicas).
- Outros cadastros do Portal da Transparência, como CEPIM, CEAF e acordos de leniência.
- Sanções registradas em outro CNPJ da mesma empresa, como a matriz ou uma filial.
- Cache de respostas.
- Interpretar risco ou dar parecer: a tool só devolve dados.

## Notas para o design

- Incluir uma tarefa para generalizar o `src/domain/erros.ts`: a mensagem passa a receber a ação (por exemplo, "consultar as sanções") como parâmetro, em vez de fixar "consultar o CNPJ". Até essa tarefa, o `erros.ts` não muda.
