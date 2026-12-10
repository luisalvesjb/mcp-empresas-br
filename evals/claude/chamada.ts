/**
 * Monta as chamadas ao Claude Code (CA-06, CA-07): o comando, os argumentos, o ambiente, a pasta e o
 * prompt. E confere, pelo evento `init`, se a execução ficou isolada (design, decisão 5).
 *
 * O prompt vai pelo stdin: o `--mcp-config` e o `--allowedTools` aceitam vários valores, e um prompt
 * posicional depois deles seria lido como mais um valor. O processo é iniciado sem shell, então nada
 * do prompt é interpretado.
 *
 * O Promptfoo carrega este arquivo no Node: só módulos `node:` e importações relativas.
 */
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { semCredenciais, type Ambiente } from "../ambiente.ts";
import { SISTEMA_DO_JUIZ } from "../juiz.ts";
import type { InitDoStream } from "./stream.ts";

/** Quem o Claude Code faz: o modelo avaliado, com as tools do servidor de evals, ou o juiz, sem nenhuma. */
export type Papel = "avaliado" | "juiz";

export interface Chamada {
  comando: "claude";
  argumentos: string[];
  ambiente: Ambiente;
  /** A pasta onde o processo roda: nova, fora do projeto e apagada no fim. */
  pasta: string;
  /** O prompt, que vai pelo stdin. */
  entrada: string;
}

/** O nome do servidor no `--mcp-config`, que dá o prefixo `mcp__evals__` às tools. */
const SERVIDOR = "evals";

/** As únicas tools do avaliado: as duas do servidor de evals (EVAL-04). */
export const TOOLS_DO_AVALIADO = [`mcp__${SERVIDOR}__consultar_cnpj`, `mcp__${SERVIDOR}__consultar_sancoes`];

/** O teto de turnos do avaliado (design, decisão 13). Os casos usam até 3. */
export const MAX_TURNOS_DO_AVALIADO = 10;

/** A origem da chave no `init` quando o Claude Code usa o login da assinatura (sondagens S1 a S3). */
const SEM_CHAVE_DE_API = "none";

/**
 * O que as duas chamadas têm em comum: o modelo, o stream com o `init`, nenhuma sessão gravada,
 * nenhuma tool própria do Claude Code, nenhum servidor MCP de fora, nenhuma configuração do usuário,
 * nenhum hook, nenhum conector do claude.ai e nenhum comando.
 */
function argumentosComuns(modelo: string, maxTurnos: number, extras: string[]): string[] {
  return [
    "-p",
    "--model",
    modelo,
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    "--max-turns",
    String(maxTurnos),
    "--tools",
    "",
    "--strict-mcp-config",
    ...extras,
    "--permission-mode",
    "dontAsk",
    "--setting-sources",
    "project,local",
    "--settings",
    JSON.stringify({ disableAllHooks: true, disableClaudeAiConnectors: true }),
    "--disable-slash-commands",
  ];
}

/**
 * O ambiente das duas chamadas: sem credenciais (EVAL-02) e sem CLAUDE.md nem memória automática
 * (EVAL-04). O `PWD` herdado apontaria para a pasta de quem rodou os evals, e não para a da chamada.
 */
function ambienteDaChamada(ambiente: Readonly<Record<string, string | undefined>>, pasta: string): Ambiente {
  return {
    ...semCredenciais(ambiente),
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    PWD: pasta,
  };
}

/** A chamada do modelo avaliado: só as duas tools do servidor de evals, já liberadas. */
export function montarChamadaAvaliado(p: {
  pergunta: string;
  modelo: string;
  /** O caminho absoluto do Bun, que inicia o servidor de evals. */
  bun: string;
  /** A raiz do projeto, onde está o `evals/servidor/index.ts`. */
  raiz: string;
  pasta: string;
  ambiente: Readonly<Record<string, string | undefined>>;
}): Chamada {
  const mcp = {
    mcpServers: {
      [SERVIDOR]: { type: "stdio", command: p.bun, args: ["--no-env-file", join(p.raiz, "evals/servidor/index.ts")] },
    },
  };
  return {
    comando: "claude",
    argumentos: argumentosComuns(p.modelo, MAX_TURNOS_DO_AVALIADO, [
      "--mcp-config",
      JSON.stringify(mcp),
      "--allowedTools",
      TOOLS_DO_AVALIADO.join(","),
    ]),
    ambiente: ambienteDaChamada(p.ambiente, p.pasta),
    pasta: p.pasta,
    entrada: p.pergunta,
  };
}

/** A chamada do juiz: nenhuma tool, nenhum servidor MCP, um turno e o prompt de sistema do juiz. */
export function montarChamadaJuiz(p: {
  prompt: string;
  modelo: string;
  pasta: string;
  ambiente: Readonly<Record<string, string | undefined>>;
}): Chamada {
  return {
    comando: "claude",
    argumentos: [...argumentosComuns(p.modelo, 1, []), "--system-prompt", SISTEMA_DO_JUIZ],
    ambiente: ambienteDaChamada(p.ambiente, p.pasta),
    pasta: p.pasta,
    entrada: p.prompt,
  };
}

/** Cria a pasta de uma chamada, vazia, no diretório temporário do sistema: fora do projeto e do CLAUDE.md dele. */
export async function criarPastaDaChamada(): Promise<string> {
  return mkdtemp(join(tmpdir(), "mcp-empresas-br-evals-"));
}

/**
 * A guarda do `init` (design, decisão 5): o que apareceu a mais ou a menos. Vazia quando está tudo
 * certo. Os plugins não contam: eles vão para o relatório.
 */
export function violacoesDoIsolamento(init: InitDoStream, papel: Papel): string[] {
  const tools = papel === "avaliado" ? TOOLS_DO_AVALIADO : [];
  const servidores = papel === "avaliado" ? [SERVIDOR] : [];
  const violacoes: string[] = [];

  for (const tool of init.tools) {
    if (!tools.includes(tool)) {
      violacoes.push(`tool não liberada: ${tool}`);
    }
  }
  for (const tool of tools) {
    if (!init.tools.includes(tool)) {
      violacoes.push(`faltou a tool ${tool}`);
    }
  }
  for (const { nome, status } of init.servidoresMcp) {
    if (!servidores.includes(nome)) {
      violacoes.push(`servidor MCP não previsto: ${nome} (${status})`);
    } else if (status !== "connected") {
      violacoes.push(`servidor MCP ${nome} com status ${status}, e não connected`);
    }
  }
  for (const nome of servidores) {
    if (!init.servidoresMcp.some((servidor) => servidor.nome === nome)) {
      violacoes.push(`faltou o servidor MCP ${nome}`);
    }
  }
  if (init.apiKeySource !== SEM_CHAVE_DE_API) {
    violacoes.push(`apiKeySource ${JSON.stringify(init.apiKeySource)}, e não "${SEM_CHAVE_DE_API}"`);
  }
  return violacoes;
}
