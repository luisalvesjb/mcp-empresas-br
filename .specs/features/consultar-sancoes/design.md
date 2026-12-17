# Design: consultar-sancoes

Spec: [spec.md](./spec.md)

## Visão geral

A tool recebe o CNPJ e a opção `incluirEncerradas`. O domínio valida o CNPJ e pede, ao mesmo tempo, as sanções do CEIS e as do CNEP, pela mesma porta. O adaptador do Portal da Transparência busca todas as páginas de cada cadastro. O caso de uso junta os dois resultados e separa as sanções vigentes das encerradas pela data de hoje em Brasília. Se um dos cadastros falhar, a resposta é só o erro (SANC-13).

```
agente ──MCP──▶ server.ts ──▶ domain/consultar-sancoes.ts ──▶ ConsultaSancoesPort
                (tool)        valida, pede CEIS e CNEP,          buscarSancoes(cnpj, "CEIS" | "CNEP")
                              separa vigentes e encerradas              ▲ implementa
                                         adapters/portal-transparencia.ts ──fetch, N páginas──▶ API de dados

index.ts: lê PORTAL_TRANSPARENCIA_API_KEY do ambiente e entrega ao adaptador
```

## Fonte de dados: API de dados do Portal da Transparência

Conferida na API real em 06/12/2026, com uma chave pessoal.

Pedido:
- `GET https://api.portaldatransparencia.gov.br/api-de-dados/ceis?codigoSancionado={cnpj}&pagina={n}`. Para o CNEP, troque `ceis` por `cnep`.
- A chave vai no cabeçalho `chave-api-dados`, nunca na URL. Assim, um erro que cite a URL não expõe a chave.
- O CNPJ vai sem máscara, com 14 caracteres. A API também aceita com máscara.

Comportamento observado:

| Situação | Resposta |
|---|---|
| CNPJ com sanções | 200, array JSON com até 15 itens |
| Página depois da última | 200, `[]` |
| CNPJ sem sanções, inexistente ou alfanumérico | 200, `[]` |
| Filtro por CNPJ | Exato. A raiz (8 dígitos) dá `[]`, e o CNPJ da matriz não traz as filiais. |
| `pagina=0` ou negativa | 400, `{"Erro na API":"Informe uma página válida."}` |
| Sem a chave ou com a chave vazia | 401, `{"Erro na API":"Chave de API não informada! Para obter a chave acesse http://www.portaldatransparencia.gov.br/api-de-dados/cadastrar-email"}`, em ISO-8859-1 |
| Chave inválida | 401, `{"Erro na API":"Chave de API inválida!"}` |

Outras observações:
- Cada página levou entre 0,1 e 1,2 s.
- O OpenAPI (`/v3/api-docs`) declara as respostas 200, 400, 401 e 500 para os dois endpoints.
- O maior caso encontrado tem 68 sanções no CEIS, em 5 páginas.
- O limite de requisições não foi confirmado. A página de documentação do portal recusa acesso automatizado (HTTP 405), e nenhum 429 apareceu nos testes. O adaptador trata o 429 mesmo assim.
- Nenhuma das 189 sanções examinadas estava encerrada: o portal parece manter só as vigentes. O filtro de vigência continua necessário (SANC-04), mas o `incluirEncerradas` deve mudar pouco na prática.
- As respostas de 06/12/2026 traziam `dataReferencia: 04/12/2026` e `cache-control: max-age=7200`, então os dados podem estar alguns dias defasados.

Campos usados. O CEIS e o CNEP têm o mesmo formato, mas só o CNEP tem `valorMulta`.

| Campo | Observado |
|---|---|
| `dataInicioSancao`, `dataFimSancao` | `DD/MM/AAAA` ou o texto `Sem informação` |
| `valorMulta` (só CNEP) | Texto no formato brasileiro, como `3.586.948,03`. Vem `0,00` em toda sanção que não é multa. |
| `tipoSancao.descricaoResumida` | `Suspensão`, `Multa`, `Declaração de Inidoneidade com prazo determinado`, … |
| `fundamentacao[]` | Lista com 1 a 3 itens. Em todos os casos vistos, `codigo` e `descricao` eram iguais. |
| `orgaoSancionador.nome` | Às vezes com espaço no fim |
| `orgaoSancionador.siglaUf` | `""` nos órgãos federais |
| `orgaoSancionador.esfera` | `FEDERAL`, `ESTADUAL`, `MUNICIPAL` ou `null` |
| `numeroProcesso` | Texto |
| `sancionado.codigoFormatado` | CNPJ com máscara |

A resposta traz outros campos, como `pessoa`, `fonteSancao` (com telefone e endereço) e `linkPublicacao`. O schema do `zod` descarta todos eles.

## Arquivos

| Arquivo | Mudança |
|---|---|
| `src/domain/erros.ts` | `FonteIndisponivelError` passa a receber a ação (T1). Ganha `ChaveApiError` (T2). |
| `src/domain/sancao.ts` | Novo: tipos `Cadastro` e `Sancao`, mais `dataDeHojeEmBrasilia` e `estaEncerrada`. |
| `src/domain/ports.ts` | Ganha `ConsultaSancoesPort`. |
| `src/domain/consultar-sancoes.ts` | Novo: caso de uso `consultarSancoes`. |
| `src/adapters/comum.ts` | Novo: `Fetch`, `descreverErro`, `texto` e `semAusentes`, que saem do `brasilapi.ts` para os dois adaptadores usarem. |
| `src/adapters/brasilapi.ts` | Passa `acao` e `fonte` ao erro e importa os auxiliares de `comum.ts`. O comportamento não muda. |
| `src/adapters/portal-transparencia.ts` | Novo: `criarConsultaSancoesPortal` e a constante `VARIAVEL_CHAVE`. |
| `src/server.ts` | Registra `consultar_sancoes`. |
| `src/index.ts` | Lê a chave do ambiente e monta o adaptador. |

Nenhuma dependência nova.

## Generalização do `erros.ts` (T1)

Esta tarefa vem das notas da spec. É uma refatoração sem mudança de comportamento e vem antes de todas as outras.

- O construtor passa a ser `FonteIndisponivelError({ acao, fonte, motivo, detalhe? })`, e a mensagem vira `Não foi possível ${acao}: …`.
- `fonte` passa a ser o nome **como entra na frase, já com o artigo**: `"a BrasilAPI"`, `"o Portal da Transparência"`. Os moldes de hoje fixam o "a" (`a ${fonte} não respondeu`), o que daria "a Portal da Transparência". Os moldes perdem o artigo fixo: `${fonte} não respondeu…`, `falha de conexão com ${fonte}…`.
- O `brasilapi.ts` passa `acao: "consultar o CNPJ"` e `fonte: "a BrasilAPI"`. O rótulo do log continua `BrasilAPI`.
- Nos testes atuais, só a chamada do construtor muda. As mensagens esperadas continuam as mesmas, e é isso que prova que nada mudou.
- O `LIMITE_CONSULTA_MS` continua em 10 s. O comentário passa a citar também o SANC-13.

Mensagens desta feature, com `acao: "consultar as sanções"` e `fonte: "o Portal da Transparência"`:

| `motivo` | Mensagem |
|---|---|
| `tempo_esgotado` | `Não foi possível consultar as sanções: o Portal da Transparência não respondeu em 10 segundos. Tente de novo em alguns minutos.` |
| `rede` | `Não foi possível consultar as sanções: falha de conexão com o Portal da Transparência. Tente de novo em alguns minutos.` |
| `limite_requisicoes` | `Não foi possível consultar as sanções: o Portal da Transparência recusou o pedido por excesso de consultas. Espere um minuto e tente de novo.` |
| `resposta_http` | `Não foi possível consultar as sanções: o Portal da Transparência respondeu com erro. Tente de novo em alguns minutos.` |
| `resposta_invalida` | `Não foi possível consultar as sanções: o Portal da Transparência devolveu uma resposta em formato inesperado.` |

## Domínio

### Sanção (`sancao.ts`)

```ts
type Cadastro = "CEIS" | "CNEP"
interface Sancao {
  cadastro: Cadastro              // sempre presente
  tipo?: string
  fundamentacaoLegal?: string[]
  valorMulta?: number             // em reais; só no CNEP
  orgaoSancionador?: { nome?: string; uf?: string; esfera?: string }
  dataInicio?: string             // AAAA-MM-DD
  dataFim?: string                // AAAA-MM-DD
  numeroProcesso?: string
}
dataDeHojeEmBrasilia(agora: Date): string             // AAAA-MM-DD no fuso America/Sao_Paulo
estaEncerrada(sancao: Sancao, hoje: string): boolean  // tem dataFim e dataFim < hoje
```

- Os campos são os do SANC-07. Só `cadastro` é obrigatório: é assim que o tipo expressa o SANC-08.
- As datas ficam em `AAAA-MM-DD`, como a `dataAbertura` do `consultar_cnpj`. Nesse formato, comparar os textos é o mesmo que comparar as datas.
- `dataDeHojeEmBrasilia` usa `Intl.DateTimeFormat` com `timeZone: "America/Sao_Paulo"`, o que funciona no Bun (conferido). Não faz I/O, então pode ficar no domínio. O "agora" vem de fora, para os testes fixarem a data.
- Exemplo do CA-04: com hoje igual a `2026-12-06`, uma sanção com fim em `2026-12-05` está encerrada. As com fim em `2026-12-06` e sem data de fim estão vigentes (SANC-04).

### Porta (`ports.ts`)

```ts
interface ConsultaSancoesPort {
  /** Todas as sanções do CNPJ no cadastro, de todas as páginas. Lança ChaveApiError ou FonteIndisponivelError. */
  buscarSancoes(cnpj: Cnpj, cadastro: Cadastro): Promise<Sancao[]>
}
```

A porta é chamada uma vez por cadastro. Assim, a regra "os dois cadastros ou nenhum" (SANC-13) fica no domínio e pode ser testada com uma porta falsa. A paginação é um detalhe da fonte e fica no adaptador.

### Erro de chave (`erros.ts`)

`ChaveApiError({ motivo: "ausente" | "recusada", mensagem })`. A `message` é o texto final para o agente e é montada pelo adaptador, porque cita a variável de ambiente e o endereço de cadastro, que dependem da fonte. O domínio só precisa reconhecer o erro.

### Caso de uso (`consultar-sancoes.ts`)

```ts
interface RelatorioSancoes {
  cnpj: string                  // formatado
  dataConsulta: string          // AAAA-MM-DD, horário de Brasília
  vigentes: Sancao[]
  encerradas?: Sancao[]         // só com incluirEncerradas
  encerradasOmitidas?: number   // só sem incluirEncerradas, e só se for maior que 0
}
type ResultadoSancoes =
  | { tipo: "consultada"; relatorio: RelatorioSancoes }
  | { tipo: "cnpj_invalido"; mensagem: string }
  | { tipo: "falha_chave"; mensagem: string }
  | { tipo: "falha_fonte"; mensagem: string }

consultarSancoes(
  pedido: { cnpj: string; incluirEncerradas: boolean; agora: Date },
  porta: ConsultaSancoesPort,
): Promise<ResultadoSancoes>
```

1. Se `validarCnpj` falhar, devolve `cnpj_invalido` sem chamar a porta (SANC-02).
2. Chama a porta para o CEIS e para o CNEP ao mesmo tempo, com `Promise.all`, e junta as duas listas (SANC-03). Se uma das chamadas lançar `ChaveApiError`, devolve `falha_chave`. Se lançar `FonteIndisponivelError`, devolve `falha_fonte`. Nos dois casos, nenhuma sanção do outro cadastro é devolvida (SANC-13). Qualquer outro erro sobe para o servidor.
3. Separa as sanções com `estaEncerrada`, usando `dataDeHojeEmBrasilia(agora)` (SANC-04).
4. Ordena cada lista pela data de início, da mais recente para a mais antiga. As sanções sem data de início vão para o fim. Nos empates, mantém a ordem CEIS, CNEP e a ordem da fonte.
5. Monta o relatório. Com `incluirEncerradas`, as encerradas vão em `encerradas`, separadas das vigentes (SANC-05). Sem ele, só a contagem vai em `encerradasOmitidas` (SANC-06).

O `dataConsulta` não está na lista do SANC-07. Ele entra porque a vigência depende dele: com ele, o agente sabe a que data o "vigente" se refere.

## Adaptador Portal da Transparência (`adapters/portal-transparencia.ts`)

```ts
criarConsultaSancoesPortal(opcoes: { fetch: Fetch; chave: string | undefined; timeoutMs?: number }): ConsultaSancoesPort
VARIAVEL_CHAVE = "PORTAL_TRANSPARENCIA_API_KEY"
```

Chave (SANC-10):
- Se a `chave` estiver ausente, vazia ou só com espaços, o adaptador lança `ChaveApiError` com o motivo `ausente`, sem chamar o `fetch` (CA-09).
- A chave vai com `trim` no cabeçalho `chave-api-dados`. Ela nunca entra na URL, em mensagens nem no log (SANC-12).

Mensagens de chave:

| Motivo | Mensagem |
|---|---|
| `ausente` | `Não foi possível consultar as sanções: a chave da API do Portal da Transparência não está configurada. Defina a variável de ambiente PORTAL_TRANSPARENCIA_API_KEY no servidor MCP. A chave é gratuita e pode ser obtida em https://portaldatransparencia.gov.br/api-de-dados/cadastrar-email.` |
| `recusada` | `Não foi possível consultar as sanções: o Portal da Transparência recusou a chave de API. Confira o valor da variável de ambiente PORTAL_TRANSPARENCIA_API_KEY. Uma chave válida pode ser obtida em https://portaldatransparencia.gov.br/api-de-dados/cadastrar-email.` |

O endereço de cadastro é o que a própria API indica na resposta 401, trocado para `https`.

Paginação:
- Começa na página 1 e para na primeira página vazia. Exemplos: 0 sanções dão 1 pedido, 5 sanções dão 2 pedidos e 68 sanções dão 6 pedidos. Parar quando a página vier com menos de 15 itens economizaria um pedido, mas dependeria do tamanho da página. Se o portal diminuísse esse tamanho, a resposta perderia sanções sem avisar.
- As páginas de um cadastro são pedidas uma de cada vez, porque o total não é conhecido. Os dois cadastros correm em paralelo, pelo caso de uso.
- Proteção contra laço infinito: o adaptador faz no máximo 50 pedidos por cadastro. Se a página 50 ainda vier com itens, a consulta dá `resposta_invalida`. Isso só acontece com mais de 735 sanções num cadastro, bem acima do maior caso visto.
- Cada pedido tem o seu próprio `AbortSignal.timeout(timeoutMs)`, que também cobre a leitura do corpo. O SANC-13 fala em mais de 10 s "para responder a um pedido", então o limite vale por pedido, e não para a consulta inteira.
- Não há nova tentativa automática.

| Situação | Resultado |
|---|---|
| 200 com um array no formato esperado | As sanções da página |
| 401 | `ChaveApiError` com o motivo `recusada` |
| 429 | `limite_requisicoes` |
| 400, 403, 5xx ou outro status | `resposta_http` |
| Falha com o sinal de timeout disparado | `tempo_esgotado` |
| `fetch` rejeita por outro motivo | `rede` |
| 200 com JSON quebrado, fora do schema, ou com data ou multa em formato desconhecido | `resposta_invalida` |
| 200 com sanção de outro CNPJ | `resposta_invalida` |
| Página 50 ainda com itens | `resposta_invalida` |

Sanção de outro CNPJ: hoje o filtro é exato. Se a API passar a ignorar o filtro, ou a trazer também a matriz e as filiais (o que a spec deixa fora do escopo), o adaptador falha. Isso evita atribuir à empresa sanções de outro CNPJ. A conferência compara `sancionado.codigoFormatado`, sem máscara e em maiúsculas, com o CNPJ consultado. Se o campo faltar, a sanção é aceita.

Mapeamento:

| Fonte | `Sancao` | Regra |
|---|---|---|
| (endpoint) | `cadastro` | `"CEIS"` ou `"CNEP"` |
| `tipoSancao.descricaoResumida` | `tipo` | texto |
| `fundamentacao[].descricao` | `fundamentacaoLegal` | lista de textos. Itens vazios são descartados, e uma lista vazia ou ausente faz o campo sumir. |
| `valorMulta` | `valorMulta` | multa |
| `orgaoSancionador.nome` | `orgaoSancionador.nome` | texto |
| `orgaoSancionador.siglaUf` | `orgaoSancionador.uf` | texto |
| `orgaoSancionador.esfera` | `orgaoSancionador.esfera` | texto |
| `dataInicioSancao` | `dataInicio` | data |
| `dataFimSancao` | `dataFim` | data |
| `numeroProcesso` | `numeroProcesso` | texto |

Regras:
- **texto:** a mesma do `consultar_cnpj`. `null`, ausente ou só espaços fazem o campo sumir. Os demais valores entram com `trim`.
- **data:** `DD/MM/AAAA` vira `AAAA-MM-DD`. `Sem informação`, vazio, `null` ou ausente fazem o campo sumir. Qualquer outro formato dá `resposta_invalida`. A vigência depende da data de fim, e um formato novo não pode virar "sem data" em silêncio, porque isso mostraria como vigente uma sanção encerrada.
- **multa:** o formato `1.234,56` vira o número em reais (`3.586.948,03` vira `3586948.03`). `0,00`, vazio, `null` ou ausente fazem o campo sumir, porque o CNEP põe `0,00` em toda sanção que não é multa, e o CA-06 pede o campo ausente, não zero. Qualquer outro formato dá `resposta_invalida`.
- `orgaoSancionador` só aparece se tiver pelo menos um campo.

Log: uma linha no `console.error` para cada falha, com o cadastro, a página, o motivo e o status, por exemplo `Portal da Transparência: falha ao consultar o CNEP do CNPJ 11222333000181, página 2 (motivo: resposta_http; HTTP 503)`. O log nunca traz a chave, os cabeçalhos ou o corpo da resposta.

## Servidor MCP (`server.ts`)

A assinatura passa a ser `criarServidor({ consultaCnpj, consultaSancoes, agora = () => new Date() })`. O `agora` existe para os testes fixarem a data.

`registerTool("consultar_sancoes", …)` (SANC-01):
- `title`: `Consultar sanções (CEIS e CNEP)`
- `description`: `Consulta as sanções de uma empresa pelo CNPJ em dois cadastros da CGU: o CEIS (Cadastro Nacional de Empresas Inidôneas e Suspensas) e o CNEP (Cadastro Nacional de Empresas Punidas, da Lei Anticorrupção). Para cada sanção traz cadastro, tipo, fundamentação legal, valor da multa, órgão sancionador (nome, UF e esfera), datas de início e fim e número do processo. Por padrão, traz só as sanções vigentes e informa quantas encerradas foram omitidas. Use incluirEncerradas para ver também as encerradas. Uma resposta sem sanções não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobre só esses dois cadastros e só o CNPJ informado, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. Esses cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como outros cadastros públicos, certidões de regularidade e processos judiciais, não são consultadas. Campos que a fonte não informa não aparecem. Os dados vêm da API do Portal da Transparência e podem estar alguns dias desatualizados.`
- `inputSchema`:
  - `cnpj`: o mesmo do `consultar_cnpj`, sem regex nem tamanho.
  - `incluirEncerradas`: `z.boolean().optional().describe("Se verdadeiro, traz também as sanções encerradas (com data de fim anterior a hoje), separadas das vigentes. Padrão: falso.")`. Usa `.optional()`, e não `.default(false)`, para o parâmetro aparecer como opcional na listagem (CA-13). Quando falta, o servidor trata como `false`.
- `annotations`: `readOnlyHint: true` (SANC-14), `destructiveHint: false`, `idempotentHint: true` e `openWorldHint: true`.

Resposta para cada resultado (um único `content` do tipo `text`). Há algo a mostrar quando `vigentes` não está vazia ou quando `encerradas` existe e não está vazia.

| Resultado | `isError` | Texto |
|---|---|---|
| `consultada`, com algo a mostrar | ausente | JSON do relatório, indentado com 2 espaços |
| `consultada`, nada a mostrar, sem encerradas omitidas | ausente | `Nenhuma sanção vigente encontrada no CEIS e no CNEP para o CNPJ 11.222.333/0001-81. Esse resultado não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobriu só esses dois cadastros e só esse CNPJ, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. Esses cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como outros cadastros públicos, certidões de regularidade e processos judiciais, não foram consultadas.` |
| `consultada`, nada a mostrar, com N encerradas omitidas | ausente | `Nenhuma sanção vigente encontrada no CEIS e no CNEP para o CNPJ 11.222.333/0001-81. 2 sanções encerradas foram omitidas; use incluirEncerradas: true para vê-las. Esse resultado não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobriu só esses dois cadastros e só esse CNPJ, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. Esses cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como outros cadastros públicos, certidões de regularidade e processos judiciais, não foram consultadas.` Com N = 1: `1 sanção encerrada foi omitida`. |
| `consultada` com `incluirEncerradas`, nada a mostrar | ausente | `Nenhuma sanção, vigente ou encerrada, encontrada no CEIS e no CNEP para o CNPJ 11.222.333/0001-81. Esse resultado não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobriu só esses dois cadastros e só esse CNPJ, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. Esses cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como outros cadastros públicos, certidões de regularidade e processos judiciais, não foram consultadas.` |
| `cnpj_invalido`, `falha_chave`, `falha_fonte` | `true` | A mensagem do resultado |
| Exceção inesperada | `true` | `Erro inesperado ao consultar as sanções. Tente de novo.` O erro completo vai só para o `console.error`. |

Os textos de "nada encontrado" dizem o que não foi encontrado no CEIS e no CNEP, que só esses dois cadastros e só esse CNPJ foram consultados e que o resultado não atesta idoneidade, regularidade nem ausência de impedimento. Eles não afirmam nem sugerem que a empresa é idônea, regular ou livre de sanções em outros cadastros (SANC-09). Os textos exatos vêm do [design da feature textos-idoneidade](../textos-idoneidade/design.md).

Exemplo do CA-04, sem `incluirEncerradas` (textos encurtados):

```json
{
  "cnpj": "11.222.333/0001-81",
  "dataConsulta": "2026-12-06",
  "vigentes": [
    {
      "cadastro": "CNEP",
      "tipo": "Multa",
      "fundamentacaoLegal": ["LEI 12846 - ART. 6º, I - MULTA, …"],
      "valorMulta": 3586948.03,
      "orgaoSancionador": { "nome": "CONTROLADORIA-GERAL DA UNIÃO", "esfera": "FEDERAL" },
      "dataInicio": "2026-10-14",
      "numeroProcesso": "00190.000000/2026-00"
    },
    {
      "cadastro": "CEIS",
      "tipo": "Suspensão",
      "fundamentacaoLegal": ["LEI 14133 - ART. 156, III - …"],
      "orgaoSancionador": { "nome": "PREFEITURA MUNICIPAL DE EXEMPLO", "uf": "SP", "esfera": "MUNICIPAL" },
      "dataInicio": "2026-06-06",
      "dataFim": "2026-12-06",
      "numeroProcesso": "123/2026"
    }
  ],
  "encerradasOmitidas": 1
}
```

Esta versão não usa `outputSchema`, pelo mesmo motivo do `consultar_cnpj`.

## Ponto de entrada (`index.ts`)

- Lê `process.env[VARIAVEL_CHAVE]` e passa o valor ao adaptador como veio. A regra da chave vazia fica no adaptador, onde é testada.
- Se a chave faltar, escreve no `console.error`: `mcp-empresas-br: PORTAL_TRANSPARENCIA_API_KEY não definida; consultar_sancoes vai responder com erro até ela ser configurada.` O valor da chave nunca é escrito.
- O servidor inicia com ou sem a chave (SANC-11).

## Configuração no Claude Code

O Claude Code inicia o servidor com a pasta de trabalho dele, que pode ser outra. Comportamento conferido com o Bun 1.3.14:

| Como o servidor é iniciado | A chave |
|---|---|
| `bun <abs>/src/index.ts`, a partir de uma pasta sem `.env` | ausente |
| O mesmo, a partir de outro projeto que tem `.env` com a mesma variável | **a do outro projeto** |
| `bun --env-file=<abs>/.env <abs>/src/index.ts`, de qualquer pasta | a do projeto. O `.env` da pasta atual é ignorado. |
| `--env-file` apontando para um arquivo que não existe | ausente, e o servidor inicia normalmente |
| Variável já definida no ambiente, mais `--env-file` | vale a do ambiente |

Por isso, o registro usa caminhos absolutos e o `--env-file`:

```sh
claude mcp add --scope user empresas-br -- \
  <caminho-do-bun> --env-file=<pasta-do-projeto>/.env <pasta-do-projeto>/src/index.ts
```

- A chave fica só no `.env`, que já está no `.gitignore`. O `claude mcp add -e PORTAL_TRANSPARENCIA_API_KEY=…` também funciona, mas grava a chave em texto puro na configuração do Claude Code (`~/.claude.json`, ou `.mcp.json` no escopo de projeto, que pode acabar versionado).
- Use o caminho absoluto do `bun` (`which bun`). Nesta máquina ele está dentro do `~/.nvm`, que pode não estar no `PATH` do Claude Code.
- Conferido: com os caminhos absolutos, o servidor atual responde ao `tools/list` a partir de uma pasta fora do projeto.

## Testes

Nenhum teste usa a rede ou uma chave real. O `bun test` carrega o `.env` da pasta do projeto, então a chave real fica em `process.env` durante os testes. Por isso, nenhum teste lê `process.env` nem importa o `index.ts`: o adaptador sempre recebe por parâmetro uma chave falsa, `chave-falsa-de-teste`.

As fixtures `test/fixtures/portal-ceis.json` e `test/fixtures/portal-cnep.json` seguem o formato real, com dados fictícios. Elas incluem `pessoa`, `fonteSancao`, `Sem informação`, `valorMulta: "0,00"`, `siglaUf: ""`, `esfera: null` e um nome de órgão com espaço no fim. Os cenários com muitas páginas são montados no teste, a partir de cópias de um item da fixture.

| CA | Arquivo | O que o teste verifica |
|---|---|---|
| CA-01 | `consultar-sancoes.test.ts`, `server.test.ts` | `11.222.333/0001-82` dá `cnpj_invalido`, e a porta não é chamada para nenhum dos dois cadastros. |
| CA-02 | `portal-transparencia.test.ts`, `server.test.ts` | As fixtures do CEIS e do CNEP viram as `Sancao` esperadas (`toEqual` com todos os campos). A URL é `…/ceis?codigoSancionado=11222333000181&pagina=1`, e o cabeçalho `chave-api-dados` leva a chave falsa. Pela tool, as duas sanções aparecem, cada uma com o seu cadastro, junto com o CNPJ formatado. |
| CA-03 | `portal-transparencia.test.ts` | Páginas com 15, 3 e 0 itens dão 18 sanções. Os pedidos vão às páginas 1, 2 e 3, e nenhum vai à página 4. |
| CA-04 | `sancao.test.ts`, `consultar-sancoes.test.ts`, `server.test.ts` | Com `agora` igual a 06/12/2026 em Brasília e fins em 05/12, 06/12 e sem data, o relatório traz 2 vigentes e `encerradasOmitidas: 1`. |
| CA-05 | `consultar-sancoes.test.ts`, `server.test.ts` | O mesmo cenário, com `incluirEncerradas`, traz 2 vigentes, 1 encerrada e nenhum `encerradasOmitidas`. |
| CA-06 | `portal-transparencia.test.ts`, `server.test.ts` | Uma sanção do CEIS sem `valorMulta` e com `dataFimSancao: "Sem informação"` fica sem as chaves `valorMulta` e `dataFim`. O mesmo acontece no CNEP com `valorMulta: "0,00"`. O JSON da tool também não tem essas chaves. |
| CA-07 | `server.test.ts` | A porta devolve `[]` para os dois cadastros, e o texto é exatamente o do CA-07, sem `isError`. |
| CA-08 | `consultar-sancoes.test.ts`, `server.test.ts` | Com duas sanções encerradas, o relatório traz `vigentes: []` e `encerradasOmitidas: 2`, e o texto diz "2 sanções encerradas foram omitidas", sem `isError`. |
| CA-09 | `portal-transparencia.test.ts`, `server.test.ts` | Com a chave `undefined`, `""` ou `"   "`, o adaptador lança `ChaveApiError` com o motivo `ausente` e o `fetch` é chamado 0 vezes. A mensagem cita a variável e o endereço de cadastro. Pela tool, a resposta tem `isError: true`. |
| CA-10 | `portal-transparencia.test.ts` | Um 401 dá `ChaveApiError` com o motivo `recusada`, e a mensagem cita a variável e o endereço. A chave falsa não aparece na mensagem nem em nada do que vai para o `console.error` (observado com `spyOn`). |
| CA-11 | `server.test.ts` e a prova do T6 | Com um adaptador sem chave, o `listTools` traz as duas tools e o `consultar_cnpj` responde como antes. Pelo stdio, sem nenhum `.env`, o servidor inicia. |
| CA-12 | `portal-transparencia.test.ts`, `consultar-sancoes.test.ts`, `server.test.ts` | No adaptador, `fetch` que rejeita, timeout (com `timeoutMs: 20`) e respostas 500 e 503 dão o motivo certo, inclusive quando a falha vem na página 2, depois de uma página 1 boa. No caso de uso, o CEIS devolve sanções e o CNEP lança erro: o resultado é `falha_fonte`, sem sanção nenhuma. Pela tool, a resposta tem `isError: true`, nenhuma linha `at …` e nada da sanção do CEIS. |
| CA-13 | `server.test.ts` | O `listTools` traz `consultar_sancoes` com as quatro anotações, `required` igual a `["cnpj"]` e `incluirEncerradas` do tipo `boolean`. |

Testes que não vêm dos CAs, mas do próprio design:
- A generalização do `erros.ts` (T1): as mensagens de hoje continuam iguais, e a tabela do Portal sai como neste design.
- `dataDeHojeEmBrasilia`: `2026-12-07T02:30Z` dá `2026-12-06`, e `2026-12-07T03:00Z` dá `2026-12-07`.
- A multa `3.586.948,03` vira `3586948.03`.
- Uma data ou uma multa em formato desconhecido dá `resposta_invalida`.
- Uma sanção de outro CNPJ dá `resposta_invalida`.
- Uma fonte que nunca devolve página vazia dá `resposta_invalida` depois de exatamente 50 pedidos.
- 429 dá `limite_requisicoes`, e 400 e 403 dão `resposta_http`.
- `esfera: null` e `siglaUf: ""` fazem os campos sumirem, e o nome do órgão entra com `trim`.
- Uma fundamentação vazia faz o campo sumir.
- As sanções saem ordenadas pela data de início, da mais recente para a mais antiga.
- Nada a mostrar com `incluirEncerradas` dá o texto "vigente ou encerrada".
- Uma exceção inesperada dá a mensagem genérica de sanções.
- Os testes atuais do `server.test.ts` passam a montar o servidor também com uma porta de sanções falsa.

## Tarefas previstas

Detalhes no `tasks.md`.

| Tarefa | O quê | CAs |
|---|---|---|
| T1 | Generalizar o `erros.ts`: `acao` e `fonte` com artigo. Atualizar o `brasilapi.ts` e os testes. | nenhum (refatoração; a suíte atual continua passando) |
| T2 | Domínio: `sancao.ts`, `ChaveApiError`, porta e caso de uso | CA-01, CA-04, CA-05, CA-08, CA-12 (sem resultado parcial) |
| T3 | Adaptador: `comum.ts`, sucesso, mapeamento e paginação | CA-02, CA-03, CA-06 |
| T4 | Adaptador: chave e falhas | CA-09, CA-10, CA-12 |
| T5 | Servidor e tool `consultar_sancoes` | CA-01, CA-02, CA-04 a CA-09, CA-11, CA-12, CA-13 |
| T6 | `index.ts` e configuração | CA-11 (pelo stdio, de fora da pasta e sem chave) |

Prova do T6: a suíte passa, e o servidor real, iniciado de outra pasta, sem `.env` e sem a variável, lista as duas tools como somente leitura. O comando abaixo deve imprimir `2`.

```sh
bun test && bunx tsc --noEmit && cd /tmp && printf '%s\n' '<initialize>' '<initialized>' '<tools/list>' \
  | env -u PORTAL_TRANSPARENCIA_API_KEY bun --no-env-file <pasta-do-projeto>/src/index.ts 2>/dev/null \
  | grep -o '"readOnlyHint":true' | wc -l
```

## Decisões e riscos

- **Só o CNPJ exato.** A busca não traz as sanções da matriz nem das filiais (fora do escopo), e a descrição da tool avisa. Se a fonte devolver uma sanção de outro CNPJ, a consulta falha em vez de mostrá-la.
- **Sem limite de tempo total.** Os 10 s valem por pedido, então uma empresa com muitas páginas pode levar mais que isso. O limite de 50 páginas impede um laço infinito.
- **Sem cache e sem nova tentativa**, como no `consultar_cnpj`.
- **O limite de requisições não foi confirmado.** Uma consulta típica faz de 2 a 4 pedidos: 1 por cadastro sem sanções e 2 por cadastro com até 15 sanções.
- **Sanções encerradas são raras na fonte.** O `incluirEncerradas` deve mudar pouco na prática.
- **CNPJ alfanumérico:** a API aceita o formato no filtro, mas ainda não existe sanção de CNPJ alfanumérico para confirmar que os dois casam.
- **Teste manual:** para achar um CNPJ com sanções, use um da primeira página de `/ceis?pagina=1`, pedida sem filtro.
