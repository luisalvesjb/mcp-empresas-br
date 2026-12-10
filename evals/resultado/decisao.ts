/**
 * A regra de aprovação da suíte (EVAL-11 e EVAL-12) e o código de saída de cada resultado (EVAL-01).
 */
import type { Execucao } from "./execucoes.ts";

export type Resultado = "aprovada" | "reprovada" | "inconclusiva";

export interface Decisao {
  resultado: Resultado;
  naoCriticos: { aprovadas: number; total: number };
  porCaso: { caso: string; critico: boolean; aprovadas: number; reprovadas: number; erros: number; total: number }[];
}

/** A taxa mínima de execuções não críticas aprovadas, em porcento (EVAL-11). */
export const MINIMO_DOS_NAO_CRITICOS = 90;

/** O código de saída do `bun run evals` para cada resultado (design, seção "Comando"). */
const CODIGOS: Record<Resultado, 0 | 1 | 2> = { aprovada: 0, reprovada: 1, inconclusiva: 2 };

/**
 * A regra de aprovação, nesta ordem:
 * 1. alguma execução de um caso crítico reprovou: **reprovada**;
 * 2. senão, houve algum erro: **inconclusiva**;
 * 3. senão, **aprovada** se pelo menos 90% das execuções não críticas passaram, e **reprovada** se não.
 *
 * A taxa é conferida em inteiros, sem arredondamento: 9 de 10 passa, e 17 de 19 não passa. Sem
 * nenhuma execução, não há o que aprovar, e o resultado é inconclusiva.
 */
export function decidirResultado(execucoes: Execucao[]): Decisao {
  const porCaso = new Map<string, Decisao["porCaso"][number]>();
  for (const { caso, critico, situacao } of execucoes) {
    let contagem = porCaso.get(caso);
    if (contagem === undefined) {
      contagem = { caso, critico, aprovadas: 0, reprovadas: 0, erros: 0, total: 0 };
      porCaso.set(caso, contagem);
    }
    contagem.total += 1;
    if (situacao === "aprovada") {
      contagem.aprovadas += 1;
    } else if (situacao === "reprovada") {
      contagem.reprovadas += 1;
    } else {
      contagem.erros += 1;
    }
  }

  const naoCriticas = execucoes.filter((execucao) => !execucao.critico);
  const naoCriticos = {
    aprovadas: naoCriticas.filter((execucao) => execucao.situacao === "aprovada").length,
    total: naoCriticas.length,
  };

  let resultado: Resultado;
  if (execucoes.some((execucao) => execucao.critico && execucao.situacao === "reprovada")) {
    resultado = "reprovada";
  } else if (execucoes.length === 0 || execucoes.some((execucao) => execucao.situacao === "erro")) {
    resultado = "inconclusiva";
  } else {
    resultado =
      naoCriticos.aprovadas * 100 >= naoCriticos.total * MINIMO_DOS_NAO_CRITICOS ? "aprovada" : "reprovada";
  }

  return { resultado, naoCriticos, porCaso: [...porCaso.values()] };
}

export function codigoDeSaida(resultado: Resultado): 0 | 1 | 2 {
  return CODIGOS[resultado];
}
