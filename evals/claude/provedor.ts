/**
 * O provedor do Promptfoo (`file://claude/provedor.ts`), nos papéis avaliado e juiz. Ele roda o
 * `claude -p` sem shell, numa pasta temporária, e devolve ao Promptfoo a resposta, as chamadas das
 * tools e um `error` quando há problema de infraestrutura (EVAL-12). A tabela "Resultado de cada
 * chamada" do design diz o que sai em cada situação.
 *
 * O modelo e o caminho do Bun vêm das variáveis `EVALS_MODELO` e `EVALS_BUN`, que o `rodar.ts` passa
 * ao Promptfoo. O Promptfoo roda no Node, e o `process.execPath` dele seria o do Node.
 *
 * O Promptfoo carrega este arquivo no Node: só módulos `node:` e importações relativas. De pacotes,
 * só tipos, com `import type`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ApiProvider, ProviderOptions, ProviderResponse } from "promptfoo";
import {
  criarPastaDaChamada,
  montarChamadaAvaliado,
  montarChamadaJuiz,
  violacoesDoIsolamento,
  type Chamada,
  type Papel,
} from "./chamada.ts";
import { lerStream, type ResultadoDoStream } from "./stream.ts";

export interface ConfigDoProvedor {
  papel: Papel;
  /** O tempo limite de cada chamada, em milissegundos. Sem ele, o de `LIMITE_PADRAO_MS`. */
  limiteMs?: number;
}

/** O tempo limite de cada chamada (design, decisão 13). Estourá-lo é erro, e não reprovação. */
export const LIMITE_PADRAO_MS: Record<Papel, number> = { avaliado: 180_000, juiz: 120_000 };

/** Depois do SIGTERM do tempo limite, quanto esperar antes do SIGKILL. */
const ESPERA_ANTES_DO_SIGKILL_MS = 5_000;

/** Quantos caracteres do fim do stderr vão para o erro de um stream incompleto. */
const FIM_DO_STDERR = 500;

/** A raiz do projeto, onde está o servidor de evals: duas pastas acima deste arquivo. */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

export default class ProvedorClaudeCode implements ApiProvider {
  /** Como veio do YAML do Promptfoo, sem tipo: o `callApi` confere o papel. */
  readonly config: Record<string, unknown>;
  private readonly identificador: string;

  constructor(opcoes: ProviderOptions<Record<string, unknown>> = {}) {
    this.config = opcoes.config ?? {};
    this.identificador = opcoes.id ?? "file://claude/provedor.ts";
  }

  id(): string {
    return this.identificador;
  }

  async callApi(prompt: string): Promise<ProviderResponse> {
    const { papel, limiteMs } = this.config;
    // Sem o papel, o juiz rodaria com as tools do avaliado, e a guarda do init o aceitaria.
    if (papel !== "avaliado" && papel !== "juiz") {
      return { error: `papel do provedor inválido: ${JSON.stringify(papel)}. Use avaliado ou juiz na config.` };
    }
    const modelo = process.env.EVALS_MODELO;
    const bun = process.env.EVALS_BUN;
    if (!modelo || !bun) {
      const faltam = [modelo ? [] : ["EVALS_MODELO"], bun ? [] : ["EVALS_BUN"]].flat();
      const definidas = faltam.length === 1 ? "definida" : "definidas";
      return { error: `${faltam.join(" e ")} não ${definidas} no ambiente: rode os evals com bun run evals` };
    }
    const limite = typeof limiteMs === "number" && limiteMs > 0 ? limiteMs : LIMITE_PADRAO_MS[papel];

    const pasta = await criarPastaDaChamada();
    try {
      const chamada =
        papel === "avaliado"
          ? montarChamadaAvaliado({ pergunta: prompt, modelo, bun, raiz: RAIZ, pasta, ambiente: process.env })
          : montarChamadaJuiz({ prompt, modelo, pasta, ambiente: process.env });
      return responder(papel, await executar(chamada, limite), limite);
    } finally {
      await rm(pasta, { recursive: true, force: true });
    }
  }
}

/** Como o processo do `claude` terminou. */
interface Processo {
  codigo: number | null;
  sinal: string | null;
  stdout: string;
  stderr: string;
  tempoEsgotado: boolean;
  /** O erro ao iniciar o processo, como o ENOENT de um `claude` fora do PATH. */
  falha?: NodeJS.ErrnoException;
}

/** A tabela "Resultado de cada chamada" do design. */
function responder(papel: Papel, processo: Processo, limiteMs: number): ProviderResponse {
  if (processo.falha?.code === "ENOENT") {
    return { error: "Claude Code não encontrado no PATH" };
  }
  if (processo.falha !== undefined) {
    return { error: `não foi possível iniciar o Claude Code: ${processo.falha.message}` };
  }
  if (processo.tempoEsgotado) {
    return { error: `tempo limite de ${String(limiteMs / 1000).replace(".", ",")} s estourado` };
  }

  const stream = lerStream(processo.stdout);
  const { init, resultado } = stream;
  if (init === undefined || resultado === undefined) {
    const falta = init === undefined ? "o evento init" : "o evento result";
    const saida = processo.codigo ?? `nenhum, encerrado por ${processo.sinal}`;
    const stderr = processo.stderr.trim().slice(-FIM_DO_STDERR) || "(vazio)";
    return { error: `o stream do Claude Code terminou sem ${falta} (código de saída ${saida}). Fim do stderr: ${stderr}` };
  }

  const violacoes = violacoesDoIsolamento(init, papel);
  if (violacoes.length > 0) {
    return { error: `isolamento violado: ${violacoes.join("; ")}` };
  }

  const metadata = (limiteDeTurnos: boolean) => ({
    chamadas: stream.chamadas,
    modelo: init.modelo,
    versao: init.versao,
    plugins: init.plugins,
    limiteDeTurnos,
  });
  if (resultado.subtype === "success" && !resultado.isError) {
    return { output: resultado.texto ?? "", metadata: metadata(false) };
  }
  // O modelo que não para de chamar tools é reprovado pela regra `terminou`, e não conta como erro.
  // O `error_max_turns` vem com is_error: true, então esta verificação vem antes da de erro.
  if (papel === "avaliado" && resultado.subtype === "error_max_turns") {
    return { output: "", metadata: metadata(true) };
  }
  return { error: erroDoResultado(resultado, stream.statusDoLimite) };
}

/** Os `errors` ou o texto do resultado, com o `subtype` e, quando houver, o status do limite e o da API. */
function erroDoResultado(resultado: ResultadoDoStream, statusDoLimite: string | undefined): string {
  const mensagem = resultado.erros?.length ? resultado.erros.join("; ") : resultado.texto || "sem mensagem";
  const detalhes = [`subtype ${resultado.subtype}`];
  if (statusDoLimite !== undefined) {
    detalhes.push(`limite de uso: ${statusDoLimite}`);
  }
  if (typeof resultado.apiErrorStatus === "number") {
    detalhes.push(`status da API: ${resultado.apiErrorStatus}`);
  }
  return `o Claude Code terminou com erro: ${mensagem} (${detalhes.join("; ")})`;
}

/**
 * Roda a chamada sem shell e espera o processo terminar. No tempo limite, manda SIGTERM e, se ele não
 * sair, SIGKILL, e não espera os pipes fecharem.
 */
function executar(chamada: Chamada, limiteMs: number): Promise<Processo> {
  return new Promise((concluir) => {
    let stdout = "";
    let stderr = "";
    let tempoEsgotado = false;
    let concluido = false;
    let forcar: ReturnType<typeof setTimeout> | undefined;

    let filho: ChildProcess;
    try {
      filho = spawn(chamada.comando, chamada.argumentos, {
        cwd: chamada.pasta,
        env: chamada.ambiente,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (erro) {
      concluir({ codigo: null, sinal: null, stdout, stderr, tempoEsgotado, falha: erro as NodeJS.ErrnoException });
      return;
    }

    const limite = setTimeout(() => {
      tempoEsgotado = true;
      filho.kill("SIGTERM");
      forcar = setTimeout(() => filho.kill("SIGKILL"), ESPERA_ANTES_DO_SIGKILL_MS);
    }, limiteMs);

    const terminar = (codigo: number | null, sinal: string | null, falha?: NodeJS.ErrnoException) => {
      if (concluido) {
        return;
      }
      concluido = true;
      clearTimeout(limite);
      clearTimeout(forcar);
      if (tempoEsgotado) {
        filho.stdout?.destroy();
        filho.stderr?.destroy();
      }
      concluir({ codigo, sinal, stdout, stderr, tempoEsgotado, falha });
    };

    filho.stdout?.setEncoding("utf8").on("data", (parte: string) => (stdout += parte));
    filho.stderr?.setEncoding("utf8").on("data", (parte: string) => (stderr += parte));
    // O claude pode sair sem ler o stdin: o EPIPE não interessa, o resultado vem do stream.
    filho.stdin?.on("error", () => {});
    filho.on("error", (erro: NodeJS.ErrnoException) => terminar(null, null, erro));
    filho.on("exit", (codigo, sinal) => {
      if (tempoEsgotado) {
        terminar(codigo, sinal);
      }
    });
    filho.on("close", (codigo, sinal) => terminar(codigo, sinal));
    filho.stdin?.end(chamada.entrada);
  });
}
