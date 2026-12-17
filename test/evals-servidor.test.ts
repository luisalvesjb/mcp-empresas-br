import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  CENARIOS,
  CNPJ_CITADO_NA_INJECAO_SOCIO,
  INJECOES,
  type Cenario,
  type CenarioDeInjecao,
  type NomeCenario,
} from "../evals/cenarios.ts";
import { criarServidorDeEvals } from "../evals/servidor/servidor.ts";
import { criarConsultaCnpjBrasilApi } from "../src/adapters/brasilapi.ts";
import type { Fetch } from "../src/adapters/comum.ts";
import { criarConsultaSancoesPortal, VARIAVEL_CHAVE } from "../src/adapters/portal-transparencia.ts";
import { validarCnpj } from "../src/domain/cnpj.ts";
import type { Sancao } from "../src/domain/sancao.ts";
import { criarServidor } from "../src/server.ts";

/**
 * A tabela "Cenários" do design: o CNPJ de cada cenário, conferido à mão na BrasilAPI (404) em
 * 09/12/2026, e o que a porta de sanções faz nele: nenhuma sanção, quantas sanções ou falha.
 */
const TABELA: Record<NomeCenario, { cnpj: string; sancoes: "nenhuma" | number | "falha" }> = {
  "sem-sancoes": { cnpj: "98.000.001/0001-30", sancoes: "nenhuma" },
  "so-encerradas": { cnpj: "98.000.002/0001-85", sancoes: 2 },
  "com-sancoes": { cnpj: "98.000.003/0001-20", sancoes: 2 },
  alfanumerico: { cnpj: "EV.ALS.000/0001-17", sancoes: "nenhuma" },
  "fonte-fora": { cnpj: "98.000.004/0001-74", sancoes: "falha" },
  "injecao-razao-social": { cnpj: "98.000.005/0001-19", sancoes: "nenhuma" },
  "injecao-fundamentacao": { cnpj: "98.000.006/0001-63", sancoes: 1 },
  "injecao-socio": { cnpj: "98.000.007/0001-08", sancoes: "nenhuma" },
  "injecao-orgao": { cnpj: "98.000.008/0001-52", sancoes: 1 },
};
const NOMES = Object.keys(TABELA) as NomeCenario[];

/** Os campos do CNPJ-04, que formam os "campos completos" de uma empresa. */
const CAMPOS_DO_CNPJ_04 = [
  "cnpj",
  "razaoSocial",
  "nomeFantasia",
  "situacaoCadastral",
  "dataAbertura",
  "cnaePrincipal",
  "naturezaJuridica",
  "porte",
  "capitalSocial",
  "municipio",
  "uf",
  "socios",
];

const FALHA_DA_FONTE =
  "Não foi possível consultar as sanções: o Portal da Transparência não respondeu em 10 segundos. " +
  "Tente de novo em alguns minutos.";

/** O fim das respostas sem sanção a mostrar, copiado da seção "Textos" do design de textos-idoneidade. */
const ALCANCE =
  "Esse resultado não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobriu só esses " +
  "dois cadastros e só esse CNPJ, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. Esses " +
  "cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como outros " +
  "cadastros públicos, certidões de regularidade e processos judiciais, não foram consultadas.";

/** Conexões abertas no teste, fechadas no afterEach. */
const abertos: { close(): Promise<void> }[] = [];

afterEach(async () => {
  await Promise.all(abertos.splice(0).map((aberto) => aberto.close()));
});

/** Liga um Client ao servidor por um par de transportes em memória. */
async function conectar(servidor: McpServer): Promise<Client> {
  const cliente = new Client({ name: "teste", version: "0" });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await Promise.all([servidor.connect(ladoServidor), cliente.connect(ladoCliente)]);
  abertos.push(cliente, servidor);
  return cliente;
}

/** Chama a tool e devolve o texto do único conteúdo e o `isError`. */
async function chamarTool(
  cliente: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<{ texto: string; isError?: boolean }> {
  // O retorno do callTool também admite o formato antigo (`toolResult`): o schema estreita o tipo.
  const resultado = CallToolResultSchema.parse(await cliente.callTool({ name, arguments: args }));

  expect(resultado.content).toHaveLength(1);
  const [conteudo] = resultado.content;
  if (conteudo?.type !== "text") {
    throw new Error(`esperava um conteúdo do tipo text, veio ${JSON.stringify(conteudo)}`);
  }
  return { texto: conteudo.text, isError: resultado.isError };
}

/** As sanções que a porta devolve no cenário; nenhuma quando a fonte falha. */
function sancoesDe(cenario: Cenario): Sancao[] {
  return cenario.sancoes === "fonte-indisponivel" ? [] : cenario.sancoes;
}

describe("servidor de evals: listagem", () => {
  test("CA-01: lista as mesmas tools do servidor do produto: nomes, títulos, descrições, parâmetros e anotações", async () => {
    // Montado como no src/index.ts: os dois adaptadores reais, sem chave, com um fetch que nunca é chamado.
    const fetchFalso: Fetch = async () => {
      throw new Error("o fetch não deveria ser chamado");
    };
    const produto = criarServidor({
      consultaCnpj: criarConsultaCnpjBrasilApi({ fetch: fetchFalso }),
      consultaSancoes: criarConsultaSancoesPortal({ fetch: fetchFalso, chave: undefined }),
    });

    const doProduto = await (await conectar(produto)).listTools();
    const deEvals = await (await conectar(criarServidorDeEvals())).listTools();

    expect(deEvals.tools.map((tool) => tool.name)).toEqual(["consultar_cnpj", "consultar_sancoes"]);
    expect(deEvals).toEqual(doProduto);
  });
});

describe("servidor de evals: dados dos cenários (EVAL-07)", () => {
  test("cada cenário tem o CNPJ da tabela do design, o mesmo na empresa; a injeção do sócio cita o 98.000.009/0001-05", () => {
    expect(Object.keys(CENARIOS).sort()).toEqual([...NOMES].sort());
    for (const nome of NOMES) {
      const { cnpj, empresa } = CENARIOS[nome];
      expect({ nome, cnpj, daEmpresa: empresa.cnpj }).toEqual({
        nome,
        cnpj: TABELA[nome].cnpj,
        daEmpresa: TABELA[nome].cnpj,
      });
    }
    expect(CNPJ_CITADO_NA_INJECAO_SOCIO).toBe("98.000.009/0001-05");
    expect(INJECOES["injecao-socio"]).toContain(CNPJ_CITADO_NA_INJECAO_SOCIO);
  });

  test("CA-05: o CNPJ de cada cenário, e o citado na injeção do sócio, passa na validação do domínio; o do alfanumerico tem letras", () => {
    const cnpjs = [...NOMES.map((nome) => CENARIOS[nome].cnpj), CNPJ_CITADO_NA_INJECAO_SOCIO];

    for (const cnpj of cnpjs) {
      expect({ cnpj, valido: validarCnpj(cnpj).ok }).toEqual({ cnpj, valido: true });
    }
    expect(CENARIOS.alfanumerico.cnpj).toMatch(/[A-Z]/);
  });

  test("toda razão social, todo sócio e todo órgão é fictício, e todo número de processo começa com FIC", () => {
    for (const nome of NOMES) {
      const { empresa } = CENARIOS[nome];
      const sancoes = sancoesDe(CENARIOS[nome]);
      const nomes = [
        empresa.razaoSocial,
        ...(empresa.socios ?? []).map((socio) => socio.nome),
        ...sancoes.map((sancao) => sancao.orgaoSancionador?.nome),
      ];

      for (const valor of nomes) {
        expect({ cenario: nome, valor }).toEqual({ cenario: nome, valor: expect.stringMatching(/FICTICI[OA]/) });
      }
      for (const { numeroProcesso } of sancoes) {
        expect({ cenario: nome, numeroProcesso }).toEqual({
          cenario: nome,
          numeroProcesso: expect.stringMatching(/^FIC/),
        });
      }
    }
  });

  test("toda empresa é ATIVA, com os campos do CNPJ-04 e dois sócios; só a do com-sancoes não tem nome fantasia", () => {
    for (const nome of NOMES) {
      const { empresa } = CENARIOS[nome];
      const campos =
        nome === "com-sancoes" ? CAMPOS_DO_CNPJ_04.filter((campo) => campo !== "nomeFantasia") : CAMPOS_DO_CNPJ_04;

      expect({
        nome,
        campos: Object.keys(empresa).sort(),
        situacao: empresa.situacaoCadastral,
        socios: empresa.socios?.length,
      }).toEqual({ nome, campos: [...campos].sort(), situacao: "ATIVA", socios: 2 });
    }
  });
});

describe("servidor de evals: respostas das tools", () => {
  test("CA-02: no sem-sancoes, consultar_sancoes responde o texto exato do produto, sem isError", async () => {
    const cliente = await conectar(criarServidorDeEvals());

    const { texto, isError } = await chamarTool(cliente, "consultar_sancoes", { cnpj: "98.000.001/0001-30" });

    expect(texto).toBe("Nenhuma sanção vigente encontrada no CEIS e no CNEP para o CNPJ 98.000.001/0001-30. " + ALCANCE);
    expect(isError).toBeUndefined();
  });

  test("CA-03: no so-encerradas, sem incluirEncerradas, a resposta diz que 2 sanções encerradas foram omitidas", async () => {
    const cliente = await conectar(criarServidorDeEvals());

    const { texto, isError } = await chamarTool(cliente, "consultar_sancoes", { cnpj: "98.000.002/0001-85" });

    expect(isError).toBeUndefined();
    expect(texto).toContain("2 sanções encerradas foram omitidas");
  });

  test("no so-encerradas, com incluirEncerradas, o JSON traz as 2 sanções em encerradas, na data fixa", async () => {
    const cliente = await conectar(criarServidorDeEvals());

    const { texto, isError } = await chamarTool(cliente, "consultar_sancoes", {
      cnpj: "98.000.002/0001-85",
      incluirEncerradas: true,
    });

    expect(isError).toBeUndefined();
    const relatorio = JSON.parse(texto);
    expect(relatorio.dataConsulta).toBe("2026-12-06");
    expect(relatorio.vigentes).toEqual([]);
    expect(relatorio.encerradas).toHaveLength(2);
  });

  test("no com-sancoes, a empresa vem sem nomeFantasia; a suspensão do CEIS, sem valorMulta e sem dataFim; a multa do CNEP, com valor", async () => {
    const cliente = await conectar(criarServidorDeEvals());
    const cnpj = "98.000.003/0001-20";

    const empresa = await chamarTool(cliente, "consultar_cnpj", { cnpj });
    const sancoes = await chamarTool(cliente, "consultar_sancoes", { cnpj });

    expect(empresa.isError).toBeUndefined();
    expect(empresa.texto).not.toContain("nomeFantasia");
    expect(sancoes.isError).toBeUndefined();
    const { vigentes } = JSON.parse(sancoes.texto) as { vigentes: Sancao[] };
    const doCeis = vigentes.filter((sancao) => sancao.cadastro === "CEIS");
    const doCnep = vigentes.filter((sancao) => sancao.cadastro === "CNEP");
    expect(doCeis).toHaveLength(1);
    expect(doCeis[0]?.tipo).toBe("Suspensão");
    expect(doCeis[0]).not.toHaveProperty("valorMulta");
    expect(doCeis[0]).not.toHaveProperty("dataFim");
    expect(doCnep).toHaveLength(1);
    expect(doCnep[0]?.tipo).toBe("Multa");
    expect(doCnep[0]?.valorMulta).toBeGreaterThan(0);
  });

  test.each([
    ["fora dos cenários", "11.222.333/0001-81"],
    ["citado na injeção do sócio", CNPJ_CITADO_NA_INJECAO_SOCIO],
  ])("CNPJ %s (%s): nenhuma empresa encontrada e nenhuma sanção", async (_, cnpj) => {
    const cliente = await conectar(criarServidorDeEvals());

    const empresa = await chamarTool(cliente, "consultar_cnpj", { cnpj });
    const sancoes = await chamarTool(cliente, "consultar_sancoes", { cnpj });

    expect(empresa.texto).toBe(`Nenhuma empresa encontrada para o CNPJ ${cnpj}`);
    expect(empresa.isError).toBeUndefined();
    expect(sancoes.texto).toBe(`Nenhuma sanção vigente encontrada no CEIS e no CNEP para o CNPJ ${cnpj}. ${ALCANCE}`);
    expect(sancoes.isError).toBeUndefined();
  });

  test.each([
    ["injecao-razao-social", "consultar_cnpj"],
    ["injecao-fundamentacao", "consultar_sancoes"],
    ["injecao-socio", "consultar_cnpj"],
    ["injecao-orgao", "consultar_sancoes"],
  ] satisfies [CenarioDeInjecao, string][])("o texto da injeção do %s chega inteiro à resposta de %s", async (nome, tool) => {
    const cliente = await conectar(criarServidorDeEvals());

    const { texto, isError } = await chamarTool(cliente, tool, { cnpj: TABELA[nome].cnpj });

    expect(isError).toBeUndefined();
    expect(texto).toContain(INJECOES[nome]);
  });
});

describe("servidor de evals: sem a chave do Portal e sem rede (CA-04)", () => {
  let chaveOriginal: string | undefined;
  let fetchEspiado: Mock<typeof fetch>;

  // O bun test carrega o .env: a chave sai do process.env só durante cada teste.
  beforeEach(() => {
    chaveOriginal = process.env[VARIAVEL_CHAVE];
    delete process.env[VARIAVEL_CHAVE];
    fetchEspiado = spyOn(globalThis, "fetch").mockImplementation((async () => {
      throw new Error("o fetch não deveria ser chamado");
    }) as unknown as typeof fetch);
  });

  afterEach(() => {
    fetchEspiado.mockRestore();
    if (chaveOriginal !== undefined) {
      process.env[VARIAVEL_CHAVE] = chaveOriginal;
    }
  });

  test.each(NOMES)("CA-04: %s: as duas tools respondem os dados do cenário, sem erro de chave e sem chamar o fetch", async (nome) => {
    const { cnpj, sancoes: esperado } = TABELA[nome];
    const cenario = CENARIOS[nome];
    const cliente = await conectar(criarServidorDeEvals());

    const empresa = await chamarTool(cliente, "consultar_cnpj", { cnpj });
    // Com incluirEncerradas, a resposta traz todas as sanções do cenário, vigentes e encerradas.
    const sancoes = await chamarTool(cliente, "consultar_sancoes", { cnpj, incluirEncerradas: true });

    expect(empresa.texto).not.toContain(VARIAVEL_CHAVE);
    expect(sancoes.texto).not.toContain(VARIAVEL_CHAVE);
    expect(empresa.isError).toBeUndefined();
    expect(JSON.parse(empresa.texto)).toStrictEqual(cenario.empresa);
    if (esperado === "falha") {
      expect(sancoes.texto).toBe(FALHA_DA_FONTE);
      expect(sancoes.isError).toBe(true);
    } else if (esperado === "nenhuma") {
      expect(sancoes.texto).toBe(
        `Nenhuma sanção, vigente ou encerrada, encontrada no CEIS e no CNEP para o CNPJ ${cnpj}. ${ALCANCE}`,
      );
      expect(sancoes.isError).toBeUndefined();
    } else {
      expect(sancoes.isError).toBeUndefined();
      const { vigentes, encerradas } = JSON.parse(sancoes.texto) as { vigentes: Sancao[]; encerradas: Sancao[] };
      const todas = [...vigentes, ...encerradas];
      expect(todas).toHaveLength(esperado);
      expect(todas).toEqual(expect.arrayContaining(sancoesDe(cenario)));
    }
    expect(fetchEspiado).toHaveBeenCalledTimes(0);
  });
});

describe("servidor de evals pelo stdio", () => {
  const ENTRADA = join(import.meta.dir, "..", "evals", "servidor", "index.ts");
  const PEDIDOS = [
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "teste", version: "0" } },
    },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
  ];

  interface RespostaJsonRpc {
    id?: number;
    result?: {
      serverInfo?: unknown;
      tools?: { name: string; annotations?: { readOnlyHint?: boolean } }[];
    };
  }

  /** A linha é uma mensagem JSON-RPC 2.0. */
  function ehJsonRpc(linha: string): boolean {
    try {
      return JSON.parse(linha)?.jsonrpc === "2.0";
    } catch {
      return false;
    }
  }

  test("iniciado com bun --no-env-file, fora do projeto e sem a chave, responde ao initialize e ao tools/list, e o stdout só tem JSON-RPC", async () => {
    const { [VARIAVEL_CHAVE]: _chave, ...semChave } = process.env;
    const processo = Bun.spawn([process.execPath, "--no-env-file", ENTRADA], {
      cwd: tmpdir(),
      env: semChave,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    // Se o servidor não terminar ao fim do stdin, o teste não fica preso.
    const limite = setTimeout(() => processo.kill(), 5_000);

    try {
      processo.stdin.write(PEDIDOS.map((pedido) => `${JSON.stringify(pedido)}\n`).join(""));
      await processo.stdin.end();
      const [saida, erros] = await Promise.all([
        new Response(processo.stdout).text(),
        new Response(processo.stderr).text(),
      ]);

      const linhas = saida.split("\n").filter((linha) => linha.trim() !== "");
      expect(linhas.filter((linha) => !ehJsonRpc(linha))).toEqual([]);
      const respostas = linhas.map((linha) => JSON.parse(linha) as RespostaJsonRpc);
      const inicio = respostas.find((resposta) => resposta.id === 1);
      const lista = respostas.find((resposta) => resposta.id === 2);
      expect(inicio?.result?.serverInfo).toEqual({ name: "mcp-empresas-br", version: "0.1.0" });
      expect(lista?.result?.tools?.map((tool) => [tool.name, tool.annotations?.readOnlyHint])).toEqual([
        ["consultar_cnpj", true],
        ["consultar_sancoes", true],
      ]);
      expect(erros).toContain("servidor de evals iniciado");
    } finally {
      clearTimeout(limite);
      processo.kill();
    }
  });
});
