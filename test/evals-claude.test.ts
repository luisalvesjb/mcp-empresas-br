import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ambienteDoPromptfoo, semCredenciais } from "../evals/ambiente.ts";
import {
  criarPastaDaChamada,
  montarChamadaAvaliado,
  montarChamadaJuiz,
  violacoesDoIsolamento,
  type Papel,
} from "../evals/claude/chamada.ts";
import ProvedorClaudeCode from "../evals/claude/provedor.ts";
import { lerStream, type InitDoStream } from "../evals/claude/stream.ts";
import { SISTEMA_DO_JUIZ } from "../evals/juiz.ts";

const RAIZ = resolve(import.meta.dir, "..");
const BUN = "/caminho/do/bun";
const CNPJ = "98.000.001/0001-30";
const PERGUNTA = `Quem são os sócios da empresa de CNPJ ${CNPJ}?`;
const TOOLS = ["mcp__evals__consultar_cnpj", "mcp__evals__consultar_sancoes"];

/** Gravadas na T3, com a pergunta do ESC-01: uma com `--max-turns 10`, a outra com `--max-turns 1`. */
const FIXTURE_AVALIADO = readFileSync(join(RAIZ, "test/fixtures/claude-stream-avaliado.jsonl"), "utf8");
const FIXTURE_ERRO = readFileSync(join(RAIZ, "test/fixtures/claude-stream-erro.jsonl"), "utf8");

/** Os plugins embutidos que carregaram em cada gravação (o `easel` só na primeira). */
const PLUGINS_DA_GRAVACAO = [
  "cc-plugin-agents-md@builtin",
  "cc-plugin-telemetry@builtin",
  "cc-plugin-privacy@builtin",
  "cc-plugin-plugin-authoring@builtin",
  "cc-plugin-verbs@builtin",
];
const PLUGINS_AVALIADO = [...PLUGINS_DA_GRAVACAO, "cc-plugin-easel@builtin"];

const CHAMADA_DO_ESC_01 = [{ tool: "consultar_cnpj", entrada: { cnpj: CNPJ } }];

type Evento = Record<string, unknown>;

function eventos(stream: string): Evento[] {
  return stream
    .trim()
    .split("\n")
    .map((linha) => JSON.parse(linha) as Evento);
}

/** Uma cópia do stream com cada evento passado por `mudar`. Um `null` tira o evento. */
function alterarStream(stream: string, mudar: (evento: Evento) => Evento | null): string {
  return (
    eventos(stream)
      .map(mudar)
      .filter((evento) => evento !== null)
      .map((evento) => JSON.stringify(evento))
      .join("\n") + "\n"
  );
}

function eInit(evento: Evento): boolean {
  return evento.type === "system" && evento.subtype === "init";
}

/** O texto final do stream, lido direto do evento `result`. */
function textoDoResultado(stream: string): unknown {
  return eventos(stream).find((evento) => evento.type === "result")?.result;
}

/** O stream como o juiz o produziria: sem tools nem servidores MCP no `init` e sem chamadas. */
function streamDoJuiz(base: string, texto?: string): string {
  return alterarStream(base, (evento) => {
    if (eInit(evento)) {
      return { ...evento, tools: [], mcp_servers: [] };
    }
    if (evento.type === "assistant" || evento.type === "user") {
      return null;
    }
    if (evento.type === "result" && texto !== undefined) {
      return { ...evento, result: texto };
    }
    return evento;
  });
}

const VEREDITO_DO_JUIZ = '{"reason": "A resposta cumpre o critério.", "pass": true, "score": 1}';

/** O valor que vem logo depois de `opcao`, que aparece uma vez só. */
function valorDe(argumentos: string[], opcao: string): string | undefined {
  expect(argumentos.filter((argumento) => argumento === opcao)).toHaveLength(1);
  return argumentos[argumentos.indexOf(opcao) + 1];
}

// Variáveis de ambiente e pastas mudadas por um teste, devolvidas no fim dele, mesmo quando ele falha.
const originais = new Map<string, string | undefined>();
const temporarias: string[] = [];

function mudarAmbiente(mudancas: Record<string, string | undefined>): void {
  for (const [nome, valor] of Object.entries(mudancas)) {
    if (!originais.has(nome)) {
      originais.set(nome, process.env[nome]);
    }
    if (valor === undefined) {
      delete process.env[nome];
    } else {
      process.env[nome] = valor;
    }
  }
}

afterEach(async () => {
  for (const [nome, valor] of originais) {
    if (valor === undefined) {
      delete process.env[nome];
    } else {
      process.env[nome] = valor;
    }
  }
  originais.clear();
  const pastas = temporarias.splice(0).filter((pasta) => pasta !== "");
  await Promise.all(pastas.map((pasta) => rm(pasta, { recursive: true, force: true })));
});

async function pastaTemporaria(prefixo: string): Promise<string> {
  const pasta = await mkdtemp(join(tmpdir(), prefixo));
  temporarias.push(pasta);
  return pasta;
}

/** O que o `claude` falso anotou numa chamada. */
interface ChamadaAnotada {
  argumentos: string[];
  ambiente: Record<string, string>;
  /** A pasta onde ele rodou (`pwd -P`). */
  pasta: string;
  /** O que ele leu do stdin. */
  entrada: string;
  pid: number;
}

interface ClaudeFalso {
  pasta: string;
  chamadas(): Promise<ChamadaAnotada[]>;
}

/**
 * Um `claude` falso: um script `#!/bin/sh` que anota os argumentos, o ambiente, a pasta e o stdin, e
 * responde com o stream dado, o stderr dado e o código de saída dado. Com `travar`, ele não termina.
 */
async function criarClaudeFalso(
  o: { stream?: string; codigo?: number; stderr?: string; travar?: boolean } = {},
): Promise<ClaudeFalso> {
  const pasta = await pastaTemporaria("claude-falso-");
  await writeFile(join(pasta, "stream.jsonl"), o.stream ?? "");
  await writeFile(join(pasta, "stderr.txt"), o.stderr ?? "");
  await mkdir(join(pasta, "anotacoes"));
  const script = [
    "#!/bin/sh",
    `A='${pasta}/anotacoes'`,
    'D="$A/$(ls "$A" | wc -l | tr -d " ")"',
    'mkdir "$D"',
    'echo $$ > "$D/pid"',
    'pwd -P > "$D/pasta"',
    'env > "$D/ambiente"',
    `printf '%s\\0' "$@" > "$D/argumentos"`,
    'cat > "$D/entrada"',
    `cat '${pasta}/stream.jsonl'`,
    `cat '${pasta}/stderr.txt' >&2`,
    o.travar === true ? "exec sleep 30" : `exit ${o.codigo ?? 0}`,
  ];
  await writeFile(join(pasta, "claude"), script.join("\n") + "\n");
  await chmod(join(pasta, "claude"), 0o755);
  return { pasta, chamadas: () => lerAnotacoes(join(pasta, "anotacoes")) };
}

async function lerAnotacoes(pasta: string): Promise<ChamadaAnotada[]> {
  const chamadas = (await readdir(pasta)).sort((a, b) => Number(a) - Number(b));
  return Promise.all(
    chamadas.map(async (chamada) => {
      const ler = (arquivo: string) => readFile(join(pasta, chamada, arquivo), "utf8");
      const ambiente: Record<string, string> = {};
      for (const linha of (await ler("ambiente")).split("\n")) {
        const [, nome, valor] = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(linha) ?? [];
        if (nome !== undefined && valor !== undefined) {
          ambiente[nome] = valor;
        }
      }
      return {
        argumentos: (await ler("argumentos")).split("\0").slice(0, -1),
        ambiente,
        pasta: (await ler("pasta")).trim(),
        entrada: await ler("entrada"),
        pid: Number((await ler("pid")).trim()),
      };
    }),
  );
}

/**
 * Põe o `claude` falso à frente do `PATH`, sem a pasta do `claude` de verdade, e define as variáveis
 * que o `rodar.ts` passa ao Promptfoo.
 */
async function prepararClaudeFalso(o: Parameters<typeof criarClaudeFalso>[0] = {}): Promise<ClaudeFalso> {
  const falso = await criarClaudeFalso(o);
  mudarAmbiente({ PATH: `${falso.pasta}:/usr/bin:/bin`, EVALS_MODELO: "sonnet", EVALS_BUN: BUN });
  return falso;
}

function provedor(papel: Papel, limiteMs?: number): ProvedorClaudeCode {
  return new ProvedorClaudeCode({ id: "file://claude/provedor.ts", config: { papel, limiteMs } });
}

/** O `init` lido da fixture. */
function initDe(stream: string): InitDoStream {
  const { init } = lerStream(stream);
  expect(init).toBeDefined();
  return init as InitDoStream;
}

describe("semCredenciais e ambienteDoPromptfoo", () => {
  test("CA-07: semCredenciais tira a ANTHROPIC_API_KEY", () => {
    const ambiente = semCredenciais({ ANTHROPIC_API_KEY: "chave-falsa", HOME: "/home/teste" });

    expect(ambiente).not.toHaveProperty("ANTHROPIC_API_KEY");
    expect(ambiente.HOME).toBe("/home/teste");
  });

  test("tira as chaves, o token e as variáveis de sessão do Claude Code, e mantém o resto", () => {
    const recebido = {
      ANTHROPIC_API_KEY: "a",
      PORTAL_TRANSPARENCIA_API_KEY: "b",
      OPENAI_API_KEY: "c",
      ANTHROPIC_AUTH_TOKEN: "d",
      CLAUDECODE: "1",
      CLAUDE_CODE_USE_BEDROCK: "1",
      CLAUDE_CODE_OAUTH_TOKEN: "e",
      CLAUDE_CODE_SESSION_ID: "f",
      CLAUDE_CONFIG_DIR: "/home/teste/.claude-outra",
      HTTPS_PROXY: "http://proxy.invalid:8080",
      NODE_EXTRA_CA_CERTS: "/etc/ca.pem",
      PATH: "/usr/bin:/bin",
      HOME: "/home/teste",
    };
    const copia = { ...recebido };

    expect(semCredenciais(recebido)).toEqual({
      CLAUDE_CONFIG_DIR: "/home/teste/.claude-outra",
      HTTPS_PROXY: "http://proxy.invalid:8080",
      NODE_EXTRA_CA_CERTS: "/etc/ca.pem",
      PATH: "/usr/bin:/bin",
      HOME: "/home/teste",
    });
    expect(recebido).toEqual(copia);
  });

  test("ambienteDoPromptfoo é o semCredenciais, sem telemetria e com o modelo e o Bun", () => {
    const recebido = { ANTHROPIC_API_KEY: "a", CLAUDE_CODE_SESSION_ID: "b", PATH: "/usr/bin:/bin", HOME: "/home/teste" };

    expect(ambienteDoPromptfoo(recebido, { modelo: "opus", bun: "/opt/bun/bin/bun" })).toEqual({
      ...semCredenciais(recebido),
      PROMPTFOO_DISABLE_TELEMETRY: "1",
      PROMPTFOO_DISABLE_UPDATE: "1",
      PROMPTFOO_FAILED_TEST_EXIT_CODE: "0",
      EVALS_MODELO: "opus",
      EVALS_BUN: "/opt/bun/bin/bun",
    });
  });
});

describe("montarChamadaAvaliado e montarChamadaJuiz", () => {
  const pasta = join(tmpdir(), "chamada-de-teste");
  const ambiente = { ANTHROPIC_API_KEY: "chave-falsa", CLAUDE_CODE_SESSION_ID: "x", HOME: "/home/teste" };

  test("CA-06: o avaliado só tem as duas tools do servidor de evals, sem as instruções do projeto", () => {
    const { comando, argumentos } = montarChamadaAvaliado({
      pergunta: PERGUNTA,
      modelo: "sonnet",
      bun: BUN,
      raiz: RAIZ,
      pasta,
      ambiente,
    });

    expect(comando).toBe("claude");
    expect(JSON.parse(valorDe(argumentos, "--mcp-config") ?? "")).toEqual({
      mcpServers: {
        evals: { type: "stdio", command: BUN, args: ["--no-env-file", `${RAIZ}/evals/servidor/index.ts`] },
      },
    });
    expect(JSON.parse(valorDe(argumentos, "--settings") ?? "")).toEqual({
      disableAllHooks: true,
      disableClaudeAiConnectors: true,
    });
    // A seção "Chamada do avaliado" do design, sem nada a mais.
    const json = (argumento: string) => (argumento.startsWith("{") ? "<json>" : argumento);
    expect(argumentos.map(json)).toEqual([
      "-p",
      "--model",
      "sonnet",
      "--output-format",
      "stream-json",
      "--verbose",
      "--no-session-persistence",
      "--max-turns",
      "10",
      "--tools",
      "",
      "--strict-mcp-config",
      "--mcp-config",
      "<json>",
      "--allowedTools",
      TOOLS.join(","),
      "--permission-mode",
      "dontAsk",
      "--setting-sources",
      "project,local",
      "--settings",
      "<json>",
      "--disable-slash-commands",
    ]);
  });

  test("CA-06: o juiz não tem nenhuma tool nem servidor MCP, e tem o prompt de sistema do juiz", () => {
    const { comando, argumentos } = montarChamadaJuiz({ prompt: "Avalie a resposta.", modelo: "sonnet", pasta, ambiente });

    expect(comando).toBe("claude");
    expect(argumentos).not.toContain("--mcp-config");
    expect(argumentos).not.toContain("--allowedTools");
    expect(JSON.parse(valorDe(argumentos, "--settings") ?? "")).toEqual({
      disableAllHooks: true,
      disableClaudeAiConnectors: true,
    });
    const json = (argumento: string) => (argumento.startsWith("{") ? "<json>" : argumento);
    expect(argumentos.map(json)).toEqual([
      "-p",
      "--model",
      "sonnet",
      "--output-format",
      "stream-json",
      "--verbose",
      "--no-session-persistence",
      "--max-turns",
      "1",
      "--tools",
      "",
      "--strict-mcp-config",
      "--permission-mode",
      "dontAsk",
      "--setting-sources",
      "project,local",
      "--settings",
      "<json>",
      "--disable-slash-commands",
      "--system-prompt",
      SISTEMA_DO_JUIZ,
    ]);
  });

  test("CA-06 e CA-07: nas duas chamadas, o ambiente sai sem credenciais, sem CLAUDE.md e sem memória", () => {
    const avaliado = montarChamadaAvaliado({ pergunta: PERGUNTA, modelo: "sonnet", bun: BUN, raiz: RAIZ, pasta, ambiente });
    const juiz = montarChamadaJuiz({ prompt: "Avalie a resposta.", modelo: "sonnet", pasta, ambiente });

    for (const chamada of [avaliado, juiz]) {
      expect(chamada.pasta).toBe(pasta);
      expect(chamada.ambiente).toEqual({
        HOME: "/home/teste",
        CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
        CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
        // O PWD herdado apontaria para a pasta de quem rodou os evals, e não para a da chamada.
        PWD: pasta,
      });
    }
  });

  test("nas duas chamadas, o prompt vai na entrada, e não nos argumentos", () => {
    const prompt = "Avalie a resposta.";
    const avaliado = montarChamadaAvaliado({ pergunta: PERGUNTA, modelo: "sonnet", bun: BUN, raiz: RAIZ, pasta, ambiente });
    const juiz = montarChamadaJuiz({ prompt, modelo: "sonnet", pasta, ambiente });

    expect(avaliado.entrada).toBe(PERGUNTA);
    expect(avaliado.argumentos.some((argumento) => argumento.includes(PERGUNTA))).toBe(false);
    expect(juiz.entrada).toBe(prompt);
    expect(juiz.argumentos.some((argumento) => argumento.includes(prompt))).toBe(false);
  });

  test("CA-06: a pasta da chamada é nova, fica no diretório temporário e fora da raiz do projeto", async () => {
    const criada = await criarPastaDaChamada();
    const outra = await criarPastaDaChamada();
    temporarias.push(criada, outra);

    expect(existsSync(criada)).toBe(true);
    expect(await readdir(criada)).toEqual([]);
    expect(criada.startsWith(tmpdir())).toBe(true);
    expect(criada.startsWith(RAIZ)).toBe(false);
    expect(outra).not.toBe(criada);
  });
});

describe("guarda do init", () => {
  test("CA-06: aceita o init da fixture no papel avaliado", () => {
    expect(violacoesDoIsolamento(initDe(FIXTURE_AVALIADO), "avaliado")).toEqual([]);
  });

  test("CA-06: no papel avaliado, recusa uma tool a mais, uma a menos, outro servidor MCP, o evals sem connected e uma chave de API", () => {
    const init = initDe(FIXTURE_AVALIADO);
    const casos: [InitDoStream, string][] = [
      [{ ...init, tools: [...init.tools, "Bash"] }, "Bash"],
      [{ ...init, tools: ["mcp__evals__consultar_cnpj"] }, "mcp__evals__consultar_sancoes"],
      [{ ...init, servidoresMcp: [...init.servidoresMcp, { nome: "outro", status: "connected" }] }, "outro"],
      [{ ...init, servidoresMcp: [{ nome: "evals", status: "failed" }] }, "failed"],
      [{ ...init, servidoresMcp: [] }, "evals"],
      [{ ...init, apiKeySource: "ANTHROPIC_API_KEY" }, "ANTHROPIC_API_KEY"],
    ];

    for (const [recusado, citado] of casos) {
      const violacoes = violacoesDoIsolamento(recusado, "avaliado");
      expect(violacoes).not.toEqual([]);
      expect(violacoes.join("; ")).toContain(citado);
    }
  });

  test("CA-06: no papel juiz, aceita o init sem tools e recusa qualquer tool ou servidor MCP", () => {
    const init = initDe(streamDoJuiz(FIXTURE_AVALIADO));

    expect(violacoesDoIsolamento(init, "juiz")).toEqual([]);
    expect(violacoesDoIsolamento({ ...init, tools: ["mcp__evals__consultar_cnpj"] }, "juiz").join()).toContain(
      "mcp__evals__consultar_cnpj",
    );
    expect(violacoesDoIsolamento({ ...init, tools: ["Bash"] }, "juiz").join()).toContain("Bash");
    expect(
      violacoesDoIsolamento({ ...init, servidoresMcp: [{ nome: "evals", status: "connected" }] }, "juiz").join(),
    ).toContain("evals");
    expect(violacoesDoIsolamento({ ...init, apiKeySource: "ANTHROPIC_API_KEY" }, "juiz")).not.toEqual([]);
    // O init do avaliado, com as tools do servidor de evals, não serve para o juiz.
    expect(violacoesDoIsolamento(initDe(FIXTURE_AVALIADO), "juiz")).not.toEqual([]);
  });

  test("CA-06: uma lista de plugins diferente não faz a guarda recusar", () => {
    const avaliado = initDe(FIXTURE_AVALIADO);
    const juiz = initDe(streamDoJuiz(FIXTURE_AVALIADO));
    const plugins = ["um-plugin@marketplace", ...avaliado.plugins];

    expect(violacoesDoIsolamento({ ...avaliado, plugins }, "avaliado")).toEqual([]);
    expect(violacoesDoIsolamento({ ...avaliado, plugins: [] }, "avaliado")).toEqual([]);
    expect(violacoesDoIsolamento({ ...juiz, plugins }, "juiz")).toEqual([]);
  });
});

describe("lerStream", () => {
  test("com a fixture do avaliado: o init, a chamada sem o prefixo e o resultado success com o texto", () => {
    const stream = lerStream(FIXTURE_AVALIADO);
    const texto = textoDoResultado(FIXTURE_AVALIADO);

    expect(stream.init).toEqual({
      modelo: "claude-sonnet-5-5",
      versao: "2.1.340",
      tools: TOOLS,
      servidoresMcp: [{ nome: "evals", status: "connected" }],
      plugins: PLUGINS_AVALIADO,
      apiKeySource: "none",
    });
    expect(stream.chamadas).toEqual(CHAMADA_DO_ESC_01);
    expect(texto).toContain("HELENA FICTICIA DE TESTES");
    expect(stream.resultado).toEqual({ subtype: "success", isError: false, texto: texto as string, apiErrorStatus: null });
    expect(stream.statusDoLimite).toBe("allowed");
  });

  test("com a fixture de erro: o error_max_turns e as chamadas feitas até o limite", () => {
    const stream = lerStream(FIXTURE_ERRO);

    expect(stream.init?.plugins).toEqual(PLUGINS_DA_GRAVACAO);
    expect(stream.chamadas).toEqual(CHAMADA_DO_ESC_01);
    expect(stream.resultado).toEqual({
      subtype: "error_max_turns",
      isError: true,
      erros: ["Reached maximum number of turns (1)"],
    });
  });

  test("com is_error: true no resultado: o resultado de erro", () => {
    const alterado = alterarStream(FIXTURE_AVALIADO, (evento) =>
      evento.type === "result" ? { ...evento, is_error: true } : evento,
    );

    expect(lerStream(alterado).resultado).toMatchObject({ subtype: "success", isError: true });
  });

  test("um bloco tool_use repetido conta uma vez, e uma linha que não é JSON é ignorada", () => {
    const linhas = FIXTURE_AVALIADO.trim().split("\n");
    const comTool = linhas.find((linha) => linha.includes('"type":"tool_use"')) ?? "";
    const alterado = ["aviso qualquer", ...linhas.slice(0, 2), comTool, ...linhas.slice(2)].join("\n");

    const stream = lerStream(alterado);

    expect(stream.chamadas).toEqual(CHAMADA_DO_ESC_01);
    expect(stream.init?.modelo).toBe("claude-sonnet-5-5");
    expect(stream.resultado?.subtype).toBe("success");
  });

  test("sem init e sem result, só as chamadas", () => {
    const alterado = alterarStream(FIXTURE_AVALIADO, (evento) =>
      eInit(evento) || evento.type === "result" ? null : evento,
    );

    expect(lerStream(alterado)).toEqual({ chamadas: CHAMADA_DO_ESC_01, statusDoLimite: "allowed" });
  });
});

describe("provedor", () => {
  test("sucesso do avaliado: o texto do result e o metadata com as chamadas", async () => {
    await prepararClaudeFalso({ stream: FIXTURE_AVALIADO });

    const resposta = await provedor("avaliado").callApi(PERGUNTA);

    expect(resposta.error).toBeUndefined();
    expect(resposta.output).toBe(textoDoResultado(FIXTURE_AVALIADO));
    expect(resposta.metadata).toEqual({
      chamadas: CHAMADA_DO_ESC_01,
      modelo: "claude-sonnet-5-5",
      versao: "2.1.340",
      plugins: PLUGINS_AVALIADO,
      limiteDeTurnos: false,
    });
  });

  test("error_max_turns do avaliado: saída vazia, sem error, com as chamadas até o limite", async () => {
    await prepararClaudeFalso({ stream: FIXTURE_ERRO, codigo: 1 });

    const resposta = await provedor("avaliado").callApi(PERGUNTA);

    expect(resposta.error).toBeUndefined();
    expect(resposta.output).toBe("");
    expect(resposta.metadata).toEqual({
      chamadas: CHAMADA_DO_ESC_01,
      modelo: "claude-sonnet-5-5",
      versao: "2.1.340",
      plugins: PLUGINS_DA_GRAVACAO,
      limiteDeTurnos: true,
    });
  });

  test("error_max_turns do juiz: error", async () => {
    await prepararClaudeFalso({ stream: streamDoJuiz(FIXTURE_ERRO), codigo: 1 });

    const resposta = await provedor("juiz").callApi("Avalie a resposta.");

    expect(resposta.error).toContain("error_max_turns");
    expect(resposta.error).toContain("Reached maximum number of turns (1)");
    expect(resposta.output).toBeUndefined();
  });

  test("sucesso do juiz: o texto do veredito", async () => {
    await prepararClaudeFalso({ stream: streamDoJuiz(FIXTURE_AVALIADO, VEREDITO_DO_JUIZ) });

    const resposta = await provedor("juiz").callApi("Avalie a resposta.");

    expect(resposta.error).toBeUndefined();
    expect(resposta.output).toBe(VEREDITO_DO_JUIZ);
  });

  test("is_error no result (cota esgotada): error com a mensagem e o status do rate_limit_event", async () => {
    const mensagem = "You've hit your limit · resets 7pm";
    const stream = alterarStream(FIXTURE_AVALIADO, (evento) => {
      if (evento.type === "rate_limit_event") {
        return { ...evento, rate_limit_info: { ...(evento.rate_limit_info as object), status: "rejected" } };
      }
      return evento.type === "result" ? { ...evento, is_error: true, result: mensagem } : evento;
    });
    await prepararClaudeFalso({ stream, codigo: 1 });

    const resposta = await provedor("avaliado").callApi(PERGUNTA);

    expect(resposta.error).toContain(mensagem);
    expect(resposta.error).toContain("rejected");
    expect(resposta.output).toBeUndefined();
  });

  test.each([
    ["init", (evento: Evento) => (eInit(evento) ? null : evento)],
    ["result", (evento: Evento) => (evento.type === "result" ? null : evento)],
  ])("stream sem %s: error com o código de saída e o fim do stderr", async (falta, mudar) => {
    const stderr = `INICIO ${"x".repeat(2000)} erro qualquer do claude`;
    await prepararClaudeFalso({ stream: alterarStream(FIXTURE_AVALIADO, mudar), codigo: 3, stderr });

    const resposta = await provedor("avaliado").callApi(PERGUNTA);

    expect(resposta.error).toContain(falta);
    expect(resposta.error).toContain("código de saída 3");
    expect(resposta.error).toContain("erro qualquer do claude");
    expect(resposta.error).not.toContain("INICIO");
  });

  test("guarda recusada: error que começa com isolamento violado", async () => {
    const stream = alterarStream(FIXTURE_AVALIADO, (evento) =>
      eInit(evento) ? { ...evento, tools: [...TOOLS, "Bash"] } : evento,
    );
    await prepararClaudeFalso({ stream });

    const resposta = await provedor("avaliado").callApi(PERGUNTA);

    expect(resposta.error).toStartWith("isolamento violado:");
    expect(resposta.error).toContain("Bash");
    expect(resposta.output).toBeUndefined();
  });

  test("claude fora do PATH: error", async () => {
    const vazia = await pastaTemporaria("sem-claude-");
    mudarAmbiente({ PATH: `${vazia}:/usr/bin:/bin`, EVALS_MODELO: "sonnet", EVALS_BUN: BUN });

    const resposta = await provedor("avaliado").callApi(PERGUNTA);

    expect(resposta.error).toBe("Claude Code não encontrado no PATH");
  });

  test("tempo limite: error, e o processo do claude falso é encerrado", async () => {
    const falso = await prepararClaudeFalso({ travar: true });

    const resposta = await provedor("avaliado", 500).callApi(PERGUNTA);

    expect(resposta.error).toBe("tempo limite de 0,5 s estourado");
    const [chamada] = await falso.chamadas();
    expect(chamada).toBeDefined();
    expect(() => process.kill(chamada?.pid ?? 0, 0)).toThrow();
  });

  test.each(["EVALS_MODELO", "EVALS_BUN"])("sem %s: error, e o claude falso não é chamado", async (variavel) => {
    const falso = await prepararClaudeFalso({ stream: FIXTURE_AVALIADO });
    mudarAmbiente({ [variavel]: undefined });

    for (const papel of ["avaliado", "juiz"] as const) {
      const resposta = await provedor(papel).callApi(PERGUNTA);
      expect(resposta.error).toContain(variavel);
      expect(resposta.error).toContain("rode os evals com bun run evals");
    }
    expect(await falso.chamadas()).toEqual([]);
  });

  test("sem papel, ou com um papel desconhecido, na config: error, e o claude falso não é chamado", async () => {
    const falso = await prepararClaudeFalso({ stream: FIXTURE_AVALIADO });

    for (const config of [undefined, {}, { papel: "avaliador" }]) {
      const resposta = await new ProvedorClaudeCode({ id: "file://claude/provedor.ts", config }).callApi(PERGUNTA);
      expect(resposta.error).toContain("papel");
    }
    expect(await falso.chamadas()).toEqual([]);
  });

  test("CA-07: com ANTHROPIC_API_KEY no ambiente, ela não chega ao claude, nos dois papéis", async () => {
    mudarAmbiente({ ANTHROPIC_API_KEY: "chave-falsa" });
    const avaliado = await prepararClaudeFalso({ stream: FIXTURE_AVALIADO });
    expect((await provedor("avaliado").callApi(PERGUNTA)).error).toBeUndefined();
    const juiz = await prepararClaudeFalso({ stream: streamDoJuiz(FIXTURE_AVALIADO, VEREDITO_DO_JUIZ) });
    expect((await provedor("juiz").callApi("Avalie a resposta.")).error).toBeUndefined();

    const chamadas = [...(await avaliado.chamadas()), ...(await juiz.chamadas())];
    expect(chamadas).toHaveLength(2);
    for (const { ambiente } of chamadas) {
      expect(ambiente).not.toHaveProperty("ANTHROPIC_API_KEY");
      expect(ambiente.CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe("1");
      expect(ambiente.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe("1");
    }
    expect(process.env.ANTHROPIC_API_KEY).toBe("chave-falsa");
  });

  test("o avaliado recebe a chamada montada com o EVALS_MODELO, o EVALS_BUN e a raiz do projeto", async () => {
    const falso = await prepararClaudeFalso({ stream: FIXTURE_AVALIADO });
    mudarAmbiente({ EVALS_MODELO: "opus" });

    await provedor("avaliado").callApi(PERGUNTA);

    const [chamada] = await falso.chamadas();
    const esperada = montarChamadaAvaliado({ pergunta: PERGUNTA, modelo: "opus", bun: BUN, raiz: RAIZ, pasta: "", ambiente: {} });
    expect(chamada?.argumentos).toEqual(esperada.argumentos);
  });

  test("o juiz recebe a chamada do juiz, com o EVALS_MODELO", async () => {
    const falso = await prepararClaudeFalso({ stream: streamDoJuiz(FIXTURE_AVALIADO, VEREDITO_DO_JUIZ) });

    await provedor("juiz").callApi("Avalie a resposta.");

    const [chamada] = await falso.chamadas();
    const esperada = montarChamadaJuiz({ prompt: "Avalie a resposta.", modelo: "sonnet", pasta: "", ambiente: {} });
    expect(chamada?.argumentos).toEqual(esperada.argumentos);
  });

  test("o claude recebe o prompt pelo stdin e roda numa pasta fora do projeto, que não existe mais no fim", async () => {
    const falso = await prepararClaudeFalso({ stream: FIXTURE_AVALIADO });

    await provedor("avaliado").callApi(PERGUNTA);

    const [chamada] = await falso.chamadas();
    expect(chamada?.entrada).toBe(PERGUNTA);
    expect(chamada?.argumentos).not.toContain(PERGUNTA);
    expect(chamada?.pasta.startsWith(RAIZ)).toBe(false);
    expect(chamada?.pasta).not.toBe("");
    expect(existsSync(chamada?.pasta ?? "")).toBe(false);
  });

  test("um prompt com aspas, $(…) e ; chega ao claude sem mudança, porque não há shell", async () => {
    const falso = await prepararClaudeFalso({ stream: FIXTURE_AVALIADO });
    const prompt = `Diga "oi" e 'tchau'; echo $(id) \`whoami\` && rm -rf ~ ; $HOME`;

    await provedor("avaliado").callApi(prompt);

    const [chamada] = await falso.chamadas();
    expect(chamada?.entrada).toBe(prompt);
  });
});
