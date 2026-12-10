/**
 * Os pré-requisitos dos evals (EVAL-03, design, seção "Comando"), conferidos antes de qualquer caso e
 * nesta ordem: o Claude Code executa, está logado, com o login da assinatura, o Node atende o Promptfoo
 * e o Promptfoo está instalado. A primeira falha encerra a conferência com a mensagem do design.
 *
 * Os comandos rodam com o ambiente sem credenciais (decisão 6): assim, o `claude auth status` vê o
 * mesmo login que o `claude -p` dos evals vai usar.
 *
 * O `claude auth status` devolve também o e-mail da conta, que nunca entra numa mensagem: do JSON, só
 * o `loggedIn` e o `authMethod` são lidos.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { semCredenciais, type Ambiente } from "./ambiente.ts";

/** Como um comando terminou. `encontrado` é falso quando ele não está no `PATH`. */
export interface SaidaDoComando {
  encontrado: boolean;
  codigo: number | null;
  stdout: string;
  stderr: string;
}

/** Roda um comando sem shell, com o ambiente dado. */
export type Executor = (comando: string, argumentos: string[], ambiente: Ambiente) => Promise<SaidaDoComando>;

export type PreRequisitos = { ok: true; versaoClaude: string } | { ok: false; mensagem: string };

/** O método de login da assinatura no `claude auth status`. */
const LOGIN_DA_ASSINATURA = "claude.ai";

/** O bin do Promptfoo, a partir da raiz do projeto. */
export const BIN_DO_PROMPTFOO = "node_modules/.bin/promptfoo";

const MENSAGENS = {
  claudeNaoEncontrado:
    "O Claude Code não foi encontrado no PATH. Instale-o (https://code.claude.com/docs/en/setup), faça login " +
    "com a conta da sua assinatura e rode de novo.",
  naoLogado: "O Claude Code não está logado. Rode claude auth login com a conta da sua assinatura e rode de novo.",
  loginIlegivel:
    "Não foi possível conferir o login do Claude Code: o claude auth status --json não respondeu o JSON esperado.",
  outroMetodo: (metodo: string) =>
    `O Claude Code está autenticado por ${metodo}. Os evals usam só o login da assinatura, para a rodada não ` +
    "ser cobrada na API: rode claude auth login.",
  node: (encontrado: string) =>
    `O Promptfoo precisa do Node.js 24 LTS (24.15.0 ou mais novo). Encontrado: ${encontrado}.`,
  semPromptfoo: "O Promptfoo não está instalado. Rode bun install.",
};

export async function verificarPreRequisitos(executar: Executor, raiz: string): Promise<PreRequisitos> {
  const ambiente = semCredenciais(process.env);

  // 1. O Claude Code executa.
  const versao = await executar("claude", ["--version"], ambiente);
  if (!versao.encontrado || versao.codigo !== 0) {
    return { ok: false, mensagem: MENSAGENS.claudeNaoEncontrado };
  }

  // 2. e 3. Está logado, e com o login da assinatura.
  const login = await executar("claude", ["auth", "status", "--json"], ambiente);
  if (!login.encontrado || login.codigo !== 0) {
    return { ok: false, mensagem: MENSAGENS.naoLogado };
  }
  const status = lerStatus(login.stdout);
  if (status === undefined) {
    return { ok: false, mensagem: MENSAGENS.loginIlegivel };
  }
  if (status.loggedIn !== true) {
    return { ok: false, mensagem: MENSAGENS.naoLogado };
  }
  if (status.authMethod !== LOGIN_DA_ASSINATURA) {
    const metodo = typeof status.authMethod === "string" ? status.authMethod : "um método não informado";
    return { ok: false, mensagem: MENSAGENS.outroMetodo(metodo) };
  }

  // 4. O Node atende o `engines` do Promptfoo fixo.
  const node = await executar("node", ["--version"], ambiente);
  const versaoDoNode = node.encontrado && node.codigo === 0 ? node.stdout.trim() : "";
  if (!nodeAtendeOPromptfoo(versaoDoNode)) {
    return { ok: false, mensagem: MENSAGENS.node(versaoDoNode || "nenhum") };
  }

  // 5. O Promptfoo está instalado.
  if (!existsSync(join(raiz, BIN_DO_PROMPTFOO))) {
    return { ok: false, mensagem: MENSAGENS.semPromptfoo };
  }

  return { ok: true, versaoClaude: versaoDoClaude(versao.stdout) };
}

/** Só os campos lidos do `claude auth status --json`. `undefined` quando a saída não é um objeto JSON. */
function lerStatus(stdout: string): { loggedIn?: unknown; authMethod?: unknown } | undefined {
  try {
    const status: unknown = JSON.parse(stdout);
    if (typeof status !== "object" || status === null || Array.isArray(status)) {
      return undefined;
    }
    const { loggedIn, authMethod } = status as Record<string, unknown>;
    return { loggedIn, authMethod };
  } catch {
    return undefined;
  }
}

/**
 * O `engines.node` do Promptfoo 0.127.0: `^22.22.2 || ^24.15.0 || >=26`. A versão vem do
 * `node --version`, como `v24.24.0`.
 */
function nodeAtendeOPromptfoo(versao: string): boolean {
  const partes = /^v?(\d+)\.(\d+)\.(\d+)/.exec(versao);
  if (partes === null) {
    return false;
  }
  const [maior, menor, correcao] = partes.slice(1).map(Number) as [number, number, number];
  if (maior === 22) {
    return menor > 22 || (menor === 22 && correcao >= 2);
  }
  if (maior === 24) {
    return menor >= 15;
  }
  return maior >= 26;
}

/** `2.1.340 (Claude Code)` → `2.1.340`. */
function versaoDoClaude(stdout: string): string {
  const texto = stdout.trim();
  return /\d+\.\d+\.\d+\S*/.exec(texto)?.[0] ?? (texto.split("\n")[0] || "(versão não informada)");
}
