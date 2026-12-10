/**
 * O texto do relatório que o `bun run evals` mostra no fim da rodada (EVAL-13): o resultado, o Claude
 * Code e o modelo usados, os plugins carregados, as execuções aprovadas de cada caso, a taxa dos não
 * críticos e, para cada execução reprovada ou com erro, os motivos e a resposta inteira.
 *
 * A resposta e os motivos vêm do modelo, do juiz ou do stderr do Claude Code. Os caracteres de
 * controle deles saem escapados, para não mexerem no terminal.
 */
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
}: {
  decisao: Decisao;
  execucoes: Execucao[];
  /** O modelo pedido (`--modelo`), como `sonnet`. O resolvido vem das execuções. */
  modelo: string;
  /** O caminho do JSON completo da rodada. */
  arquivo: string;
  repeticoes: number;
}): string {
  const linhas = [
    `Evals do mcp-empresas-br: ${ROTULOS[decisao.resultado]}`,
    cabecalho(execucoes, modelo, repeticoes),
    `Plugins carregados: ${plugins(execucoes)}`,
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
