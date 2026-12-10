import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { criarServidorDeEvals } from "./servidor.ts";

// Ponto de composição dos evals, ao lado do src/index.ts: o mesmo servidor, com portas falsas e data
// fixa. Não lê nenhuma variável de ambiente. O stdout é o canal do protocolo: logs só no console.error.
await criarServidorDeEvals().connect(new StdioServerTransport());
console.error("mcp-empresas-br: servidor de evals iniciado (stdio), com dados fictícios");
