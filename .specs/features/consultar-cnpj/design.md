# Design: consultar-cnpj

Spec: [spec.md](./spec.md)

## Visão geral

A tool recebe um texto, o domínio valida o CNPJ e, se ele for válido, consulta a BrasilAPI por meio de uma porta. O caso de uso devolve um de quatro resultados (encontrada, não encontrada, CNPJ inválido, falha da fonte) e o `server.ts` traduz cada um em resposta MCP.

```
agente ──MCP──▶ server.ts ──▶ domain/consultar-cnpj.ts ──▶ ConsultaCnpjPort
                (tool)        valida, chama a porta,             ▲ implementa
                              devolve ResultadoConsulta          │
                                              adapters/brasilapi.ts ──fetch──▶ BrasilAPI
```

## Fonte de dados: BrasilAPI

`GET https://brasilapi.com.br/api/cnpj/v1/{cnpj}`, com o CNPJ normalizado (14 caracteres, maiúsculo, sem máscara).

Por que ela:
- É pública, gratuita e não pede chave.
- Já aceita CNPJ alfanumérico (testado em 06/12/2026).
- Um único pedido traz todos os campos do CNPJ-04, inclusive os sócios.
- Usa códigos HTTP distintos para cada caso: 200 (achou), 404 (não existe), 400 (CNPJ inválido).

Descartadas: ReceitaWS e CNPJ.ws, porque os planos gratuitos limitam a cerca de 3 consultas por minuto. Além disso, a ReceitaWS responde 200 com `status: "ERROR"` quando não encontra a empresa.

Limitações:
- A base vem dos dados abertos da Receita, publicados de tempos em tempos, então a situação cadastral pode estar alguns dias desatualizada. A descrição da tool avisa o agente.
- Não há SLA, e a fonte pode recusar pedidos em excesso (HTTP 429).

## Arquivos

| Arquivo | Responsabilidade |
|---|---|
| `src/domain/cnpj.ts` | Tipo `Cnpj`, `validarCnpj` e `formatarCnpj`. |
| `src/domain/empresa.ts` | Tipos `Empresa` e `Socio`. |
| `src/domain/erros.ts` | `FonteIndisponivelError` e as mensagens de falha da fonte. Também guarda `LIMITE_CONSULTA_MS = 10_000`. |
| `src/domain/ports.ts` | Interface `ConsultaCnpjPort`. |
| `src/domain/consultar-cnpj.ts` | Caso de uso `consultarCnpj`, que devolve `ResultadoConsulta`. |
| `src/adapters/brasilapi.ts` | `criarConsultaCnpjBrasilApi`, que implementa a porta. |
| `src/server.ts` | `criarServidor`, que registra `consultar_cnpj` e monta as respostas MCP. |
| `src/index.ts` | Monta o adaptador com o `fetch` global e conecta o stdio. |

Antes de tudo, o projeto precisa de `package.json` e de `tsconfig.json` (strict). Dependências: `@modelcontextprotocol/sdk` e `zod`. Dependências de desenvolvimento: `typescript` e `@types/bun`. Nada fora da stack do CLAUDE.md.

## Domínio

### CNPJ (`cnpj.ts`)

```ts
type Cnpj = string & { readonly __marca: "Cnpj" }  // 14 caracteres, maiúsculo, sem máscara
validarCnpj(entrada: string): { ok: true; cnpj: Cnpj } | { ok: false; mensagem: string }
formatarCnpj(cnpj: Cnpj): string                   // "12.ABC.345/01DE-35"
```

Só `validarCnpj` cria um `Cnpj`. Como a porta recebe `Cnpj`, e não `string`, o compilador impede que um CNPJ não validado chegue à fonte (CNPJ-03).

Validação, nesta ordem. A primeira regra que falha define a mensagem:

| Passo | Regra | Mensagem |
|---|---|---|
| Normalizar | Remove espaços, `.`, `/` e `-` em qualquer posição e passa para maiúsculas. | — |
| Tamanho | Exatamente 14 caracteres. | `CNPJ inválido: deve ter 14 caracteres sem a máscara (recebidos: N).` |
| Caracteres | Só `0-9` e `A-Z`. | `CNPJ inválido: use só letras e números.` |
| DVs numéricos | Os 2 últimos caracteres são `0-9`. | `CNPJ inválido: os dois últimos caracteres (dígitos verificadores) devem ser números.` |
| Repetição | Os 14 caracteres não podem ser todos iguais. Sem esta regra, `00000000000000` passaria, porque o cálculo dos dígitos verificadores dá zero. | `CNPJ inválido: todos os caracteres são iguais.` |
| Dígitos verificadores | Conferem com o cálculo abaixo. | `CNPJ inválido: os dígitos verificadores não conferem.` |

Cálculo dos dígitos verificadores, o mesmo da Receita para os dois formatos:
- Cada caractere vale o seu código ASCII menos 48: `0`–`9` valem 0–9, `A` vale 17 e `Z` vale 42. Para CNPJ só com números, o resultado é o cálculo tradicional.
- 1º dígito verificador: multiplique os 12 primeiros valores pelos pesos `5 4 3 2 9 8 7 6 5 4 3 2` e some. Calcule `resto = soma mod 11`. O dígito é 0 se o resto for menor que 2; senão é `11 − resto`.
- 2º dígito verificador: a mesma conta sobre os 13 primeiros caracteres (incluindo o 1º dígito verificador), com os pesos `6 5 4 3 2 9 8 7 6 5 4 3 2`.

### Empresa (`empresa.ts`)

```ts
interface Empresa {
  cnpj: string                  // sempre presente, formatado
  razaoSocial?: string
  nomeFantasia?: string
  situacaoCadastral?: string    // "ATIVA", "BAIXADA", "INAPTA", "SUSPENSA", "NULA"
  dataAbertura?: string         // AAAA-MM-DD
  cnaePrincipal?: { codigo?: string; descricao?: string }  // código com 7 dígitos
  naturezaJuridica?: string
  porte?: string                // "MICRO EMPRESA", "EMPRESA DE PEQUENO PORTE", "DEMAIS"
  capitalSocial?: number        // em reais
  municipio?: string
  uf?: string
  socios?: Socio[]
}
interface Socio { nome: string; qualificacao?: string }
```

Todos os campos, menos `cnpj`, são opcionais: é assim que o tipo expressa o CNPJ-05. `Socio` não tem campo de documento, então um CPF não tem onde ficar (CNPJ-08).

### Porta (`ports.ts`)

```ts
interface ConsultaCnpjPort {
  /** null se o CNPJ não existe na base; lança FonteIndisponivelError se a fonte falhar. */
  buscarPorCnpj(cnpj: Cnpj): Promise<Empresa | null>
}
```

### Falhas da fonte (`erros.ts`)

`FonteIndisponivelError` recebe `{ fonte, motivo, detalhe? }`. A `message` é o texto final para o agente. O `detalhe` (status HTTP ou causa) serve só para o log.

| `motivo` | Mensagem (com `fonte` = "BrasilAPI") |
|---|---|
| `tempo_esgotado` | `Não foi possível consultar o CNPJ: a BrasilAPI não respondeu em 10 segundos. Tente de novo em alguns minutos.` |
| `rede` | `Não foi possível consultar o CNPJ: falha de conexão com a BrasilAPI. Tente de novo em alguns minutos.` |
| `limite_requisicoes` | `Não foi possível consultar o CNPJ: a BrasilAPI recusou o pedido por excesso de consultas. Espere um minuto e tente de novo.` |
| `resposta_http` | `Não foi possível consultar o CNPJ: a BrasilAPI respondeu com erro. Tente de novo em alguns minutos.` |
| `resposta_invalida` | `Não foi possível consultar o CNPJ: a BrasilAPI devolveu uma resposta em formato inesperado.` |

### Caso de uso (`consultar-cnpj.ts`)

```ts
type ResultadoConsulta =
  | { tipo: "encontrada"; empresa: Empresa }
  | { tipo: "nao_encontrada"; cnpj: string }    // formatado
  | { tipo: "cnpj_invalido"; mensagem: string }
  | { tipo: "falha_fonte"; mensagem: string }

consultarCnpj(entrada: string, porta: ConsultaCnpjPort): Promise<ResultadoConsulta>
```

1. Se `validarCnpj` falhar, devolve `cnpj_invalido` sem chamar a porta (CNPJ-03).
2. Se `porta.buscarPorCnpj` devolver `null`, devolve `nao_encontrada` (CNPJ-06).
3. Se a porta lançar `FonteIndisponivelError`, devolve `falha_fonte` com a mensagem do erro (CNPJ-07). Qualquer outro erro sobe para o servidor.

## Adaptador BrasilAPI (`adapters/brasilapi.ts`)

```ts
type Fetch = (url: string, init?: RequestInit) => Promise<Response>
criarConsultaCnpjBrasilApi(opcoes: { fetch: Fetch; timeoutMs?: number }): ConsultaCnpjPort
```

- O adaptador declara o próprio tipo `Fetch` em vez de usar `typeof fetch`. O `fetch` do Bun tem propriedades extras, como `preconnect`, e um fake simples não passaria no `tsc`.
- O padrão de `timeoutMs` é `LIMITE_CONSULTA_MS`. A opção existe para o teste de timeout durar milissegundos.
- O pedido leva `signal: AbortSignal.timeout(timeoutMs)`. O mesmo sinal cobre a leitura do corpo, então os 10 s valem para a consulta inteira.
- Não há nova tentativa automática, porque ela estouraria o limite de 10 s.

| Situação | Resultado |
|---|---|
| 200 e corpo no formato esperado | `Empresa` (mapeamento abaixo) |
| 404 | `null` |
| 429 | `limite_requisicoes` |
| 400, 5xx ou outro status | `resposta_http`. O 400 não deveria ocorrer, porque o CNPJ já chega validado. |
| Falha com o sinal de timeout disparado | `tempo_esgotado` |
| `fetch` rejeita por outro motivo | `rede` |
| 200 com JSON quebrado ou fora do schema | `resposta_invalida` |

O corpo de uma resposta 200 passa por um schema `zod` só com os campos usados, todos `nullish`. O `zod` descarta as chaves que não estão no schema, então `cnpj_cpf_do_socio`, `cpf_representante_legal` e campos parecidos somem já no parse. Assim o CNPJ-08 fica garantido duas vezes: no parse e no tipo `Socio`.

Mapeamento (campos conferidos numa resposta real em 06/12/2026):

| BrasilAPI | `Empresa` | Regra |
|---|---|---|
| — | `cnpj` | `formatarCnpj` do CNPJ consultado |
| `razao_social` | `razaoSocial` | texto |
| `nome_fantasia` | `nomeFantasia` | texto |
| `descricao_situacao_cadastral` | `situacaoCadastral` | texto |
| `data_inicio_atividade` | `dataAbertura` | texto (já vem `AAAA-MM-DD`) |
| `cnae_fiscal` | `cnaePrincipal.codigo` | número convertido em texto de 7 dígitos, com zeros à esquerda |
| `cnae_fiscal_descricao` | `cnaePrincipal.descricao` | texto |
| `natureza_juridica` | `naturezaJuridica` | texto |
| `porte` | `porte` | texto |
| `capital_social` | `capitalSocial` | número, repassado como veio, inclusive 0 |
| `municipio` / `uf` | `municipio` / `uf` | texto |
| `qsa[].nome_socio` | `socios[].nome` | texto; sócio sem nome é descartado |
| `qsa[].qualificacao_socio` | `socios[].qualificacao` | texto |

Regra "texto": se o valor for `null`, estiver ausente ou tiver só espaços, o campo fica ausente; senão, entra com `trim`. A BrasilAPI manda `nome_fantasia: ""` quando a empresa não tem nome fantasia, e esse valor vira campo ausente (CA-06).

Casos especiais:
- `cnaePrincipal` só aparece se a fonte trouxer o código ou a descrição.
- `socios` some se `qsa` vier ausente ou `null`. Se `qsa` vier `[]`, a resposta traz `socios: []`, porque nesse caso a fonte informou que não há sócios.

Log: em cada falha, uma linha no `console.error` com o CNPJ, o motivo e o status HTTP. Nunca o corpo da resposta.

## Servidor MCP (`server.ts`)

`criarServidor({ consultaCnpj }: { consultaCnpj: ConsultaCnpjPort }): McpServer`, com nome `mcp-empresas-br` e versão `0.1.0`.

`registerTool("consultar_cnpj", …)`:
- `title`: `Consultar CNPJ`
- `description`: `Consulta os dados cadastrais de uma empresa na Receita Federal pelo CNPJ: razão social, nome fantasia, situação cadastral, data de abertura, CNAE principal, natureza jurídica, porte, capital social, município, UF e sócios (nome e qualificação). Aceita CNPJ com ou sem máscara, numérico ou alfanumérico. Campos que a fonte não informa não aparecem na resposta. Os dados vêm da base pública da Receita (via BrasilAPI) e podem estar alguns dias desatualizados.`
- `inputSchema`: `{ cnpj: z.string().describe("CNPJ com ou sem máscara. Ex.: 11.222.333/0001-81 ou 12.ABC.345/01DE-35") }`. O schema não tem regex nem tamanho, porque toda a validação fica no domínio. Assim a mensagem sai em português e o comportamento pode ser testado sem MCP. Um erro de schema do `zod` sairia em inglês e poderia virar erro de protocolo, que o agente nem sempre vê.
- `annotations`: `readOnlyHint: true` (CNPJ-09), `destructiveHint: false`, `idempotentHint: true` e `openWorldHint: true`, porque a tool consulta um serviço externo.

Resposta para cada resultado (um único `content` do tipo `text`):

| Resultado | `isError` | Texto |
|---|---|---|
| `encontrada` | ausente | JSON da `Empresa`, indentado com 2 espaços. Chaves `undefined` somem no `JSON.stringify`. |
| `nao_encontrada` | ausente | `Nenhuma empresa encontrada para o CNPJ 11.222.333/0001-81` |
| `cnpj_invalido` | `true` | Mensagem da validação |
| `falha_fonte` | `true` | Mensagem do `FonteIndisponivelError` |
| Exceção inesperada | `true` | `Erro inesperado ao consultar o CNPJ. Tente de novo.` O erro completo vai só para o `console.error`. |

Esta versão não usa `outputSchema` nem `structuredContent`. A spec não pede, e com `outputSchema` o resultado "não encontrada" também teria de seguir o schema. Dá para incluir depois sem quebrar quem lê o texto.

## Ponto de entrada (`index.ts`)

Cria o adaptador com o `fetch` global e o servidor, conecta o `StdioServerTransport` e escreve uma linha de início no `console.error`. Esta feature não usa variáveis de ambiente.

## Testes

Nenhum teste usa a rede:
- O adaptador é testado com um `fetch` falso, que devolve uma `Response` montada no próprio teste.
- O caso de uso e o servidor são testados com uma porta falsa, que conta as chamadas.
- O servidor é testado com `Client` + `InMemoryTransport.createLinkedPair()` do próprio SDK, o que exercita o protocolo de verdade sem stdio.

A fixture `test/fixtures/brasilapi-empresa.json` segue o formato real da BrasilAPI, mas com dados fictícios: nenhum nome de pessoa real. Ela inclui o CPF mascarado de um sócio. As variações (`nome_fantasia` vazio, `qsa` nulo e outras) são cópias da fixture alteradas dentro do teste.

| CA | Arquivo | O que o teste verifica |
|---|---|---|
| CA-01 | `cnpj.test.ts`, `server.test.ts` | `11.222.333/0001-81` e `11222333000181` dão o mesmo `Cnpj`. Pela tool, a porta recebe `11222333000181` nos dois casos. |
| CA-02 | `cnpj.test.ts` | `12.ABC.345/01DE-35` e `12abc34501de35` são válidos e viram `12ABC34501DE35`. |
| CA-03 | `cnpj.test.ts`, `consultar-cnpj.test.ts` | `11.222.333/0001-82` é inválido. O caso de uso devolve `cnpj_invalido` e a porta não é chamada nenhuma vez. |
| CA-04 | `cnpj.test.ts` | `00000000000000`, `1122233300018` (13 caracteres) e `12ABC34501DEAB` (letras nos dígitos verificadores) são inválidos, cada um com a sua mensagem. |
| CA-05 | `brasilapi.test.ts` | A fixture completa vira a `Empresa` esperada: todos os campos, CNPJ formatado e CNAE com 7 dígitos. A URL pedida termina em `/cnpj/v1/11222333000181`. |
| CA-06 | `brasilapi.test.ts`, `server.test.ts` | Com `nome_fantasia` igual a `""`, `null` ou ausente, a chave `nomeFantasia` não aparece no objeto nem no JSON devolvido pela tool. |
| CA-07 | `brasilapi.test.ts`, `server.test.ts` | Um 404 dá `null`, e a tool responde exatamente `Nenhuma empresa encontrada para o CNPJ 11.222.333/0001-81`, sem `isError`. |
| CA-08 | `brasilapi.test.ts`, `server.test.ts` | Três falhas: `fetch` que rejeita, `fetch` que só termina quando o `signal` aborta (com `timeoutMs` de 20 ms) e respostas 500 e 503. Cada uma dá o `motivo` certo. Pela tool: `isError: true`, mensagem em português e nenhuma linha de stack (`at …`). |
| CA-09 | `brasilapi.test.ts` | A fixture traz `cnpj_cpf_do_socio: "***123456**"`. Nem esse valor nem nenhuma chave com `cpf` aparecem no resultado serializado. |
| CA-10 | `server.test.ts` | `listTools` traz `consultar_cnpj` com `annotations.readOnlyHint === true`. |

Testes que não vêm dos CAs, mas do próprio design:
- HTTP 429 dá `limite_requisicoes`.
- Resposta 200 com JSON quebrado dá `resposta_invalida`.
- `capital_social: 0` é mantido como 0.
- `qsa: []` vira `socios: []`.
- Uma exceção inesperada na porta vira a mensagem genérica no servidor.

## Decisões e riscos

- **Fonte única, sem fallback.** Se a BrasilAPI cair, a tool devolve erro. Uma segunda fonte pode entrar numa feature futura, atrás da mesma porta.
- **Sem cache e sem nova tentativa.** O cache está fora do escopo da spec, e uma nova tentativa estouraria os 10 s.
- **Defasagem dos dados.** A descrição da tool avisa o agente.
- **Teste manual.** `11.222.333/0001-81` existe na base, então não serve para testar o "não encontrado". Para isso use `12.ABC.345/01DE-35`, que hoje devolve 404.
