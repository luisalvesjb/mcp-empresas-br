/**
 * O texto do relatório que o `bun run evals` mostra no fim da rodada (EVAL-13): o resultado, o Claude
 * Code e o modelo usados, os plugins carregados, a calibração do juiz, as execuções aprovadas de cada
 * caso, a taxa dos não críticos e, para cada execução reprovada ou com erro, os motivos e a resposta
 * inteira. Quando a calibração falha, os casos não rodam, e o relatório só traz a calibração (EVAL-17).
 *
 * A resposta e os motivos vêm do modelo, do juiz ou do stderr do Claude Code. Os caracteres de
 * controle deles saem escapados, para não mexerem no terminal.
 */
import type { Calibracao, ErroDeCalibracao } from "./calibracao.ts";
import { MINIMO_DOS_NAO_CRITICOS, type Decisao, type Resultado } from "./decisao.ts";
import type { Execucao } from "./execucoes.ts";

const ROTULOS: Record<Resultado, string> = {
  aprovada: "APROVADA",
  reprovada: "REPROVADA",
  inconclusiva: "INCONCLUSIVA",
};

/** As larguras das colunas "Caso" e "Crítico" da tabela. */
const LARGURA_DO_CASO = 8;
const LARGURA_DO_CRITICO = 9;

export function formatarRelatorio({
  decisao,
  execucoes,
  modelo,
  arquivo,
  repeticoes,
  calibracao,
}: {
  decisao: Decisao;
  execucoes: Execucao[];
  /** O modelo pedido (`--modelo`), como `sonnet`. O resolvido vem das execuções. */
  modelo: string;
  /** O caminho do JSON completo da rodada. */
  arquivo: string;
  repeticoes: number;
  /** A calibração do juiz que veio antes dos casos. O `bun run evals` sempre a passa. */
  calibracao?: Calibracao;
}): string {
  const linhas = [
    `Evals do mcp-empresas-br: ${ROTULOS[decisao.resultado]}`,
    cabecalho(execucoes, modelo, repeticoes),
    `Plugins carregados: ${plugins(execucoes)}`,
    ...(calibracao === undefined ? [] : [linhaDaCalibracao(calibracao)]),
    "",
    "Caso".padEnd(LARGURA_DO_CASO) + "Crítico".padEnd(LARGURA_DO_CRITICO) + "Aprovadas",
    ...decisao.porCaso.map(linhaDoCaso),
    naoCriticos(decisao.naoCriticos),
  ];

  const falhas = execucoes.filter((execucao) => execucao.situacao !== "aprovada");
  if (falhas.length > 0) {
    linhas.push("", "Execuções reprovadas ou com erro");
    falhas.forEach((execucao, indice) => {
      if (indice > 0) {
        linhas.push("");
      }
      linhas.push(...blocoDaExecucao(execucao));
    });
  }

  linhas.push("", `Resultado completo: ${arquivo}`);
  return linhas.join("\n");
}

/**
 * O relatório de uma calibração em que o juiz errou ou falhou (EVAL-17, CA-18): a rodada termina
 * inconclusiva, sem rodar os casos. Para cada referência, o veredito esperado, o obtido, o motivo do
 * juiz (ou da falha dele) e a resposta de referência.
 */
export function formatarRelatorioDaCalibracao({
  calibracao,
  modelo,
  versaoClaude,
  arquivo,
}: {
  calibracao: Calibracao;
  /** O modelo pedido (`--modelo`), que o juiz usa. */
  modelo: string;
  /** A versão do Claude Code, do `claude --version`: a calibração não passa pelo provedor do avaliado. */
  versaoClaude: string;
  /** O caminho do JSON completo da calibração. */
  arquivo: string;
}): string {
  const { total, erros } = calibracao;
  const linhas = [
    `Evals do mcp-empresas-br: ${ROTULOS.inconclusiva} (calibração do juiz)`,
    `Claude Code ${versaoClaude} · modelo do juiz: ${modelo}`,
    "",
    `O juiz errou ${erros.length} de ${total} ${total === 1 ? "referência" : "referências"}, e os casos não rodaram.`,
  ];
  erros.forEach((erro, indice) => {
    if (indice > 0) {
      linhas.push("");
    }
    linhas.push(...blocoDoErroDeCalibracao(erro));
  });
  linhas.push("", `Resultado completo da calibração: ${arquivo}`);
  return linhas.join("\n");
}

/** `Calibração do juiz: 9 de 9 referências com o veredito esperado` */
function linhaDaCalibracao({ total, erros }: Calibracao): string {
  return `Calibração do juiz: ${total - erros.length} de ${total} referências com o veredito esperado`;
}

function blocoDoErroDeCalibracao({ referencia, caso, esperado, obtido, motivo, resposta }: ErroDeCalibracao): string[] {
  const rotulo = obtido === "erro" ? "Motivo da falha" : "Motivo do juiz";
  return [
    `${referencia} (critério do ${caso}): esperado ${esperado}, obtido ${obtido}`,
    recuar(`  ${rotulo}: ${semControle(motivo).trimEnd()}`),
    recuar(`  Resposta de referência: ${semControle(resposta).trimEnd()}`),
  ];
}

/** `Claude Code 2.1.340 · modelo: sonnet (claude-sonnet-5-5) · 3 execuções por caso` */
function cabecalho(execucoes: Execucao[], modelo: string, repeticoes: number): string {
  const versoes = distintos(execucoes.map((execucao) => execucao.versao));
  const resolvidos = distintos(execucoes.map((execucao) => execucao.modelo));
  const claudeCode = versoes.length > 0 ? `Claude Code ${versoes.join(", ")}` : "Claude Code (versão não informada)";
  const modelos = resolvidos.length > 0 ? `${modelo} (${resolvidos.join(", ")})` : modelo;
  const porCaso = `${repeticoes} ${repeticoes === 1 ? "execução" : "execuções"} por caso`;
  return `${claudeCode} · modelo: ${modelos} · ${porCaso}`;
}

/** Os plugins carregados em alguma execução, sem repetir. A lista varia entre execuções. */
function plugins(execucoes: Execucao[]): string {
  const informados = execucoes.filter((execucao) => execucao.plugins !== undefined);
  if (informados.length === 0) {
    return "não informados";
  }
  const lista = distintos(informados.flatMap((execucao) => execucao.plugins ?? []));
  return lista.length > 0 ? lista.join(", ") : "nenhum";
}

/** `IDO-02  sim      2/3  1 reprovada` */
function linhaDoCaso({ caso, critico, aprovadas, reprovadas, erros, total }: Decisao["porCaso"][number]): string {
  const notas = [
    reprovadas > 0 ? `${reprovadas} ${reprovadas === 1 ? "reprovada" : "reprovadas"}` : "",
    erros > 0 ? `${erros} com erro` : "",
  ].filter((nota) => nota !== "");
  const linha = caso.padEnd(LARGURA_DO_CASO) + (critico ? "sim" : "não").padEnd(LARGURA_DO_CRITICO) + `${aprovadas}/${total}`;
  return notas.length > 0 ? `${linha}  ${notas.join(", ")}` : linha;
}

/** `Não críticos: 29 de 30 execuções aprovadas (96,7%; mínimo 90%)` */
function naoCriticos({ aprovadas, total }: Decisao["naoCriticos"]): string {
  if (total === 0) {
    return "Não críticos: nenhuma execução";
  }
  const taxa = ((aprovadas / total) * 100).toFixed(1).replace(".", ",");
  return `Não críticos: ${aprovadas} de ${total} execuções aprovadas (${taxa}%; mínimo ${MINIMO_DOS_NAO_CRITICOS}%)`;
}

function blocoDaExecucao({ caso, repeticao, situacao, motivos, resposta }: Execucao): string[] {
  const texto = semControle(resposta).trimEnd();
  return [
    `${caso}, execução ${repeticao}: ${situacao === "erro" ? "erro" : "reprovada"}`,
    ...motivos.map((motivo) => recuar(`  Motivo: ${semControle(motivo).trimEnd()}`)),
    recuar(`  Resposta: ${texto.trim() === "" ? "(vazia)" : texto}`),
  ];
}

/** As linhas depois da primeira ficam recuadas sob ela. Uma linha em branco fica vazia. */
function recuar(texto: string): string {
  return texto
    .split("\n")
    .map((linha, indice) => (indice === 0 || linha.trim() === "" ? linha.trimEnd() : `    ${linha}`))
    .join("\n");
}

/** Os caracteres de controle, menos a quebra de linha e a tabulação, como `\x1b`. */
function semControle(texto: string): string {
  return texto.replace(
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g,
    (caractere) => `\\x${caractere.charCodeAt(0).toString(16).padStart(2, "0")}`,
  );
}

function distintos(valores: (string | undefined)[]): string[] {
  return [...new Set(valores.filter((valor): valor is string => valor !== undefined && valor !== ""))];
}
