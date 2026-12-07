import { formatarCnpj, validarCnpj } from "./cnpj.ts";
import { ChaveApiError, FonteIndisponivelError } from "./erros.ts";
import type { ConsultaSancoesPort } from "./ports.ts";
import { dataDeHojeEmBrasilia, estaEncerrada, type Sancao } from "./sancao.ts";

export interface RelatorioSancoes {
  /** Formatado: "11.222.333/0001-81". */
  cnpj: string;
  /** AAAA-MM-DD, no horário de Brasília. É a data a que "vigente" se refere. */
  dataConsulta: string;
  vigentes: Sancao[];
  /** Só com `incluirEncerradas` (SANC-05). */
  encerradas?: Sancao[];
  /** Só sem `incluirEncerradas`, e só se for maior que 0 (SANC-06). */
  encerradasOmitidas?: number;
}

export type ResultadoSancoes =
  | { tipo: "consultada"; relatorio: RelatorioSancoes }
  | { tipo: "cnpj_invalido"; mensagem: string }
  | { tipo: "falha_chave"; mensagem: string }
  | { tipo: "falha_fonte"; mensagem: string };

/**
 * Valida o CNPJ e, só se ele for válido, consulta o CEIS e o CNEP (SANC-02, SANC-03).
 * Se um dos cadastros falhar, o resultado é só o erro, sem as sanções do outro (SANC-13).
 * Erros que não são `ChaveApiError` nem `FonteIndisponivelError` sobem para quem chamou.
 */
export async function consultarSancoes(
  pedido: { cnpj: string; incluirEncerradas: boolean; agora: Date },
  porta: ConsultaSancoesPort,
): Promise<ResultadoSancoes> {
  const validacao = validarCnpj(pedido.cnpj);
  if (!validacao.ok) {
    return { tipo: "cnpj_invalido", mensagem: validacao.mensagem };
  }

  let sancoes: Sancao[];
  try {
    const [ceis, cnep] = await Promise.all([
      porta.buscarSancoes(validacao.cnpj, "CEIS"),
      porta.buscarSancoes(validacao.cnpj, "CNEP"),
    ]);
    // CEIS antes do CNEP: a ordenação é estável e mantém essa ordem nos empates.
    sancoes = [...ceis, ...cnep];
  } catch (erro) {
    if (erro instanceof ChaveApiError) {
      return { tipo: "falha_chave", mensagem: erro.message };
    }
    if (erro instanceof FonteIndisponivelError) {
      return { tipo: "falha_fonte", mensagem: erro.message };
    }
    throw erro;
  }

  const hoje = dataDeHojeEmBrasilia(pedido.agora);
  const vigentes = sancoes.filter((sancao) => !estaEncerrada(sancao, hoje)).sort(porInicioMaisRecente);
  const encerradas = sancoes.filter((sancao) => estaEncerrada(sancao, hoje)).sort(porInicioMaisRecente);

  const relatorio: RelatorioSancoes = { cnpj: formatarCnpj(validacao.cnpj), dataConsulta: hoje, vigentes };
  if (pedido.incluirEncerradas) {
    relatorio.encerradas = encerradas;
  } else if (encerradas.length > 0) {
    relatorio.encerradasOmitidas = encerradas.length;
  }
  return { tipo: "consultada", relatorio };
}

/** Data de início mais recente primeiro; sem data de início, no fim. Empates mantêm a ordem. */
function porInicioMaisRecente(a: Sancao, b: Sancao): number {
  if (a.dataInicio === b.dataInicio) {
    return 0;
  }
  if (a.dataInicio === undefined) {
    return 1;
  }
  if (b.dataInicio === undefined) {
    return -1;
  }
  return a.dataInicio < b.dataInicio ? 1 : -1;
}
