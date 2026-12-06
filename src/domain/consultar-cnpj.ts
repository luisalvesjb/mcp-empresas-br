import { formatarCnpj, validarCnpj } from "./cnpj.ts";
import type { Empresa } from "./empresa.ts";
import { FonteIndisponivelError } from "./erros.ts";
import type { ConsultaCnpjPort } from "./ports.ts";

export type ResultadoConsulta =
  | { tipo: "encontrada"; empresa: Empresa }
  | { tipo: "nao_encontrada"; cnpj: string } // cnpj formatado: "11.222.333/0001-81"
  | { tipo: "cnpj_invalido"; mensagem: string }
  | { tipo: "falha_fonte"; mensagem: string };

/**
 * Valida o CNPJ e, só se ele for válido, consulta a fonte (CNPJ-03).
 * Erros que não são `FonteIndisponivelError` sobem para quem chamou.
 */
export async function consultarCnpj(
  entrada: string,
  porta: ConsultaCnpjPort,
): Promise<ResultadoConsulta> {
  const validacao = validarCnpj(entrada);
  if (!validacao.ok) {
    return { tipo: "cnpj_invalido", mensagem: validacao.mensagem };
  }

  let empresa: Empresa | null;
  try {
    empresa = await porta.buscarPorCnpj(validacao.cnpj);
  } catch (erro) {
    if (erro instanceof FonteIndisponivelError) {
      return { tipo: "falha_fonte", mensagem: erro.message };
    }
    throw erro;
  }

  if (empresa === null) {
    return { tipo: "nao_encontrada", cnpj: formatarCnpj(validacao.cnpj) };
  }
  return { tipo: "encontrada", empresa };
}
