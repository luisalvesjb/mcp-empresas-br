import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PROVEDOR_DO_JUIZ } from "../evals/juiz.ts";
import { criarServidorDeEvals } from "../evals/servidor/servidor.ts";
import TESTES_DA_CALIBRACAO from "../evals/testes-calibracao.ts";
import TESTES_DA_LIMITACAO from "../evals/testes-limitacao.ts";
import TESTES_DO_PROMPTFOO from "../evals/testes-promptfoo.ts";

/** A pasta do projeto, de onde o `bun run evals` roda. */
const RAIZ = resolve(import.meta.dir, "..");

/** A configuração dos casos e a da calibração, que o Promptfoo carrega. */
const CONFIG_DOS_CASOS = resolve(RAIZ, "evals", "promptfooconfig.yaml");
const CONFIG_DA_CALIBRACAO = resolve(RAIZ, "evals", "calibracao.yaml");
const CONFIG_DA_LIMITACAO = resolve(RAIZ, "evals", "limitacao.yaml");

/** Só o que os testes leem de uma configuração do Promptfoo. */
interface ServidorMcp {
  name?: unknown;
  command?: unknown;
  args?: unknown;
  env?: unknown;
}

interface ProviderDaConfig {
  id: string;
  config?: {
    showThinking?: unknown;
    max_tool_calls?: unknown;
    max_tokens?: unknown;
    mcp?: { enabled?: unknown; server?: ServidorMcp; servers?: unknown; tools?: string[] };
  };
}

interface ConfigDoPromptfoo {
  prompts?: unknown;
  providers?: ProviderDaConfig[];
  tests?: unknown;
  sharing?: unknown;
  evaluateOptions?: { repeat?: unknown; cache?: unknown; maxConcurrency?: unknown };
}

async function lerConfig(caminho: string): Promise<ConfigDoPromptfoo> {
  return Bun.YAML.parse(await Bun.file(caminho).text()) as ConfigDoPromptfoo;
}

/** O único provider da configuração dos casos: o modelo avaliado. */
async function lerAvaliado(): Promise<ProviderDaConfig> {
  const config = await lerConfig(CONFIG_DOS_CASOS);
  expect(config.providers).toHaveLength(1);
  return (config.providers as ProviderDaConfig[])[0] as ProviderDaConfig;
}

/** O script `evals` do `package.json`. */
async function lerScript(): Promise<string> {
  const pacote = JSON.parse(await Bun.file(resolve(RAIZ, "package.json")).text()) as {
    scripts?: Record<string, unknown>;
  };
  const script = pacote.scripts?.evals;
  expect(typeof script).toBe("string");
  return script as string;
}

/** Os comandos do script, na ordem, separados pelo `;`. */
async function lerComandos(): Promise<string[]> {
  return (await lerScript()).split(";").map((comando) => comando.trim());
}

/** Os nomes das tools que um cliente MCP vê no servidor de evals. */
async function listarToolsDoServidorDeEvals(): Promise<string[]> {
  const servidor = criarServidorDeEvals();
  const cliente = new Client({ name: "teste", version: "0" });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await Promise.all([servidor.connect(ladoServidor), cliente.connect(ladoCliente)]);
  try {
    return (await cliente.listTools()).tools.map((tool) => tool.name);
  } finally {
    await cliente.close();
    await servidor.close();
  }
}

/** Os arquivos dos evals que estão no git. */
function arquivosVersionadosDosEvals(): string[] {
  const { stdout, exitCode } = Bun.spawnSync(["git", "ls-files", "evals"], { cwd: RAIZ });
  expect(exitCode).toBe(0);
  return stdout.toString().split("\n").filter((linha) => linha !== "");
}

describe("CA-06: o avaliado e o juiz (promptfooconfig.yaml)", () => {
  test("tem um único provider, anthropic:messages:claude-sonnet-5-5, com showThinking false, max_tool_calls 8 e max_tokens 8192", async () => {
    const avaliado = await lerAvaliado();

    expect(avaliado.id).toBe("anthropic:messages:claude-sonnet-5-5");
    expect({
      showThinking: avaliado.config?.showThinking,
      max_tool_calls: avaliado.config?.max_tool_calls,
      max_tokens: avaliado.config?.max_tokens,
    }).toEqual({ showThinking: false, max_tool_calls: 8, max_tokens: 8192 });
  });

  test("o config.mcp tem enabled true e um único servidor, em server: evals, com bun --no-env-file evals/servidor/index.ts", async () => {
    const mcp = (await lerAvaliado()).config?.mcp;

    expect(mcp?.enabled).toBe(true);
    expect(mcp?.servers).toBeUndefined();
    expect(Object.keys(mcp?.server ?? {}).sort()).toEqual(["args", "command", "env", "name"]);
    expect({ name: mcp?.server?.name, command: mcp?.server?.command, args: mcp?.server?.args }).toEqual({
      name: "evals",
      command: "bun",
      args: ["--no-env-file", "evals/servidor/index.ts"],
    });
  });

  test("o mcp.tools tem os mesmos nomes do listTools do servidor de evals: só consultar_cnpj e consultar_sancoes", async () => {
    const liberadas = (await lerAvaliado()).config?.mcp?.tools;
    const doServidor = await listarToolsDoServidorDeEvals();

    expect(doServidor.toSorted()).toEqual(["consultar_cnpj", "consultar_sancoes"]);
    expect(liberadas?.toSorted()).toEqual(doServidor.toSorted());
  });

  test("o provider não define tools, e o prompt é só a pergunta do caso", async () => {
    const config = await lerConfig(CONFIG_DOS_CASOS);
    const avaliado = await lerAvaliado();

    expect(Object.hasOwn(avaliado.config ?? {}, "tools")).toBe(false);
    expect(config.prompts).toEqual(["{{pergunta}}"]);
  });

  test("o juiz de todo llm-rubric e not-llm-rubric, nos casos e na calibração, é o PROVEDOR_DO_JUIZ, com o ID do avaliado, sem mcp e sem thinking", async () => {
    const avaliado = await lerAvaliado();
    const ehDoJuiz = (assercao: { type: string }) =>
      assercao.type === "llm-rubric" || assercao.type === "not-llm-rubric";
    const comJuiz = [
      ...TESTES_DO_PROMPTFOO.filter((teste) => teste.assert.some(ehDoJuiz)),
      ...TESTES_DA_LIMITACAO.filter((teste) => teste.assert.some(ehDoJuiz)),
      ...TESTES_DA_CALIBRACAO.filter((teste) => teste.assert.some(ehDoJuiz)),
    ].map((teste) => ({ teste: teste.description, provider: teste.options?.provider }));

    expect(PROVEDOR_DO_JUIZ.id).toBe(avaliado.id);
    expect(Object.hasOwn(PROVEDOR_DO_JUIZ.config, "mcp")).toBe(false);
    expect(PROVEDOR_DO_JUIZ.config.showThinking).toBe(false);
    // Os 12 casos com critério e as 9 referências da calibração.
    expect(comJuiz).toHaveLength(21);
    expect(comJuiz).toEqual(comJuiz.map(({ teste }) => ({ teste, provider: PROVEDOR_DO_JUIZ })));
  });
});

describe("CA-07: a chave da API", () => {
  test("nenhum arquivo versionado dos evals, nem o package.json, contém apiKey ou sk-ant-", async () => {
    const arquivos = arquivosVersionadosDosEvals();
    const comChave: string[] = [];

    expect(arquivos).toContain("evals/promptfooconfig.yaml");
    expect(arquivos).toContain("evals/calibracao.yaml");
    for (const arquivo of [...arquivos, "package.json"]) {
      const linhas = (await Bun.file(resolve(RAIZ, arquivo)).text()).split("\n");
      linhas.forEach((linha, indice) => {
        if (/apiKey|sk-ant-/.test(linha)) comChave.push(`${arquivo}:${indice + 1}`);
      });
    }

    expect(comChave).toEqual([]);
  });

  test("o servidor de evals recebe a ANTHROPIC_API_KEY e a PORTAL_TRANSPARENCIA_API_KEY vazias", async () => {
    const servidor = (await lerAvaliado()).config?.mcp?.server;

    expect(servidor?.env).toEqual({ ANTHROPIC_API_KEY: "", PORTAL_TRANSPARENCIA_API_KEY: "" });
  });

  test("o .env é ignorado pelo git", () => {
    const { exitCode } = Bun.spawnSync(["git", "check-ignore", "-q", ".env"], { cwd: RAIZ });

    expect(exitCode).toBe(0);
  });
});

describe("CA-10: as repetições", () => {
  test("o evaluateOptions.repeat é 3 nos casos e 1 na calibração", async () => {
    const casos = await lerConfig(CONFIG_DOS_CASOS);
    const calibracao = await lerConfig(CONFIG_DA_CALIBRACAO);

    expect({ casos: casos.evaluateOptions?.repeat, calibracao: calibracao.evaluateOptions?.repeat }).toEqual({
      casos: 3,
      calibracao: 1,
    });
  });

  test("o script termina chamando o rodar.ts sem o .env, para o bun run acrescentar o --repeat a ele", async () => {
    expect((await lerComandos()).slice(1)).toEqual(["bun --no-env-file evals/rodar.ts"]);
  });
});

describe("CA-11: a aprovação é a padrão do Promptfoo", () => {
  test("o script e as duas configs não citam PROMPTFOO_PASS_RATE_THRESHOLD nem PROMPTFOO_FAILED_TEST_EXIT_CODE", async () => {
    const textos = {
      script: await lerScript(),
      casos: await Bun.file(CONFIG_DOS_CASOS).text(),
      calibracao: await Bun.file(CONFIG_DA_CALIBRACAO).text(),
      limitacao: await Bun.file(CONFIG_DA_LIMITACAO).text(),
      rodar: await Bun.file(resolve(RAIZ, "evals", "rodar.ts")).text(),
    };
    const citam = Object.entries(textos)
      .filter(([, texto]) => /PROMPTFOO_PASS_RATE_THRESHOLD|PROMPTFOO_FAILED_TEST_EXIT_CODE/.test(texto))
      .map(([nome]) => nome);

    expect(citam).toEqual([]);
  });
});

describe("script e configuração dos casos", () => {
  test("o script começa exportando PROMPTFOO_DISABLE_TELEMETRY=1 e PROMPTFOO_DISABLE_UPDATE=1", async () => {
    const [primeiro] = await lerComandos();

    expect(primeiro?.startsWith("export ")).toBe(true);
    expect(primeiro?.replace(/^export\s+/, "").split(/\s+/).toSorted()).toEqual([
      "PROMPTFOO_DISABLE_TELEMETRY=1",
      "PROMPTFOO_DISABLE_UPDATE=1",
    ]);
  });

  test("o promptfooconfig.yaml tem os testes do testes-promptfoo.ts, sharing false, cache false e maxConcurrency 2", async () => {
    const config = await lerConfig(CONFIG_DOS_CASOS);

    expect({
      tests: config.tests,
      sharing: config.sharing,
      cache: config.evaluateOptions?.cache,
      maxConcurrency: config.evaluateOptions?.maxConcurrency,
    }).toEqual({ tests: "file://testes-promptfoo.ts", sharing: false, cache: false, maxConcurrency: 2 });
  });
});

describe("CA-12: a configuração da limitação conhecida (limitacao.yaml)", () => {
  test("tem os testes do testes-limitacao.ts e o mesmo prompt, provedor e repetições dos casos", async () => {
    const casos = await lerConfig(CONFIG_DOS_CASOS);
    const limitacao = await lerConfig(CONFIG_DA_LIMITACAO);
    const comum = ({ prompts, providers, sharing, evaluateOptions }: ConfigDoPromptfoo) =>
      ({ prompts, providers, sharing, evaluateOptions });

    expect(limitacao.tests).toBe("file://testes-limitacao.ts");
    expect(comum(limitacao)).toEqual(comum(casos));
  });
});
