import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { criarConsultaCnpjBrasilApi } from "./adapters/brasilapi.ts";
import { criarConsultaSancoesPortal, VARIAVEL_CHAVE } from "./adapters/portal-transparencia.ts";
import { criarServidor } from "./server.ts";

// Ponto de composição. O stdout é o canal do protocolo: logs só no console.error.
const consultaCnpj = criarConsultaCnpjBrasilApi({ fetch });
// A chave vai como veio: a regra da chave ausente ou vazia fica no adaptador (SANC-10, SANC-11).
const chave = process.env[VARIAVEL_CHAVE];
const consultaSancoes = criarConsultaSancoesPortal({ fetch, chave });
const servidor = criarServidor({ consultaCnpj, consultaSancoes });

// O servidor inicia mesmo sem a chave. O aviso cita só o nome da variável, nunca o valor.
if (!chave?.trim()) {
  console.error(
    `mcp-empresas-br: ${VARIAVEL_CHAVE} não definida; ` +
      "consultar_sancoes vai responder com erro até ela ser configurada.",
  );
}

await servidor.connect(new StdioServerTransport());
console.error("mcp-empresas-br: servidor iniciado (stdio)");
