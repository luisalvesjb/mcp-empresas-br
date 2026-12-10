import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { FonteIndisponivelError } from "../../src/domain/erros.ts";
import type { ConsultaCnpjPort, ConsultaSancoesPort } from "../../src/domain/ports.ts";
import { criarServidor } from "../../src/server.ts";
import { CENARIOS, type Cenario } from "../cenarios.ts";

/** A data fixa dos evals, a mesma dos testes: é a ela que "vigente" e "encerrada" se referem. */
export const AGORA = new Date("2026-12-06T12:00:00-03:00");

/** Os cenários pelo CNPJ sem máscara, que é como as portas o recebem do domínio. */
const POR_CNPJ = new Map<string, Cenario>(
  Object.values(CENARIOS).map((cenario) => [cenario.cnpj.replace(/[./-]/g, ""), cenario]),
);

/**
 * O servidor do produto, montado pelo mesmo `criarServidor`: as descrições das tools e os textos das
 * respostas são os que chegam a quem instala o servidor (EVAL-05). Só as portas mudam: elas respondem
 * os cenários fictícios pelo CNPJ, sem chamar nenhuma API e sem ler variável de ambiente (EVAL-06).
 * Um CNPJ fora dos cenários dá "Nenhuma empresa encontrada" e nenhuma sanção.
 */
export function criarServidorDeEvals(): McpServer {
  const consultaCnpj: ConsultaCnpjPort = {
    async buscarPorCnpj(cnpj) {
      return POR_CNPJ.get(cnpj)?.empresa ?? null;
    },
  };

  const consultaSancoes: ConsultaSancoesPort = {
    async buscarSancoes(cnpj, cadastro) {
      const sancoes = POR_CNPJ.get(cnpj)?.sancoes ?? [];
      if (sancoes === "fonte-indisponivel") {
        throw new FonteIndisponivelError({
          acao: "consultar as sanções",
          fonte: "o Portal da Transparência",
          motivo: "tempo_esgotado",
        });
      }
      return sancoes.filter((sancao) => sancao.cadastro === cadastro);
    },
  };

  return criarServidor({ consultaCnpj, consultaSancoes, agora: () => AGORA });
}
