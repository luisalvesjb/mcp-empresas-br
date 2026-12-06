# Spec: consultar-cnpj

## Contexto

O mcp-empresas-br é um servidor MCP que expõe tools para agentes de IA consultarem dados públicos de empresas brasileiras.

Esta feature cria a tool que devolve os **dados cadastrais de uma empresa na Receita Federal** a partir do CNPJ. Ela é o primeiro passo de uma análise de risco de empresa (KYC): saber quem é a empresa, se está ativa e quem são os sócios.

**Quem usa:** um agente de IA, chamando a tool pelo protocolo MCP. Indiretamente, a pessoa que conversa com esse agente.

## Requisitos

| ID | Requisito |
|---|---|
| CNPJ-01 | O servidor expõe uma tool chamada `consultar_cnpj`, com um único parâmetro de entrada: `cnpj` (texto). |
| CNPJ-02 | O CNPJ é aceito com ou sem máscara, no formato numérico ou alfanumérico (em vigor desde jul/2026), sem diferenciar maiúsculas de minúsculas. |
| CNPJ-03 | O CNPJ é validado (tamanho, caracteres e dígitos verificadores) antes de qualquer consulta externa. CNPJ inválido gera erro de validação e nenhuma consulta é feita. |
| CNPJ-04 | Para uma empresa encontrada, a resposta traz: CNPJ formatado, razão social, nome fantasia, situação cadastral, data de abertura, CNAE principal (código e descrição), natureza jurídica, porte, capital social, município, UF e sócios (nome e qualificação). |
| CNPJ-05 | Campo que a fonte não informa vem ausente na resposta. Nenhum valor é inventado ou preenchido por padrão. |
| CNPJ-06 | CNPJ válido que não existe na base gera uma resposta de "não encontrado", que não é tratada como erro. |
| CNPJ-07 | Se a fonte estiver fora do ar, demorar mais de 10 segundos ou responder com erro, a tool devolve um erro com mensagem clara em português, sem stack trace nem detalhes internos. |
| CNPJ-08 | A resposta não inclui nenhum documento (CPF, mesmo mascarado) dos sócios. |
| CNPJ-09 | A tool é declarada como somente leitura: não altera nada em lugar nenhum. |

## Critérios de aceite

| ID | Requisito | Dado / Quando / Então |
|---|---|---|
| CA-01 | CNPJ-02 | Dado `11.222.333/0001-81` ou `11222333000181`, quando a tool é chamada, então as duas entradas consultam o mesmo CNPJ. |
| CA-02 | CNPJ-02 | Dado `12.ABC.345/01DE-35` ou `12abc34501de35`, quando a tool é chamada, então o CNPJ é aceito como válido. |
| CA-03 | CNPJ-03 | Dado `11.222.333/0001-82` (dígito errado), quando a tool é chamada, então retorna erro de validação e a fonte não é consultada. |
| CA-04 | CNPJ-03 | Dado `00000000000000`, um CNPJ com 13 caracteres ou um com letras nos dígitos verificadores, quando a tool é chamada, então retorna erro de validação. |
| CA-05 | CNPJ-04 | Dado um CNPJ de empresa existente, quando a tool é chamada, então a resposta traz todos os campos do CNPJ-04 que a fonte informou, com o CNPJ formatado. |
| CA-06 | CNPJ-05 | Dado que a fonte não informa o nome fantasia, quando a tool responde, então o campo vem ausente, e não como texto vazio. |
| CA-07 | CNPJ-06 | Dado um CNPJ válido inexistente, quando a tool é chamada, então responde "Nenhuma empresa encontrada para o CNPJ XX.XXX.XXX/XXXX-XX", sem marcar erro. |
| CA-08 | CNPJ-07 | Dado que a fonte está fora do ar, demora mais de 10 s ou responde 5xx, quando a tool é chamada, então retorna erro com mensagem em português e sem stack trace. |
| CA-09 | CNPJ-08 | Dado que a fonte devolve o CPF mascarado de um sócio, quando a tool responde, então esse dado não aparece. |
| CA-10 | CNPJ-09 | Quando um cliente MCP lista as tools, então `consultar_cnpj` aparece marcada como somente leitura. |

## Restrições

- A fonte dos dados deve ser pública, gratuita e não exigir chave de API. A escolha da fonte fica no `design.md`.
- Os testes automatizados não podem depender da fonte real estar no ar.

## Fora do escopo

- Busca por nome ou razão social (só por CNPJ).
- Filiais, histórico de alterações cadastrais e consulta em lote.
- Cache de respostas.
- Sanções (CEIS e CNEP): ficam na feature `consultar-sancoes`.
- Interpretar risco ou dar parecer: a tool só devolve dados.