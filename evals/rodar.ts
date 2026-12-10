/**
 * `bun run evals`: liga as dependências reais ao `rodarEvals` (`rodada.ts`) e sai com o código do
 * resultado (design, seção "Comando"). O fluxo inteiro fica no `rodarEvals`, que o `bun test` cobre.
 *
 * Roda no Bun. O relatório vai para o stdout, e as mensagens para o stderr: este é um comando comum, e
 * não um servidor MCP (design, decisão 15).
 */
import { join, resolve } from "node:path";
import type { Ambiente } from "./ambiente.ts";
import type { SaidaDoComando } from "./pre-requisitos.ts";
import { rodarEvals } from "./rodada.ts";

/** A raiz do projeto: os caminhos que o `rodarEvals` passa são relativos a ela. */
const RAIZ = resolve(import.meta.dir, "..");

/** Quanto um comando dos pré-requisitos (`claude --version`, `claude auth status`, `node --version`) pode levar. */
const LIMITE_DOS_PRE_REQUISITOS_MS = 30_000;

/** Roda um comando sem shell, procurando-o no `PATH` do ambiente recebido. */
async function executar(comando: string, argumentos: string[], ambiente: Ambiente): Promise<SaidaDoComando> {
  const caminho = Bun.which(comando, { PATH: ambiente.PATH ?? "" });
  if (caminho === null) {
    return { encontrado: false, codigo: null, stdout: "", stderr: "" };
  }
  const processo = Bun.spawn([caminho, ...argumentos], {
    env: ambiente,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: LIMITE_DOS_PRE_REQUISITOS_MS,
  });
  const [stdout, stderr, codigo] = await Promise.all([
    new Response(processo.stdout).text(),
    new Response(processo.stderr).text(),
    processo.exited,
  ]);
  return { encontrado: true, codigo, stdout, stderr };
}

/** Roda o Promptfoo da raiz, no Node (pelo shebang do bin), com a saída dele na tela. */
async function executarPromptfoo(argumentos: string[], ambiente: Ambiente): Promise<number> {
  const processo = Bun.spawn([join(RAIZ, "node_modules/.bin/promptfoo"), ...argumentos], {
    cwd: RAIZ,
    env: ambiente,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  return processo.exited;
}

// O exitCode, e não o process.exit, para o relatório chegar inteiro ao stdout antes de o processo sair.
process.exitCode = await rodarEvals({
  argv: process.argv.slice(2),
  raiz: RAIZ,
  executar,
  executarPromptfoo,
  lerJson: (caminho) => Bun.file(join(RAIZ, caminho)).json(),
  escrever: (texto) => process.stdout.write(`${texto}\n`),
  avisar: (texto) => process.stderr.write(`${texto}\n`),
  agora: () => new Date(),
});
