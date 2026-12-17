# mcp-empresas-br

Servidor MCP (transporte stdio) que expõe tools para agentes de IA consultarem dados públicos de empresas brasileiras.

## Comandos

- Instalar: `bun install`
- Todos os testes: `bun test`
- Um arquivo de teste: `bun test test/<arquivo>.test.ts`
- Checar tipos: `bunx tsc --noEmit`
- Rodar o servidor: `bun src/index.ts`

## Stack

Bun, TypeScript em modo strict, `@modelcontextprotocol/sdk`, `zod` e `bun:test`. Não adicione dependências sem perguntar.

## Arquitetura (hexagonal)

- `src/domain/`: regras e tipos puros. Não importa nada de `adapters/`, do SDK do MCP nem usa `fetch`.
- `src/domain/ports.ts`: interfaces que os adaptadores implementam.
- `src/adapters/`: um arquivo por fonte externa. Recebe `fetch` por injeção, para os testes usarem um fake.
- `src/server.ts`: registra as tools e depende só das portas.
- `src/index.ts`: ponto de composição: lê variáveis de ambiente, cria os adaptadores e conecta o stdio.

## Regras

- O stdout é o canal do protocolo MCP: nunca use `console.log`. Logs vão para `console.error`.
- Nunca registre em log chaves de API nem respostas completas das fontes.
- Erros devolvidos ao agente: mensagem em português, sem stack trace.
- Nomes do domínio em português (`razaoSocial`, `situacaoCadastral`); nomes de tools em snake_case (`consultar_cnpj`).

## Fluxo de trabalho

- Cada feature tem `spec.md`, `design.md` e `tasks.md` em `.specs/features/<feature>/`. Leia a spec antes de planejar qualquer coisa.
- Uma tarefa do `tasks.md` por vez. Os testes saem dos critérios de aceite (IDs `CA-xx`) e são escritos antes da implementação.
- Testes nunca chamam APIs reais: use fakes de `fetch`.
- Uma tarefa só termina com `bun test` e `bunx tsc --noEmit` passando. Mostre o comando e a saída.
- O vermelho do TDD deve falhar na asserção, não por import: crie primeiro os tipos e funções vazias, veja os testes falharem pelo motivo certo e só então implemente.
- Relatório de tarefa curto: o que mudou, a prova (comando e resultado) e só as decisões que precisam do dono. Sem repetir o que já está na spec, no design ou no tasks.md.
- Ao terminar uma tarefa, marque-a como feita no `tasks.md`. Não faça commit: quem mantém o projeto revisa e faz o commit.