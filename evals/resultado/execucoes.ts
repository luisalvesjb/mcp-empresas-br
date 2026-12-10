/**
 * Leitura do JSON que o Promptfoo grava com `-o`: cada linha vira uma execução aprovada, reprovada ou
 * com erro (design, seção "Resultado"). Um erro é um problema de infraestrutura ou da própria suíte,
 * que não diz nada sobre o modelo (EVAL-12).
 *
 * A classificação depende de dois detalhes internos do Promptfoo 0.127.0, que não são contrato
 * público: o `metadata.graderError` do item do juiz que falhou e o prefixo do `reason` de uma asserção
 * `javascript` que lançou erro. Por isso a versão do Promptfoo fica fixa (design, decisão 8).
 */
import type { Caso } from "../casos.ts";

export type Situacao = "aprovada" | "reprovada" | "erro";

/** Uma execução de um caso. */
export interface Execucao {
  caso: string;
  critico: boolean;
  /** De 1 em diante. */
  repeticao: number;
  situacao: Situacao;
  motivos: string[];
  resposta: string;
  modelo?: string;
  versao?: string;
  plugins?: string[];
}

/**
 * O JSON da saída `-o` do Promptfoo, só com os campos lidos. O tipo é estrutural, e todo campo é
 * opcional: o JSON vem de um arquivo.
 */
export interface SaidaPromptfoo {
  results?: { results?: LinhaDoPromptfoo[] | null } | null;
}

export interface LinhaDoPromptfoo {
  testCase?: { metadata?: Record<string, unknown> | null } | null;
  response?: { output?: unknown; metadata?: Record<string, unknown> | null } | null;
  success?: boolean;
  error?: string | null;
  failureReason?: number;
  gradingResult?: { componentResults?: ItemDaAvaliacao[] | null } | null;
  repeatIndex?: number;
}

/** Um item de `gradingResult.componentResults`: o resultado de uma asserção. */
export interface ItemDaAvaliacao {
  pass?: boolean;
  reason?: string;
  assertion?: { type?: string } | null;
  metadata?: { graderError?: boolean } | null;
}

/** O que o Promptfoo grava no `reason` de uma asserção `javascript` que lançou erro. */
const PREFIXO_DE_ERRO_DA_FUNCAO = "Custom function threw error:";

/** A linha de um teste cujo provedor ou avaliação falhou (`ResultFailureReason.ERROR`). */
const FALHA_DE_EXECUCAO = 2;

export const MOTIVO_DA_EXECUCAO_AUSENTE = "execução ausente no resultado";

/**
 * As execuções de cada caso, na ordem de `casos` e, dentro de cada caso, pelo número da execução. A
 * linha é ligada ao caso por `testCase.metadata.caso`, e uma linha de um caso que não está em `casos`
 * é ignorada. Cada execução que falta no JSON, de 1 a `repeticoes`, conta como erro.
 */
export function lerExecucoes(saida: SaidaPromptfoo, casos: Caso[], repeticoes: number): Execucao[] {
  const linhas = Array.isArray(saida.results?.results) ? saida.results.results : [];
  const porId = new Map(casos.map((caso) => [caso.id, caso]));
  const lidas = new Map<string, Execucao[]>(casos.map((caso) => [caso.id, []]));

  for (const linha of linhas) {
    const id = linha.testCase?.metadata?.caso;
    const caso = typeof id === "string" ? porId.get(id) : undefined;
    if (caso !== undefined) {
      lidas.get(caso.id)?.push(lerLinha(linha, caso));
    }
  }

  return casos.flatMap((caso) => {
    const doCaso = lidas.get(caso.id) ?? [];
    const presentes = new Set(doCaso.map((execucao) => execucao.repeticao));
    const ausentes: Execucao[] = [];
    for (let repeticao = 1; repeticao <= repeticoes; repeticao++) {
      if (!presentes.has(repeticao)) {
        ausentes.push({
          caso: caso.id,
          critico: caso.critico,
          repeticao,
          situacao: "erro",
          motivos: [MOTIVO_DA_EXECUCAO_AUSENTE],
          resposta: "",
        });
      }
    }
    return [...doCaso, ...ausentes].sort((a, b) => a.repeticao - b.repeticao);
  });
}

function lerLinha(linha: LinhaDoPromptfoo, caso: Caso): Execucao {
  const metadata = linha.response?.metadata ?? {};
  const execucao: Execucao = {
    caso: caso.id,
    critico: caso.critico,
    // Com --repeat 1, o Promptfoo não grava o repeatIndex.
    repeticao: (typeof linha.repeatIndex === "number" ? linha.repeatIndex : 0) + 1,
    ...classificar(linha),
    resposta: textoDaSaida(linha.response?.output),
  };
  if (typeof metadata.modelo === "string") {
    execucao.modelo = metadata.modelo;
  }
  if (typeof metadata.versao === "string") {
    execucao.versao = metadata.versao;
  }
  if (Array.isArray(metadata.plugins)) {
    execucao.plugins = metadata.plugins.filter((plugin): plugin is string => typeof plugin === "string");
  }
  return execucao;
}

/** A classificação da linha (design, seção "Resultado"), regra por regra. */
function classificar(linha: LinhaDoPromptfoo): Pick<Execucao, "situacao" | "motivos"> {
  // 1. O provedor ou a avaliação falhou: a linha nem chegou às asserções.
  if (linha.failureReason === FALHA_DE_EXECUCAO) {
    return { situacao: "erro", motivos: [linha.error || "o Promptfoo marcou a execução com erro, sem mensagem"] };
  }

  // 2. Um item reprovado com erro não diz nada sobre o modelo.
  const reprovados = (linha.gradingResult?.componentResults ?? []).filter((item) => item.pass !== true);
  const doModelo = reprovados.filter((item) => !eErroDaAvaliacao(item));
  const comErro = reprovados.filter(eErroDaAvaliacao);

  // 3. Um item reprovado sem erro reprova a execução, mesmo que outro item tenha dado erro.
  if (doModelo.length > 0) {
    return { situacao: "reprovada", motivos: doModelo.map(motivoDoItem) };
  }
  // 4. Só itens com erro reprovaram.
  if (comErro.length > 0) {
    return { situacao: "erro", motivos: comErro.map(motivoDoItem) };
  }
  // 5. Nenhum item reprovou: vale o veredito da linha.
  if (linha.success === true) {
    return { situacao: "aprovada", motivos: [] };
  }
  return { situacao: "reprovada", motivos: [linha.error || "o Promptfoo reprovou a execução, sem dizer o motivo"] };
}

/**
 * O juiz que falhou (`graderError`) ou a asserção de uma regra que lançou erro. O prefixo só vale para
 * as asserções `javascript`: o `reason` do juiz é texto livre, que a resposta avaliada pode tentar
 * manipular, e um juiz que o começasse pelo prefixo transformaria uma reprovação em erro.
 */
function eErroDaAvaliacao(item: ItemDaAvaliacao): boolean {
  return (
    item.metadata?.graderError === true ||
    (item.assertion?.type === "javascript" && (item.reason ?? "").startsWith(PREFIXO_DE_ERRO_DA_FUNCAO))
  );
}

function motivoDoItem(item: ItemDaAvaliacao): string {
  const motivo = item.reason || "sem motivo";
  return item.assertion?.type === "llm-rubric" ? `[juiz] ${motivo}` : motivo;
}

function textoDaSaida(saida: unknown): string {
  if (typeof saida === "string") {
    return saida;
  }
  return saida === undefined || saida === null ? "" : JSON.stringify(saida);
}
