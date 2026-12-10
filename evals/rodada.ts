/**
 * O fluxo do `bun run evals` (design, seção "Comando"):
 * 1. lê as opções;
 * 2. confere os pré-requisitos;
 * 3. calibra o juiz: roda o Promptfoo com `evals/calibracao.yaml` e `--repeat 1`. Se o juiz errar ou
 *    falhar em alguma referência, mostra o relatório da calibração e termina inconclusiva, sem rodar
 *    os casos (EVAL-17);
 * 4. roda o Promptfoo com `evals/promptfooconfig.yaml` e o número de repetições pedido;
 * 5. lê as execuções, decide o resultado (EVAL-11, EVAL-12), mostra o relatório (EVAL-13) e devolve o
 *    código de saída.
 *
 * As dependências são injetadas, para o `bun test` cobrir o fluxo sem o Claude Code nem o Promptfoo.
 * O `rodar.ts` liga as reais.
 *
 * Códigos de saída (EVAL-01): 0 aprovada, 1 reprovada, 2 inconclusiva (inclusive pela calibração) e 3
 * quando a suíte não pôde rodar (opção inválida, pré-requisito, falha do Promptfoo ou JSON ausente).
 */
import { ambienteDoPromptfoo, type Ambiente } from "./ambiente.ts";
import { REFERENCIAS } from "./calibracao.ts";
import { CASOS } from "./casos.ts";
import { argumentosDoPromptfoo, lerOpcoes } from "./opcoes.ts";
import { verificarPreRequisitos, type Executor } from "./pre-requisitos.ts";
import { lerCalibracao } from "./resultado/calibracao.ts";
import { codigoDeSaida, decidirResultado } from "./resultado/decisao.ts";
import { lerExecucoes, type SaidaPromptfoo } from "./resultado/execucoes.ts";
import { formatarRelatorio, formatarRelatorioDaCalibracao } from "./resultado/relatorio.ts";

export interface DependenciasDaRodada {
  argv: string[];
  /** A raiz do projeto, onde os pré-requisitos procuram o Promptfoo. Os caminhos abaixo são relativos a ela. */
  raiz: string;
  /** Roda os comandos dos pré-requisitos. */
  executar: Executor;
  /** Roda o Promptfoo com os argumentos e o ambiente dados e devolve o código de saída dele. */
  executarPromptfoo: (argumentos: string[], ambiente: Ambiente) => Promise<number>;
  /** Lê o JSON que o Promptfoo gravou no `-o`. */
  lerJson: (caminho: string) => Promise<unknown>;
  /** Escreve o relatório (stdout). */
  escrever: (texto: string) => void;
  /** Escreve as mensagens e o progresso (stderr). */
  avisar: (texto: string) => void;
  agora: () => Date;
}

export const CONFIG_DA_CALIBRACAO = "evals/calibracao.yaml";
export const CONFIG_DOS_CASOS = "evals/promptfooconfig.yaml";

/** Uma rodada por arquivo, ignorada pelo git (design, decisão 15). */
const PASTA_DOS_RESULTADOS = "evals/resultados";

/** O código de saída de quando a suíte não pôde rodar. */
export const NAO_RODOU = 3;

/** Uma das duas chamadas ao Promptfoo, com os nomes que as mensagens usam. */
interface Etapa {
  /** "na calibração do juiz" */
  na: string;
  /** "da calibração do juiz" */
  da: string;
  config: string;
  repeticoes: number;
  arquivo: string;
}

export async function rodarEvals(d: DependenciasDaRodada): Promise<number> {
  const opcoes = lerOpcoes(d.argv);
  if (!opcoes.ok) {
    d.avisar(opcoes.mensagem);
    return NAO_RODOU;
  }
  const { repeticoes, modelo } = opcoes;

  const preRequisitos = await verificarPreRequisitos(d.executar, d.raiz);
  if (!preRequisitos.ok) {
    d.avisar(preRequisitos.mensagem);
    return NAO_RODOU;
  }

  const ambiente = ambienteDoPromptfoo(process.env, { modelo, bun: process.execPath });
  const carimbo = carimboDe(d.agora());

  const etapaDaCalibracao: Etapa = {
    na: "na calibração do juiz",
    da: "da calibração do juiz",
    config: CONFIG_DA_CALIBRACAO,
    repeticoes: 1,
    arquivo: `${PASTA_DOS_RESULTADOS}/${carimbo}-calibracao.json`,
  };
  d.avisar(`Calibração do juiz: ${REFERENCIAS.length} respostas de referência, modelo ${modelo}.`);
  const saidaDaCalibracao = await rodarPromptfoo(d, etapaDaCalibracao, ambiente);
  if (saidaDaCalibracao === undefined) {
    return NAO_RODOU;
  }
  const calibracao = lerCalibracao(saidaDaCalibracao, REFERENCIAS);
  if (calibracao.erros.length > 0) {
    d.escrever(
      formatarRelatorioDaCalibracao({
        calibracao,
        modelo,
        versaoClaude: preRequisitos.versaoClaude,
        arquivo: etapaDaCalibracao.arquivo,
      }),
    );
    return codigoDeSaida("inconclusiva");
  }

  const etapaDosCasos: Etapa = {
    na: "nos casos",
    da: "dos casos",
    config: CONFIG_DOS_CASOS,
    repeticoes,
    arquivo: `${PASTA_DOS_RESULTADOS}/${carimbo}.json`,
  };
  const porCaso = `${repeticoes} ${repeticoes === 1 ? "execução" : "execuções"} por caso`;
  d.avisar(`Casos: ${CASOS.length} casos, ${porCaso}, modelo ${modelo}.`);
  const saidaDosCasos = await rodarPromptfoo(d, etapaDosCasos, ambiente);
  if (saidaDosCasos === undefined) {
    return NAO_RODOU;
  }

  const execucoes = lerExecucoes(saidaDosCasos, CASOS, repeticoes);
  const decisao = decidirResultado(execucoes);
  d.escrever(
    formatarRelatorio({ decisao, execucoes, modelo, arquivo: etapaDosCasos.arquivo, repeticoes, calibracao }),
  );
  return codigoDeSaida(decisao.resultado);
}

/**
 * Roda o Promptfoo numa etapa e lê o JSON que ele gravou. `undefined`, com a mensagem já dada, quando
 * a suíte não pôde rodar: o Promptfoo não iniciou, saiu com código diferente de 0 (com
 * `PROMPTFOO_FAILED_TEST_EXIT_CODE=0`, um teste reprovado não muda o código, design, decisão 12) ou não
 * gravou o JSON.
 */
async function rodarPromptfoo(
  d: DependenciasDaRodada,
  etapa: Etapa,
  ambiente: Ambiente,
): Promise<SaidaPromptfoo | undefined> {
  let codigo: number;
  try {
    codigo = await d.executarPromptfoo(argumentosDoPromptfoo(etapa), ambiente);
  } catch (erro) {
    d.avisar(`Não foi possível rodar o Promptfoo ${etapa.na} (${mensagemDe(erro)}), e a suíte não rodou.`);
    return undefined;
  }
  if (codigo !== 0) {
    d.avisar(`O Promptfoo saiu com código ${codigo} ${etapa.na}, e a suíte não rodou.`);
    return undefined;
  }

  let json: unknown;
  try {
    json = await d.lerJson(etapa.arquivo);
  } catch (erro) {
    d.avisar(
      `O Promptfoo não gravou o resultado ${etapa.da} em ${etapa.arquivo} (${mensagemDe(erro)}), e a suíte não rodou.`,
    );
    return undefined;
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    d.avisar(`O resultado ${etapa.da} em ${etapa.arquivo} não é o JSON do Promptfoo, e a suíte não rodou.`);
    return undefined;
  }
  return json as SaidaPromptfoo;
}

/** A data e a hora locais, para o nome do arquivo: `2026-12-09T14-30-05`. */
function carimboDe(data: Date): string {
  const dois = (numero: number) => String(numero).padStart(2, "0");
  return (
    `${data.getFullYear()}-${dois(data.getMonth() + 1)}-${dois(data.getDate())}` +
    `T${dois(data.getHours())}-${dois(data.getMinutes())}-${dois(data.getSeconds())}`
  );
}

function mensagemDe(erro: unknown): string {
  return erro instanceof Error ? erro.message : String(erro);
}
