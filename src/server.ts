import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { consultarCnpj, type ResultadoConsulta } from "./domain/consultar-cnpj.ts";
import type { ConsultaCnpjPort } from "./domain/ports.ts";

const ERRO_INESPERADO = "Erro inesperado ao consultar o CNPJ. Tente de novo.";

export function criarServidor({ consultaCnpj }: { consultaCnpj: ConsultaCnpjPort }): McpServer {
  const servidor = new McpServer({ name: "mcp-empresas-br", version: "0.1.0" });

  servidor.registerTool(
    "consultar_cnpj",
    {
      title: "Consultar CNPJ",
      description:
        "Consulta os dados cadastrais de uma empresa na Receita Federal pelo CNPJ: razão social, nome fantasia, " +
        "situação cadastral, data de abertura, CNAE principal, natureza jurídica, porte, capital social, município, " +
        "UF e sócios (nome e qualificação). Aceita CNPJ com ou sem máscara, numérico ou alfanumérico. Campos que a " +
        "fonte não informa não aparecem na resposta. Os dados vêm da base pública da Receita (via BrasilAPI) e " +
        "podem estar alguns dias desatualizados.",
      // Sem regex nem tamanho: a validação fica no domínio, com mensagem em português. Um erro
      // de schema sairia do zod, em inglês.
      inputSchema: {
        cnpj: z.string().describe("CNPJ com ou sem máscara. Ex.: 11.222.333/0001-81 ou 12.ABC.345/01DE-35"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ cnpj }) => {
      try {
        return paraResposta(await consultarCnpj(cnpj, consultaCnpj));
      } catch (erro) {
        // Sem este catch, o SDK mandaria a `message` do erro ao agente.
        console.error("consultar_cnpj: erro inesperado", erro);
        return texto(ERRO_INESPERADO, { erro: true });
      }
    },
  );

  return servidor;
}

function paraResposta(resultado: ResultadoConsulta): CallToolResult {
  switch (resultado.tipo) {
    case "encontrada":
      // Chaves `undefined` somem no stringify: campo não informado fica ausente (CNPJ-05).
      return texto(JSON.stringify(resultado.empresa, null, 2));
    case "nao_encontrada":
      // Não é erro (CNPJ-06).
      return texto(`Nenhuma empresa encontrada para o CNPJ ${resultado.cnpj}`);
    case "cnpj_invalido":
    case "falha_fonte":
      return texto(resultado.mensagem, { erro: true });
  }
}

/** Um único conteúdo de texto. `isError` só aparece quando é erro. */
function texto(mensagem: string, opcoes?: { erro: true }): CallToolResult {
  const content: CallToolResult["content"] = [{ type: "text", text: mensagem }];
  return opcoes?.erro ? { content, isError: true } : { content };
}
