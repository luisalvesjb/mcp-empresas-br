import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ambienteDoPromptfoo, semCredenciais, type Ambiente } from "../evals/ambiente.ts";
import { argumentosDoPromptfoo, lerOpcoes, USO } from "../evals/opcoes.ts";
import { verificarPreRequisitos, type Executor, type SaidaDoComando } from "../evals/pre-requisitos.ts";

const RAIZ = resolve(import.meta.dir, "..");

/** O e-mail da conta que o `claude auth status` falso devolve. Nunca pode aparecer numa mensagem. */
const EMAIL = "pessoa.ficticia@exemplo.invalid";

// As mensagens da tabela "Pré-requisitos" do design.
const NAO_ENCONTRADO =
  "O Claude Code não foi encontrado no PATH. Instale-o (https://code.claude.com/docs/en/setup), faça login com a " +
  "conta da sua assinatura e rode de novo.";
const NAO_LOGADO = "O Claude Code não está logado. Rode claude auth login com a conta da sua assinatura e rode de novo.";
const outroMetodo = (metodo: string) =>
  `O Claude Code está autenticado por ${metodo}. Os evals usam só o login da assinatura, para a rodada não ser ` +
  "cobrada na API: rode claude auth login.";
const nodeErrado = (encontrado: string) =>
  `O Promptfoo precisa do Node.js 24 LTS (24.15.0 ou mais novo). Encontrado: ${encontrado}.`;
const SEM_PROMPTFOO = "O Promptfoo não está instalado. Rode bun install.";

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
  await Promise.all(temporarias.splice(0).map((pasta) => rm(pasta, { recursive: true, force: true })));
});

async function pastaTemporaria(prefixo: string): Promise<string> {
  const pasta = await mkdtemp(join(tmpdir(), prefixo));
  temporarias.push(pasta);
  return pasta;
}

// Um executor falso: responde pelo comando e pelos argumentos, e anota cada chamada.

const executou = (stdout: string, codigo = 0): SaidaDoComando => ({ encontrado: true, codigo, stdout, stderr: "" });
const NAO_ACHOU: SaidaDoComando = { encontrado: false, codigo: null, stdout: "", stderr: "" };

function authStatus(campos: Record<string, unknown>, codigo = 0): SaidaDoComando {
  return executou(JSON.stringify({ apiProvider: "firstParty", email: EMAIL, ...campos }, null, 2), codigo);
}

/** Respostas pelo comando e os argumentos, separados por espaço. Um comando sem resposta não é encontrado. */
type Respostas = Record<string, SaidaDoComando>;

const APROVADOS: Respostas = {
  "claude --version": executou("2.1.340 (Claude Code)\n"),
  "claude auth status --json": authStatus({ loggedIn: true, authMethod: "claude.ai" }),
  "node --version": executou("v24.24.0\n"),
};

interface ComandoAnotado {
  comando: string;
  argumentos: string[];
  ambiente: Ambiente;
}

function executorFalso(respostas: Respostas): { executar: Executor; chamadas: ComandoAnotado[] } {
  const chamadas: ComandoAnotado[] = [];
  const executar: Executor = async (comando, argumentos, ambiente) => {
    chamadas.push({ comando, argumentos, ambiente });
    return respostas[[comando, ...argumentos].join(" ")] ?? NAO_ACHOU;
  };
  return { executar, chamadas };
}

async function verificar(respostas: Respostas, raiz = RAIZ) {
  const falso = executorFalso(respostas);
  return { resultado: await verificarPreRequisitos(falso.executar, raiz), chamadas: falso.chamadas };
}

/** O valor que vem logo depois de `opcao`, que aparece uma vez só. */
function valorDe(argumentos: string[], opcao: string): string | undefined {
  expect(argumentos.filter((argumento) => argumento === opcao)).toHaveLength(1);
  return argumentos[argumentos.indexOf(opcao) + 1];
}

describe("pré-requisitos (verificarPreRequisitos)", () => {
  test("todos aprovados: ok, com a versão do Claude Code, e os comandos na ordem do design", async () => {
    const { resultado, chamadas } = await verificar(APROVADOS);

    expect(resultado).toEqual({ ok: true, versaoClaude: "2.1.340" });
    expect(chamadas.map(({ comando, argumentos }) => [comando, ...argumentos].join(" "))).toEqual([
      "claude --version",
      "claude auth status --json",
      "node --version",
    ]);
  });

  test("CA-08: claude não encontrado: a mensagem do design, e nada mais é conferido", async () => {
    const { resultado, chamadas } = await verificar({ ...APROVADOS, "claude --version": NAO_ACHOU });

    expect(resultado).toEqual({ ok: false, mensagem: NAO_ENCONTRADO });
    expect(chamadas).toHaveLength(1);
  });

  test("claude --version que sai com erro: a mesma mensagem, porque o Claude Code não executa", async () => {
    const { resultado } = await verificar({ ...APROVADOS, "claude --version": executou("", 1) });

    expect(resultado).toEqual({ ok: false, mensagem: NAO_ENCONTRADO });
  });

  test("CA-08: claude auth status com código 1: não está logado", async () => {
    const { resultado, chamadas } = await verificar({
      ...APROVADOS,
      "claude auth status --json": authStatus({ loggedIn: false, authMethod: "none" }, 1),
    });

    expect(resultado).toEqual({ ok: false, mensagem: NAO_LOGADO });
    expect(chamadas).toHaveLength(2);
  });

  test("CA-08: claude auth status com código 0 e loggedIn false: não está logado", async () => {
    const { resultado } = await verificar({
      ...APROVADOS,
      "claude auth status --json": authStatus({ loggedIn: false, authMethod: "none" }),
    });

    expect(resultado).toEqual({ ok: false, mensagem: NAO_LOGADO });
  });

  test("CA-08: authMethod diferente de claude.ai: a mensagem diz o método, e não o e-mail", async () => {
    const { resultado } = await verificar({
      ...APROVADOS,
      "claude auth status --json": authStatus({ loggedIn: true, authMethod: "oauth_token" }),
    });

    expect(resultado).toEqual({ ok: false, mensagem: outroMetodo("oauth_token") });
  });

  test("claude auth status sem o JSON esperado: a mensagem diz que o login não pôde ser conferido", async () => {
    const { resultado } = await verificar({ ...APROVADOS, "claude auth status --json": executou("Logged in.\n") });

    expect(resultado).toEqual({
      ok: false,
      mensagem:
        "Não foi possível conferir o login do Claude Code: o claude auth status --json não respondeu o JSON esperado.",
    });
  });

  test.each(["v24.15.0", "v24.24.0", "v22.22.2", "v26.0.0"])("Node %s passa", async (versao) => {
    const { resultado } = await verificar({ ...APROVADOS, "node --version": executou(`${versao}\n`) });

    expect(resultado).toEqual({ ok: true, versaoClaude: "2.1.340" });
  });

  test.each(["v22.19.0", "v23.0.0", "v24.14.0"])("Node %s falha, com a versão encontrada", async (versao) => {
    const { resultado } = await verificar({ ...APROVADOS, "node --version": executou(`${versao}\n`) });

    expect(resultado).toEqual({ ok: false, mensagem: nodeErrado(versao) });
  });

  test("sem node: a mensagem diz nenhum", async () => {
    const { resultado } = await verificar({ ...APROVADOS, "node --version": NAO_ACHOU });

    expect(resultado).toEqual({ ok: false, mensagem: nodeErrado("nenhum") });
  });

  test("sem node_modules/.bin/promptfoo na raiz passada: a mensagem manda rodar bun install", async () => {
    const vazia = await pastaTemporaria("raiz-sem-promptfoo-");

    const { resultado } = await verificar(APROVADOS, vazia);

    expect(resultado).toEqual({ ok: false, mensagem: SEM_PROMPTFOO });
  });

  test("o executor recebe o ambiente sem ANTHROPIC_API_KEY nem as variáveis de sessão do Claude Code", async () => {
    mudarAmbiente({ ANTHROPIC_API_KEY: "chave-falsa", CLAUDE_CODE_SESSION_ID: "sessao-falsa" });

    const { chamadas } = await verificar(APROVADOS);

    expect(chamadas).toHaveLength(3);
    for (const { ambiente } of chamadas) {
      expect(ambiente).not.toHaveProperty("ANTHROPIC_API_KEY");
      expect(ambiente).not.toHaveProperty("CLAUDE_CODE_SESSION_ID");
      expect(ambiente).toEqual(semCredenciais(process.env));
    }
  });

  test("o e-mail que o claude auth status devolve não aparece em nenhuma mensagem nem no resultado", async () => {
    const cenarios: Respostas[] = [
      APROVADOS,
      { ...APROVADOS, "claude auth status --json": authStatus({ loggedIn: false, authMethod: "claude.ai" }) },
      { ...APROVADOS, "claude auth status --json": authStatus({ loggedIn: true, authMethod: "oauth_token" }, 1) },
      { ...APROVADOS, "claude auth status --json": authStatus({ loggedIn: true, authMethod: "console" }) },
      { ...APROVADOS, "node --version": executou("v22.19.0\n") },
    ];

    for (const respostas of cenarios) {
      const { resultado } = await verificar(respostas);
      expect(JSON.stringify(resultado)).not.toContain(EMAIL);
    }
  });
});

describe("opções (lerOpcoes e argumentosDoPromptfoo)", () => {
  test("CA-10: sem opções, 3 repetições e o modelo sonnet, e os argumentos do Promptfoo têm --repeat 3", () => {
    const opcoes = lerOpcoes([]);

    expect(opcoes).toEqual({ ok: true, repeticoes: 3, modelo: "sonnet" });
    const repeticoes = opcoes.ok ? opcoes.repeticoes : 0;
    const argumentos = argumentosDoPromptfoo({ config: "evals/promptfooconfig.yaml", repeticoes, arquivo: "x.json" });
    expect(valorDe(argumentos, "--repeat")).toBe("3");
  });

  test("CA-10: com --repeticoes 5 --modelo opus, os argumentos têm --repeat 5, e o ambiente do Promptfoo tem EVALS_MODELO=opus", () => {
    const opcoes = lerOpcoes(["--repeticoes", "5", "--modelo", "opus"]);

    expect(opcoes).toEqual({ ok: true, repeticoes: 5, modelo: "opus" });
    const { repeticoes, modelo } = opcoes.ok ? opcoes : { repeticoes: 0, modelo: "" };
    const argumentos = argumentosDoPromptfoo({ config: "evals/promptfooconfig.yaml", repeticoes, arquivo: "x.json" });
    expect(valorDe(argumentos, "--repeat")).toBe("5");
    expect(ambienteDoPromptfoo(process.env, { modelo, bun: process.execPath }).EVALS_MODELO).toBe("opus");
  });

  test("a ordem das opções não importa, e cada uma pode vir sozinha", () => {
    expect(lerOpcoes(["--modelo", "opus", "--repeticoes", "2"])).toEqual({ ok: true, repeticoes: 2, modelo: "opus" });
    expect(lerOpcoes(["--repeticoes", "1"])).toEqual({ ok: true, repeticoes: 1, modelo: "sonnet" });
    expect(lerOpcoes(["--modelo", "haiku"])).toEqual({ ok: true, repeticoes: 3, modelo: "haiku" });
  });

  test.each([
    [["--repeticoes", "0"]],
    [["--repeticoes", "abc"]],
    [["--verbose"]],
  ])("CA-10: %p dá a mensagem de uso", (argv) => {
    const opcoes = lerOpcoes(argv);

    expect(opcoes.ok).toBe(false);
    expect(opcoes.ok ? "" : opcoes.mensagem).toContain(USO);
  });

  test.each([
    [["--repeticoes"]],
    [["--repeticoes", "-1"]],
    [["--repeticoes", "2.5"]],
    [["--repeticoes", "03"]],
    [["--repeticoes", "1e3"]],
    [["--modelo"]],
    [["--modelo", ""]],
    [["--modelo", "--repeticoes", "2"]],
    [["--repeticoes", "2", "--repeticoes", "3"]],
    [["opus"]],
    [["--repeticoes=5"]],
  ])("%p também dá a mensagem de uso", (argv) => {
    const opcoes = lerOpcoes(argv);

    expect(opcoes.ok).toBe(false);
    expect(opcoes.ok ? "" : opcoes.mensagem).toContain(USO);
  });

  test("a mensagem de uso diz o problema antes do uso, e o uso cita as duas opções, os padrões e um exemplo", () => {
    const opcoes = lerOpcoes(["--repeticoes", "abc"]);
    const mensagem = opcoes.ok ? "" : opcoes.mensagem;

    expect(mensagem.startsWith(USO)).toBe(false);
    expect(mensagem.split("\n")[0]).toContain('"abc"');
    for (const trecho of ["bun run evals", "--repeticoes", "--modelo", "3", "sonnet"]) {
      expect(USO).toContain(trecho);
    }
  });

  test("argumentosDoPromptfoo dá exatamente a lista do design", () => {
    expect(
      argumentosDoPromptfoo({ config: "evals/calibracao.yaml", repeticoes: 1, arquivo: "evals/resultados/x.json" }),
    ).toEqual([
      "eval",
      "-c",
      "evals/calibracao.yaml",
      "--repeat",
      "1",
      "--no-cache",
      "--no-write",
      "--no-share",
      "--no-table",
      "-o",
      "evals/resultados/x.json",
    ]);
  });
});

describe("CA-08: bun evals/rodar.ts sem o Claude Code pronto", () => {
  /** Uma pasta só com um link para o `bun`: com `/usr/bin:/bin`, o `PATH` não tem o `claude`. */
  async function pathSemClaude(): Promise<string> {
    const pasta = await pastaTemporaria("so-bun-");
    await symlink(process.execPath, join(pasta, "bun"));
    const path = `${pasta}:/usr/bin:/bin`;
    expect(Bun.which("claude", { PATH: path })).toBeNull();
    return path;
  }

  /**
   * Um `claude` falso deslogado: anota os argumentos e o ambiente de cada chamada, responde a versão
   * e, no `auth status`, o JSON de quem não está logado, com o código 1.
   */
  async function claudeDeslogado(): Promise<{ pasta: string; chamadas(): Promise<ComandoAnotado[]> }> {
    const pasta = await pastaTemporaria("claude-deslogado-");
    const anotacoes = join(pasta, "anotacoes");
    await mkdir(anotacoes);
    const script = [
      "#!/bin/sh",
      `A='${anotacoes}'`,
      'D="$A/$(ls "$A" | wc -l | tr -d " ")"',
      'mkdir "$D"',
      `printf '%s\\0' "$@" > "$D/argumentos"`,
      'env > "$D/ambiente"',
      'case "$1" in',
      "  --version) echo '2.1.340 (Claude Code)' ;;",
      `  auth) echo '{"loggedIn": false, "authMethod": "none", "apiProvider": "firstParty"}'; exit 1 ;;`,
      "  *) echo 'chamada inesperada' >&2; exit 99 ;;",
      "esac",
    ];
    await writeFile(join(pasta, "claude"), script.join("\n") + "\n");
    await chmod(join(pasta, "claude"), 0o755);

    const chamadas = async () => {
      const nomes = (await readdir(anotacoes)).sort((a, b) => Number(a) - Number(b));
      return Promise.all(
        nomes.map(async (nome) => {
          const ler = (arquivo: string) => readFile(join(anotacoes, nome, arquivo), "utf8");
          const ambiente: Ambiente = {};
          for (const linha of (await ler("ambiente")).split("\n")) {
            const [, variavel, valor] = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(linha) ?? [];
            if (variavel !== undefined && valor !== undefined) {
              ambiente[variavel] = valor;
            }
          }
          return { comando: "claude", argumentos: (await ler("argumentos")).split("\0").slice(0, -1), ambiente };
        }),
      );
    };
    return { pasta, chamadas };
  }

  /** Roda o `bun evals/rodar.ts` de verdade, da raiz, com o `PATH` dado e uma chave da Anthropic no ambiente. */
  async function rodarComando(path: string): Promise<{ codigo: number; stdout: string; stderr: string }> {
    const processo = Bun.spawn([process.execPath, "evals/rodar.ts"], {
      cwd: RAIZ,
      env: { ...process.env, PATH: path, ANTHROPIC_API_KEY: "chave-falsa" },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, codigo] = await Promise.all([
      new Response(processo.stdout).text(),
      new Response(processo.stderr).text(),
      processo.exited,
    ]);
    return { codigo, stdout, stderr };
  }

  test("(a) PATH sem claude: sai com 3 e a mensagem de não encontrado no stderr", async () => {
    const { codigo, stdout, stderr } = await rodarComando(await pathSemClaude());

    expect(codigo).toBe(3);
    expect(stderr).toContain(NAO_ENCONTRADO);
    expect(stdout).toBe("");
  });

  test("(b) com o claude falso deslogado à frente do PATH: sai com 3, a mensagem de não logado no stderr e nenhuma chamada com -p", async () => {
    const falso = await claudeDeslogado();

    const { codigo, stdout, stderr } = await rodarComando(`${falso.pasta}:${await pathSemClaude()}`);

    expect(codigo).toBe(3);
    expect(stderr).toContain(NAO_LOGADO);
    expect(stdout).toBe("");
    const chamadas = await falso.chamadas();
    expect(chamadas.map((chamada) => chamada.argumentos)).toEqual([["--version"], ["auth", "status", "--json"]]);
    expect(chamadas.some((chamada) => chamada.argumentos.includes("-p"))).toBe(false);
    for (const { ambiente } of chamadas) {
      expect(ambiente).not.toHaveProperty("ANTHROPIC_API_KEY");
    }
  });
});
