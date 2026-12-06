import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { criarConsultaCnpjBrasilApi } from "./adapters/brasilapi.ts";
import { criarServidor } from "./server.ts";

// Ponto de composição. O stdout é o canal do protocolo: logs só no console.error.
const consultaCnpj = criarConsultaCnpjBrasilApi({ fetch });
const servidor = criarServidor({ consultaCnpj });

await servidor.connect(new StdioServerTransport());
console.error("mcp-empresas-br: servidor iniciado (stdio)");
