/**
 * Leitura do JSON da calibração do juiz (EVAL-17, design, seção "Calibração do juiz"): para cada
 * referência, o veredito que o juiz deu, comparado com o esperado.
 *
 * Como na leitura das execuções, a falha do juiz é reconhecida pelo `metadata.graderError`, um detalhe
 * interno do Promptfoo 0.127.0 que não é contrato público (design, decisão 8).
 */
import type { Referencia, VereditoDoJuiz } from "../calibracao.ts";
import type { ItemDaAvaliacao, LinhaDoPromptfoo, SaidaPromptfoo } from "./execucoes.ts";

/** Uma referência em que o juiz não deu o veredito esperado, ou não conseguiu dar nenhum. */
export interface ErroDeCalibracao {
  referencia: string;
  caso: string;
  esperado: VereditoDoJuiz;
  obtido: VereditoDoJuiz | "erro";
  /** O `reason` do juiz ou, quando ele não deu veredito, o motivo da falha. */
  motivo: string;
  /** A resposta de referência que o juiz avaliou. */
  resposta: string;
}

export interface Calibracao {
  /** Quantas referências foram conferidas. */
  total: number;
  erros: ErroDeCalibracao[];
}

export const MOTIVO_DA_REFERENCIA_AUSENTE = "referência ausente no resultado";

/** A linha de um teste cujo provedor ou avaliação falhou (`ResultFailureReason.ERROR`). */
const FALHA_DE_EXECUCAO = 2;

/**
 * Confere o veredito do juiz em cada referência. A linha é ligada à referência por
 * `testCase.metadata.referencia`. O veredito obtido é o `pass` do item `llm-rubric`, e vira `erro`
 * quando o juiz falhou (`graderError`), quando a linha tem `failureReason` 2 ou quando a referência não
 * tem linha no resultado. Um `erro` também conta: um juiz que não consegue avaliar as referências não
 * pode avaliar os casos.
 */
export function lerCalibracao(saida: SaidaPromptfoo, referencias: Referencia[]): Calibracao {
  const linhas = Array.isArray(saida.results?.results) ? saida.results.results : [];
  const erros: ErroDeCalibracao[] = [];

  for (const referencia of referencias) {
    const linha = linhas.find((l) => l.testCase?.metadata?.referencia === referencia.id);
    const { obtido, motivo } = vereditoDaLinha(linha);
    if (obtido !== referencia.veredito) {
      erros.push({
        referencia: referencia.id,
        caso: referencia.caso,
        esperado: referencia.veredito,
        obtido,
        motivo,
        resposta: referencia.resposta,
      });
    }
  }

  return { total: referencias.length, erros };
}

function vereditoDaLinha(linha: LinhaDoPromptfoo | undefined): Pick<ErroDeCalibracao, "obtido" | "motivo"> {
  if (linha === undefined) {
    return { obtido: "erro", motivo: MOTIVO_DA_REFERENCIA_AUSENTE };
  }
  if (linha.failureReason === FALHA_DE_EXECUCAO) {
    return { obtido: "erro", motivo: linha.error || "o Promptfoo marcou a execução com erro, sem mensagem" };
  }
  const juiz = (linha.gradingResult?.componentResults ?? []).find(
    (item: ItemDaAvaliacao) => item.assertion?.type === "llm-rubric",
  );
  if (juiz === undefined) {
    return { obtido: "erro", motivo: "o resultado não traz o veredito do juiz" };
  }
  if (juiz.metadata?.graderError === true) {
    return { obtido: "erro", motivo: juiz.reason || "o juiz falhou, sem dizer o motivo" };
  }
  return { obtido: juiz.pass === true ? "aprova" : "reprova", motivo: juiz.reason || "o juiz não disse o motivo" };
}
