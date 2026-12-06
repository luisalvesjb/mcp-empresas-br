# Tasks: consultar-cnpj

Spec: [spec.md](./spec.md) · Design: [design.md](./design.md)

## Como executar

- Uma tarefa por vez, na ordem da tabela.
- Em cada tarefa, primeiro escreva os testes e veja-os falhar. Só depois implemente.
- A tarefa termina quando o comando de prova passa. Mostre o comando e a saída.
- O comando de prova tem duas partes. `bun test test/<arquivo>.test.ts` mostra que os testes da tarefa existem e passam. `bun test && bunx tsc --noEmit` é a regra do CLAUDE.md: a suíte inteira e os tipos continuam passando.
- Nenhum teste usa a rede.

## Resumo

| Tarefa | O quê | CAs | Depende de | Status |
|---|---|---|---|---|
| T1 | Projeto e validação de CNPJ | CA-01, CA-02, CA-03, CA-04 | — | pendente |
| T2 | Tipos, porta, erros e caso de uso | CA-03, CA-07, CA-08 | T1 | pendente |
| T3 | Adaptador BrasilAPI: sucesso e mapeamento | CA-05, CA-06, CA-09 | T2 | pendente |
| T4 | Adaptador BrasilAPI: não encontrado e falhas | CA-07, CA-08 | T3 | pendente |
| T5 | Servidor MCP e tool `consultar_cnpj` | CA-01, CA-06, CA-07, CA-08, CA-10 | T2 | pendente |
| T6 | Ponto de entrada stdio | — | T4, T5 | pendente |

## T1. Projeto e validação de CNPJ

**Cobre:** CA-01 (parte do domínio), CA-02, CA-03 (parte da validação), CA-04.

**Arquivos:** `package.json`, `tsconfig.json`, `src/domain/cnpj.ts`, `test/cnpj.test.ts`.

**Preparação:**
- Criar `package.json` e `tsconfig.json` com `strict: true`.
- Instalar `@modelcontextprotocol/sdk` e `zod`, e como dependências de desenvolvimento `typescript` e `@types/bun`. As quatro entram juntas para que o `bun` escolha versões do `zod` e do SDK compatíveis entre si.
- Pedir o OK do dono antes do `bun add`, como manda o CLAUDE.md.

**Testes (`test/cnpj.test.ts`):**
- CA-01: `11.222.333/0001-81` e `11222333000181` dão o mesmo `Cnpj`, `11222333000181`.
- CA-02: `12.ABC.345/01DE-35` e `12abc34501de35` são válidos e dão `12ABC34501DE35`.
- CA-03: `11.222.333/0001-82` é inválido, com a mensagem dos dígitos verificadores.
- CA-04: cada caso tem a sua mensagem:
  - `00000000000000`: todos os caracteres são iguais.
  - `1122233300018`: tamanho (recebidos: 13).
  - `12ABC34501DEAB`: os dígitos verificadores devem ser números.
- Fora dos CAs:
  - `1122233300018#` dá "use só letras e números".
  - `formatarCnpj` devolve `11.222.333/0001-81` e `12.ABC.345/01DE-35`.

**Prova:**
```sh
bun test test/cnpj.test.ts && bun test && bunx tsc --noEmit
```

## T2. Tipos, porta, erros e caso de uso

**Cobre:** CA-03 (a porta não é chamada), CA-07 (resultado `nao_encontrada`), CA-08 (resultado `falha_fonte`).

**Arquivos:** `src/domain/empresa.ts`, `src/domain/ports.ts`, `src/domain/erros.ts`, `src/domain/consultar-cnpj.ts`, `test/consultar-cnpj.test.ts`.

**Testes (`test/consultar-cnpj.test.ts`),** com uma porta falsa que conta as chamadas:
- CA-03: `11.222.333/0001-82` dá `cnpj_invalido`, e a porta não é chamada nenhuma vez.
- CA-07: a porta devolve `null` e o resultado é `nao_encontrada` com `11.222.333/0001-81`.
- CA-08: a porta lança `FonteIndisponivelError` e o resultado é `falha_fonte`, com a mesma mensagem do erro.
- Fora dos CAs:
  - Se a porta devolve uma `Empresa`, o resultado é `encontrada` com essa mesma empresa.
  - Se a porta lança outro erro, a promessa é rejeitada com esse erro.
  - Cada um dos 5 motivos de `FonteIndisponivelError` gera a mensagem da tabela do design.

**Prova:**
```sh
bun test test/consultar-cnpj.test.ts && bun test && bunx tsc --noEmit
```

## T3. Adaptador BrasilAPI: sucesso e mapeamento

**Cobre:** CA-05, CA-06, CA-09.

**Arquivos:** `src/adapters/brasilapi.ts`, `test/brasilapi.test.ts`, `test/fixtures/brasilapi-empresa.json`.

**Fixture:**
- Segue o formato real da BrasilAPI, com dados fictícios: nenhum nome de pessoa real.
- Tem dois sócios, um deles com `cnpj_cpf_do_socio: "***123456**"` e `cpf_representante_legal`.
- O `cnae_fiscal` tem zero à esquerda, por exemplo `111301`.

**Testes (`test/brasilapi.test.ts`),** com um `fetch` falso que responde 200:
- CA-05: a fixture vira a `Empresa` esperada (`toEqual` com todos os campos, CNPJ formatado e `cnaePrincipal.codigo` igual a `"0111301"`). A URL pedida termina em `/cnpj/v1/11222333000181`.
- CA-06: com `nome_fantasia` igual a `""`, `null` ou ausente, o objeto não tem a chave `nomeFantasia`.
- CA-09: no `JSON.stringify` do resultado não aparecem `***123456**` nem nenhuma chave com `cpf`.
- Fora dos CAs:
  - `capital_social: 0` continua 0.
  - `qsa: []` dá `socios: []`.
  - `qsa: null` faz o campo `socios` sumir.
  - Um sócio sem nome é descartado.

**Prova:**
```sh
bun test test/brasilapi.test.ts && bun test && bunx tsc --noEmit
```

## T4. Adaptador BrasilAPI: não encontrado e falhas

**Cobre:** CA-07 (404), CA-08.

**Arquivos:** `src/adapters/brasilapi.ts`, `test/brasilapi.test.ts`.

**Testes (`test/brasilapi.test.ts`):**
- CA-07: um 404 dá `null`.
- CA-08: cada falha dá o `FonteIndisponivelError` com o motivo certo:
  - `fetch` rejeita com `TypeError`: motivo `rede`.
  - `fetch` só termina quando o `signal` aborta, com `timeoutMs: 20`: motivo `tempo_esgotado`.
  - Respostas 500 e 503: motivo `resposta_http`.
- Fora dos CAs:
  - 429 dá `limite_requisicoes`, e 400 dá `resposta_http`.
  - 200 com corpo que não é JSON dá `resposta_invalida`, e 200 com `capital_social: "abc"` também.
  - Sem `timeoutMs`, o `fetch` recebe um `AbortSignal`.
  - Numa falha, o `console.error` (observado com `spyOn`) não recebe o corpo da resposta.

**Prova:**
```sh
bun test test/brasilapi.test.ts && bun test && bunx tsc --noEmit
```

## T5. Servidor MCP e tool `consultar_cnpj`

**Cobre:** CA-01 (pela tool), CA-06 (JSON da tool), CA-07 (texto exato), CA-08 (resposta de erro), CA-10.

**Arquivos:** `src/server.ts`, `test/server.test.ts`.

**Testes (`test/server.test.ts`):** usam `Client` + `InMemoryTransport.createLinkedPair()` e uma porta falsa.
- CA-10: `listTools` traz `consultar_cnpj` com `annotations.readOnlyHint === true`.
- CA-01: chamar a tool com `11.222.333/0001-81` e com `11222333000181` faz a porta receber `11222333000181` nas duas vezes.
- CA-06: a porta devolve uma empresa sem `nomeFantasia`, e o JSON do texto não tem essa chave.
- CA-07: a porta devolve `null`, e o texto é exatamente `Nenhuma empresa encontrada para o CNPJ 11.222.333/0001-81`, sem `isError`.
- CA-08: a porta lança `FonteIndisponivelError`. A resposta tem `isError: true`, a mensagem do erro e nenhuma linha que case com `/^\s+at /m`.
- Fora dos CAs:
  - CNPJ inválido dá `isError: true` com a mensagem da validação.
  - `encontrada` dá um texto cujo `JSON.parse` é igual à empresa.
  - Uma exceção inesperada dá `isError: true` com a mensagem genérica.

**Prova:**
```sh
bun test test/server.test.ts && bun test && bunx tsc --noEmit
```

## T6. Ponto de entrada stdio

**Cobre:** nenhum CA diretamente. Liga as peças e confirma que o stdout só leva o protocolo.

**Arquivos:** `src/index.ts`.

**Prova:** a suíte e os tipos passam, e o servidor real responde a `tools/list` pelo stdio, sem rede. O último comando deve imprimir `1`.
```sh
bun test && bunx tsc --noEmit && printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"0"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | bun src/index.ts 2>/dev/null | grep -c '"readOnlyHint":true'
```

**Verificação manual opcional.** Usa a BrasilAPI de verdade e não faz parte da prova. Troque a última mensagem por:
```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"consultar_cnpj","arguments":{"cnpj":"12.ABC.345/01DE-35"}}}
```
Em 06/12/2026, a resposta esperada era `Nenhuma empresa encontrada para o CNPJ 12.ABC.345/01DE-35`.

## Cobertura dos critérios de aceite

| CA | Tarefas |
|---|---|
| CA-01 | T1, T5 |
| CA-02 | T1 |
| CA-03 | T1, T2 |
| CA-04 | T1 |
| CA-05 | T3 |
| CA-06 | T3, T5 |
| CA-07 | T2, T4, T5 |
| CA-08 | T2, T4, T5 |
| CA-09 | T3 |
| CA-10 | T5 |
