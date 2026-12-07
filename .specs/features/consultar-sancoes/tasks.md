# Tasks: consultar-sancoes

Spec: [spec.md](./spec.md) · Design: [design.md](./design.md)

## Como executar

- Uma tarefa por vez, na ordem da tabela.
- Em cada tarefa, primeiro escreva os testes e veja-os falhar. Só depois implemente.
- A tarefa termina quando o comando de prova passa. Mostre o comando e a saída.
- O comando de prova tem duas partes. `bun test test/<arquivo>.test.ts` mostra que os testes da tarefa existem e passam. `bun test && bunx tsc --noEmit` é a regra do CLAUDE.md: a suíte inteira e os tipos continuam passando.
- Nenhum teste usa a rede nem a chave real. O `bun test` carrega o `.env`, então nenhum teste lê `process.env` nem importa o `index.ts`. O adaptador recebe sempre a chave falsa `chave-falsa-de-teste` por parâmetro.

## Resumo

| Tarefa | O quê | CAs | Depende de | Status |
|---|---|---|---|---|
| T1 | Generalizar o `erros.ts` | — | — | feita |
| T2 | Sanção, erro de chave, porta e caso de uso | CA-01, CA-04, CA-05, CA-08, CA-12 | T1 | feita |
| T3 | Adaptador Portal: sucesso, mapeamento e paginação | CA-02, CA-03, CA-06 | T2 | feita |
| T4 | Adaptador Portal: chave e falhas | CA-09, CA-10, CA-12 | T3 | feita |
| T5 | Servidor MCP e tool `consultar_sancoes` | CA-01, CA-02, CA-04 a CA-09, CA-11, CA-12, CA-13 | T4 | feita |
| T6 | Ponto de entrada e configuração | CA-11 | T5 | pendente |

## T1. Generalizar o `erros.ts`

**Cobre:** nenhum CA. É a tarefa das notas da spec: uma refatoração sem mudança de comportamento, descrita em "Generalização do `erros.ts`" no design.

**Arquivos:** `src/domain/erros.ts`, `src/adapters/brasilapi.ts`, `test/consultar-cnpj.test.ts`, `test/server.test.ts`.

**Mudança:**
- O construtor passa a ser `FonteIndisponivelError({ acao, fonte, motivo, detalhe? })`. A mensagem vira `Não foi possível ${acao}: …`.
- `fonte` passa a vir com o artigo, e os moldes perdem o "a" fixo.
- O `brasilapi.ts` passa `acao: "consultar o CNPJ"` e `fonte: "a BrasilAPI"`. O rótulo do log continua `BrasilAPI`.
- O comentário de `LIMITE_CONSULTA_MS` passa a citar também o SANC-13.

**Testes:**
- Em `test/consultar-cnpj.test.ts` e `test/server.test.ts`, as chamadas atuais do construtor passam a usar `acao: "consultar o CNPJ"` e `fonte: "a BrasilAPI"`. As mensagens esperadas não mudam: é isso que prova que a refatoração não mudou o comportamento.
- Novo `test.each` em `test/consultar-cnpj.test.ts`, no `describe("FonteIndisponivelError")`: com `acao: "consultar as sanções"` e `fonte: "o Portal da Transparência"`, os 5 motivos geram exatamente as mensagens da tabela do design. Antes da mudança, este teste falha (a mensagem sairia "consultar o CNPJ: a o Portal…").

**Prova:**
```sh
bun test test/consultar-cnpj.test.ts && bun test && bunx tsc --noEmit
```

## T2. Sanção, erro de chave, porta e caso de uso

**Cobre:** CA-01, CA-04, CA-05, CA-08 (o relatório), CA-12 (sem resultado parcial).

**Arquivos:** `src/domain/sancao.ts`, `src/domain/erros.ts` (ganha `ChaveApiError`), `src/domain/ports.ts`, `src/domain/consultar-sancoes.ts`, `test/sancao.test.ts`, `test/consultar-sancoes.test.ts`.

**Testes (`test/sancao.test.ts`):**
- CA-04: com hoje igual a `2026-12-06`, `estaEncerrada` dá `true` para fim em `2026-12-05` e `false` para fim em `2026-12-06` e para uma sanção sem `dataFim`.
- Fora dos CAs: `dataDeHojeEmBrasilia(new Date("2026-12-07T02:30:00Z"))` dá `2026-12-06`, e `2026-12-07T03:00:00Z` dá `2026-12-07`.

**Testes (`test/consultar-sancoes.test.ts`):** usam uma porta falsa que guarda cada par (CNPJ, cadastro) recebido e responde de acordo com o cadastro. O `agora` é `new Date("2026-12-06T12:00:00-03:00")`.
- CA-01: `11.222.333/0001-82` dá `cnpj_invalido` com a mensagem dos dígitos verificadores, e a porta não é chamada nenhuma vez.
- CA-04: o CEIS devolve duas sanções, com fim em `2026-12-05` e em `2026-12-06`, e o CNEP devolve uma sem data de fim. Sem `incluirEncerradas`, o relatório traz `cnpj: "11.222.333/0001-81"`, `dataConsulta: "2026-12-06"`, as 2 vigentes e `encerradasOmitidas: 1`, sem a chave `encerradas`. A porta recebe `11222333000181` com `CEIS` e com `CNEP`.
- CA-05: no mesmo cenário, com `incluirEncerradas: true`, o relatório traz 2 vigentes e 1 em `encerradas`, sem a chave `encerradasOmitidas`.
- CA-08: com duas sanções encerradas e sem `incluirEncerradas`, o relatório traz `vigentes: []` e `encerradasOmitidas: 2`.
- CA-12: o CEIS devolve uma sanção e o CNEP lança `FonteIndisponivelError`. O resultado é `toEqual({ tipo: "falha_fonte", mensagem: erro.message })`, sem nenhuma sanção. O teste também roda com os papéis trocados (o CEIS falha e o CNEP responde).
- Fora dos CAs:
  - A porta lança `ChaveApiError` e o resultado é `falha_chave`, com a mesma mensagem.
  - A porta lança outro erro e a promessa é rejeitada com esse erro.
  - Sem sanções nos dois cadastros, o relatório traz `vigentes: []` e não tem `encerradas` nem `encerradasOmitidas`. Com `incluirEncerradas`, traz `vigentes: []` e `encerradas: []`.
  - As vigentes saem ordenadas pela data de início, da mais recente para a mais antiga, e as sem data de início vão para o fim. Num empate, a sanção do CEIS vem antes da do CNEP.
  - `ChaveApiError` é um `Error` e guarda o `motivo` e a mensagem recebida.

**Prova:**
```sh
bun test test/sancao.test.ts test/consultar-sancoes.test.ts && bun test && bunx tsc --noEmit
```

## T3. Adaptador Portal: sucesso, mapeamento e paginação

**Cobre:** CA-02 (o mapeamento), CA-03, CA-06 (o mapeamento).

**Arquivos:** `src/adapters/comum.ts`, `src/adapters/brasilapi.ts`, `src/adapters/portal-transparencia.ts`, `test/brasilapi.test.ts`, `test/portal-transparencia.test.ts`, `test/fixtures/portal-ceis.json`, `test/fixtures/portal-cnep.json`.

**Preparação** (refatoração, antes dos testes novos):
- Mover `Fetch`, `descreverErro`, `texto` e `semAusentes` do `brasilapi.ts` para `src/adapters/comum.ts`.
- O `brasilapi.ts` e o `test/brasilapi.test.ts` passam a importar de lá.
- Rodar `bun test && bunx tsc --noEmit` e ver tudo passar antes de seguir.

**Fixtures:** seguem o formato real da API, com dados fictícios: empresa `EMPRESA FICTICIA DE TESTES LTDA`, CNPJ `11.222.333/0001-81` e órgãos de exemplo. Cada item traz também os blocos que o adaptador descarta (`pessoa`, `fonteSancao`, `linkPublicacao`, `dataTransitadoJulgado: "Sem informação"`).
- `portal-ceis.json`: uma sanção completa. É uma `Suspensão` de um órgão municipal, com `siglaUf: "SP"`, `esfera: "MUNICIPAL"`, nome do órgão com espaço no fim, duas fundamentações, `dataInicioSancao: "06/06/2026"`, `dataFimSancao: "06/12/2027"` e número do processo.
- `portal-cnep.json`: duas sanções. A primeira é uma `Multa` com `valorMulta: "3.586.948,03"`, órgão federal com `siglaUf: ""` e `dataFimSancao: "Sem informação"`. A segunda é uma `Publicação extraordinária da decisão condenatória` com `valorMulta: "0,00"` e `esfera: null`.

**Testes (`test/portal-transparencia.test.ts`):** usam um `fetch` falso que responde conforme a URL (página 1 com a fixture, páginas seguintes com `[]`) e guarda as URLs e os cabeçalhos recebidos.
- CA-02:
  - A fixture do CEIS vira exatamente a `Sancao` esperada (`toEqual` com todos os campos): datas em `AAAA-MM-DD`, nome do órgão sem o espaço do fim e `fundamentacaoLegal` com 2 itens.
  - A fixture do CNEP vira as 2 `Sancao` esperadas. A multa vira `valorMulta: 3586948.03`, e o órgão federal fica sem `uf`.
  - As URLs pedidas são `https://api.portaldatransparencia.gov.br/api-de-dados/ceis?codigoSancionado=11222333000181&pagina=1` e a mesma com `pagina=2`. O cabeçalho `chave-api-dados` é `chave-falsa-de-teste`.
- CA-03: com páginas de 15, 3 e 0 itens, o resultado tem 18 sanções, na ordem da fonte. Os pedidos vão às páginas 1, 2 e 3, e nenhum vai à página 4.
- CA-06:
  - Uma cópia do item do CEIS com `dataFimSancao: "Sem informação"` não tem as chaves `dataFim` e `valorMulta` (`not.toHaveProperty`).
  - Na segunda sanção do CNEP (`"0,00"`), a chave `valorMulta` não existe.
  - `valorMulta` igual a `null`, `""` ou ausente também faz a chave sumir.
- Fora dos CAs:
  - Com a página 1 vazia, o resultado é `[]`, com um único pedido.
  - Uma chave com espaços em volta vai sem eles no cabeçalho.
  - `dataInicioSancao: "Sem informação"` faz `dataInicio` sumir.
  - A multa `6.000,00` vira `6000`, e `9,99` vira `9.99`.
  - Uma fundamentação com `descricao` vazia é descartada. Se todas forem descartadas, ou se a lista vier vazia, `fundamentacaoLegal` some.
  - `esfera: null` e `siglaUf: ""` fazem os campos sumirem. Um órgão sem nenhum campo faz `orgaoSancionador` sumir.
  - Um item cujo `sancionado.codigoFormatado` está ausente é aceito.
  - O `JSON.stringify` do resultado não contém `pessoa`, `telefoneContato` nem `linkPublicacao`.

**Prova:**
```sh
bun test test/portal-transparencia.test.ts && bun test && bunx tsc --noEmit
```

## T4. Adaptador Portal: chave e falhas

**Cobre:** CA-09, CA-10, CA-12 (o adaptador).

**Arquivos:** `src/adapters/portal-transparencia.ts`, `test/portal-transparencia.test.ts`.

**Testes (`test/portal-transparencia.test.ts`):**
- CA-09: com a chave `undefined`, `""` ou `"   "`, a consulta lança `ChaveApiError` com o motivo `ausente` e exatamente a mensagem do design. O `fetch` é chamado 0 vezes.
- CA-10:
  - Um 401 lança `ChaveApiError` com o motivo `recusada` e exatamente a mensagem do design.
  - Com o `console.error` observado por `spyOn`, nem a mensagem nem nada do que foi logado contém `chave-falsa-de-teste`.
- CA-12: cada falha lança `FonteIndisponivelError` com o motivo certo e uma mensagem que começa com `Não foi possível consultar as sanções`:
  - `fetch` que rejeita com `TypeError`: motivo `rede`.
  - `fetch` que só termina quando o `signal` aborta, com `timeoutMs: 20`: motivo `tempo_esgotado`.
  - Respostas 500 e 503: motivo `resposta_http`.
  - Página 1 com 15 itens e página 2 com 503: motivo `resposta_http`, sem resultado parcial.
- Fora dos CAs:
  - 429 dá `limite_requisicoes`. 400 e 403 dão `resposta_http`.
  - 200 com corpo que não é JSON dá `resposta_invalida`, e 200 com um objeto em vez de array também.
  - Uma data em formato desconhecido (`2026-12-06` ou `31/12/26`) dá `resposta_invalida`. Uma multa em formato desconhecido (`abc` ou `1,5`) também.
  - Um item cujo `sancionado.codigoFormatado` é de outro CNPJ dá `resposta_invalida`.
  - Um `fetch` que sempre devolve 15 itens dá `resposta_invalida` depois de exatamente 50 pedidos.
  - Sem `timeoutMs`, cada pedido recebe o seu próprio `AbortSignal`: dois pedidos recebem sinais diferentes.
  - Numa falha, o `console.error` recebe uma linha com o cadastro, a página, o motivo e o status. Ele nunca recebe o corpo da resposta (o teste põe um texto marcador no corpo e confere que ele não aparece no log).

**Prova:**
```sh
bun test test/portal-transparencia.test.ts && bun test && bunx tsc --noEmit
```

## T5. Servidor MCP e tool `consultar_sancoes`

**Cobre:** CA-01, CA-02, CA-04, CA-05, CA-06, CA-07, CA-08 e CA-09 (pela tool), CA-11 (pelo servidor), CA-12 (a resposta de erro), CA-13.

**Arquivos:** `src/server.ts`, `test/server.test.ts` e `src/index.ts`. O `index.ts` entrou porque, com a `consultaSancoes` obrigatória, o `tsc` não passaria sem ele. Ele já lê a variável e a passa ao adaptador (o primeiro item da T6). O aviso de chave ausente ficou para a T6.

**Mudança:** a assinatura passa a ser `criarServidor({ consultaCnpj, consultaSancoes, agora? })`. O helper `conectar` dos testes atuais passa a montar o servidor também com uma porta de sanções falsa. Os testes atuais do `consultar_cnpj` continuam iguais.

**Testes (`test/server.test.ts`):** usam `Client` + `InMemoryTransport.createLinkedPair()`, uma porta de sanções falsa que responde por cadastro e `agora` fixo em `2026-12-06T12:00:00-03:00`.
- CA-13: o `listTools` traz `consultar_sancoes` com `annotations` iguais às quatro do design, `inputSchema.required` igual a `["cnpj"]` e `inputSchema.properties.incluirEncerradas.type` igual a `"boolean"`.
- CA-01: `11.222.333/0001-82` dá `isError: true` com a mensagem da validação, e a porta não é chamada.
- CA-02: o CEIS devolve uma sanção e o CNEP outra. O `JSON.parse` do texto traz `cnpj: "11.222.333/0001-81"` e as duas sanções em `vigentes`, cada uma com o seu `cadastro` e iguais às devolvidas pela porta. A resposta não tem `isError`.
- CA-04: no cenário de três sanções do T2, sem `incluirEncerradas`, o JSON traz 2 vigentes, `encerradasOmitidas: 1` e `dataConsulta: "2026-12-06"`.
- CA-05: no mesmo cenário, com `incluirEncerradas: true`, o JSON traz 2 vigentes e 1 encerrada, sem `encerradasOmitidas`.
- CA-06: uma sanção sem `valorMulta` e sem `dataFim` dá um texto que não contém essas chaves.
- CA-07: com `[]` nos dois cadastros, o texto é exatamente `Nenhuma sanção vigente encontrada no CEIS e no CNEP para o CNPJ 11.222.333/0001-81`, sem `isError`.
- CA-08: com duas sanções encerradas, o texto é exatamente `Nenhuma sanção vigente encontrada no CEIS e no CNEP para o CNPJ 11.222.333/0001-81. 2 sanções encerradas foram omitidas; use incluirEncerradas: true para vê-las.`, sem `isError`.
- CA-09 e CA-11: o servidor é montado com o adaptador real, `criarConsultaSancoesPortal({ fetch, chave: undefined })`, e um `fetch` que conta as chamadas.
  - O `listTools` traz as duas tools.
  - O `consultar_cnpj` responde a empresa da porta falsa como antes.
  - O `consultar_sancoes` dá `isError: true`, com uma mensagem que cita `PORTAL_TRANSPARENCIA_API_KEY`, e o `fetch` é chamado 0 vezes.
- CA-12: o CEIS devolve uma sanção com `numeroProcesso: "PROCESSO-DO-CEIS"` e o CNEP lança `FonteIndisponivelError`. A resposta tem `isError: true` e é exatamente `erro.message`, sem nenhuma linha que case com `/^\s+at /m` e sem `PROCESSO-DO-CEIS`.
- Fora dos CAs:
  - Com uma encerrada e nenhuma vigente, o texto diz `1 sanção encerrada foi omitida`.
  - Com `incluirEncerradas: true` e nada nos dois cadastros, o texto é `Nenhuma sanção, vigente ou encerrada, encontrada no CEIS e no CNEP para o CNPJ 11.222.333/0001-81`.
  - Com `incluirEncerradas: true` e só sanções encerradas, a resposta é um JSON com `vigentes: []` e as encerradas.
  - Com algo a mostrar, o texto é igual a `JSON.stringify(relatorio, null, 2)`.
  - Uma exceção inesperada na porta dá `isError: true` com `Erro inesperado ao consultar as sanções. Tente de novo.`, e o erro vai só para o `console.error`.

**Prova:**
```sh
bun test test/server.test.ts && bun test && bunx tsc --noEmit
```

## T6. Ponto de entrada e configuração

**Cobre:** CA-11 (pelo stdio). Liga as peças e confirma que o servidor inicia sem a chave e de fora da pasta do projeto.

**Arquivos:** `src/index.ts`.

**Mudança:**
- Ler `process.env[VARIAVEL_CHAVE]` e passar o valor ao adaptador como veio.
- Se a variável estiver ausente ou vazia, escrever no `console.error` o aviso do design. O valor da chave nunca é escrito.

**Prova:** a suíte e os tipos passam. O servidor real é iniciado de `/tmp`, sem `.env` e sem a variável, e lista as duas tools como somente leitura. O último comando deve imprimir `2`. Rode a partir da pasta do projeto: o `$OLDPWD` aponta para ela depois do `cd /tmp`.
```sh
bun test && bunx tsc --noEmit && cd /tmp && printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"0"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | env -u PORTAL_TRANSPARENCIA_API_KEY bun --no-env-file "$OLDPWD/src/index.ts" 2>/dev/null \
  | grep -o '"readOnlyHint":true' | wc -l | tr -d ' '
```

Na mesma situação, o aviso de chave ausente sai no stderr. O comando deve imprimir `1`:
```sh
printf '' | env -u PORTAL_TRANSPARENCIA_API_KEY bun --no-env-file src/index.ts 2>&1 >/dev/null \
  | grep -c 'PORTAL_TRANSPARENCIA_API_KEY não definida'
```

**Verificação manual opcional.** Usa a API real e a chave do `.env`, e não faz parte da prova. Ainda na pasta do projeto, troque a última mensagem do primeiro comando por:
```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"consultar_sancoes","arguments":{"cnpj":"11.222.333/0001-81"}}}
```
Rode com `bun --env-file="$OLDPWD/.env" "$OLDPWD/src/index.ts"`, sem `env -u` nem `--no-env-file`, e tire o `grep`. Em 06/12/2026, esse CNPJ não tinha sanções em nenhum dos dois cadastros, e a resposta esperada era `Nenhuma sanção vigente encontrada no CEIS e no CNEP para o CNPJ 11.222.333/0001-81`. Para ver sanções, use um CNPJ da primeira página de `/ceis?pagina=1`, pedida sem filtro.

Para usar no Claude Code, registre o servidor como mostra a seção "Configuração no Claude Code" do design.

## Cobertura dos critérios de aceite

| CA | Tarefas |
|---|---|
| CA-01 | T2, T5 |
| CA-02 | T3, T5 |
| CA-03 | T3 |
| CA-04 | T2, T5 |
| CA-05 | T2, T5 |
| CA-06 | T3, T5 |
| CA-07 | T5 |
| CA-08 | T2, T5 |
| CA-09 | T4, T5 |
| CA-10 | T4 |
| CA-11 | T5, T6 |
| CA-12 | T2, T4, T5 |
| CA-13 | T5 |
