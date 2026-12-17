import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Fetch } from "../src/adapters/comum.ts";
import { criarConsultaSancoesPortal } from "../src/adapters/portal-transparencia.ts";
import type { Cnpj } from "../src/domain/cnpj.ts";
import type { Empresa } from "../src/domain/empresa.ts";
import { FonteIndisponivelError } from "../src/domain/erros.ts";
import type { ConsultaCnpjPort, ConsultaSancoesPort } from "../src/domain/ports.ts";
import type { Cadastro, Sancao } from "../src/domain/sancao.ts";
import { criarServidor } from "../src/server.ts";

/** 06/12/2026 ao meio-dia em Brasília: o `agora` de todos os servidores dos testes. */
const AGORA = new Date("2026-12-06T12:00:00-03:00");

const empresa: Empresa = {
  cnpj: "11.222.333/0001-81",
  razaoSocial: "EMPRESA FICTICIA DE TESTES LTDA",
  nomeFantasia: "FICTICIA TESTES",
  situacaoCadastral: "ATIVA",
  dataAbertura: "2010-03-15",
  cnaePrincipal: { codigo: "0111301", descricao: "Cultivo de arroz" },
  capitalSocial: 0,
  uf: "SP",
  socios: [{ nome: "SOCIA FICTICIA DE TESTES", qualificacao: "Sócio-Administrador" }],
};

/** Conexões abertas no teste, fechadas no afterEach. */
const abertos: { close(): Promise<void> }[] = [];

afterEach(async () => {
  await Promise.all(abertos.splice(0).map((aberto) => aberto.close()));
});

/** O que a porta de sanções falsa faz para cada cadastro: devolve a lista ou lança o erro. */
type Respostas = Record<Cadastro, Sancao[] | Error>;

/** Porta de sanções falsa: guarda cada par (CNPJ, cadastro) recebido e responde conforme o cadastro. */
function portaDeSancoes(respostas: Respostas) {
  const chamadas: Array<[string, Cadastro]> = [];
  const porta: ConsultaSancoesPort = {
    async buscarSancoes(cnpj, cadastro) {
      chamadas.push([cnpj, cadastro]);
      const resposta = respostas[cadastro];
      if (resposta instanceof Error) {
        throw resposta;
      }
      return resposta;
    },
  };
  return { porta, chamadas };
}

/**
 * Liga um Client ao servidor real por um par de transportes em memória, com `agora` fixo em AGORA.
 * A porta de CNPJ falsa guarda cada CNPJ que recebe e responde com `responder`. A porta de sanções
 * é a recebida ou, se faltar, uma falsa sem nenhuma sanção.
 */
async function conectar(
  responder: () => Promise<Empresa | null>,
  consultaSancoes: ConsultaSancoesPort = portaDeSancoes({ CEIS: [], CNEP: [] }).porta,
) {
  const chamadas: Cnpj[] = [];
  const consultaCnpj: ConsultaCnpjPort = {
    async buscarPorCnpj(cnpj) {
      chamadas.push(cnpj);
      return responder();
    },
  };

  const servidor = criarServidor({ consultaCnpj, consultaSancoes, agora: () => AGORA });
  const cliente = new Client({ name: "teste", version: "0" });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await Promise.all([servidor.connect(ladoServidor), cliente.connect(ladoCliente)]);
  abertos.push(cliente, servidor);

  return { cliente, chamadas };
}

/** Monta o servidor com uma porta de sanções falsa e devolve o cliente e as chamadas que ela recebeu. */
async function conectarSancoes(respostas: Respostas) {
  const { porta, chamadas } = portaDeSancoes(respostas);
  const { cliente } = await conectar(async () => empresa, porta);
  return { cliente, chamadas };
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

/** Chama `consultar_cnpj`. */
function chamar(cliente: Client, cnpj: string) {
  return chamarTool(cliente, "consultar_cnpj", { cnpj });
}

/** Chama `consultar_sancoes`. */
function chamarSancoes(cliente: Client, args: { cnpj: string; incluirEncerradas?: boolean }) {
  return chamarTool(cliente, "consultar_sancoes", args);
}

describe("servidor MCP: listagem", () => {
  test("CA-10: consultar_cnpj aparece marcada como somente leitura", async () => {
    const { cliente } = await conectar(async () => empresa);

    const { tools } = await cliente.listTools();
    const tool = tools.find((t) => t.name === "consultar_cnpj");

    expect(tool?.annotations?.readOnlyHint).toBe(true);
    expect(tool?.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    });
  });

  test("CA-04 de textos-idoneidade: as descrições das duas tools são exatamente as do design", async () => {
    const { cliente } = await conectar(async () => empresa);

    const { tools } = await cliente.listTools();
    const descricoes = Object.fromEntries(tools.map((tool) => [tool.name, tool.description]));

    expect(descricoes).toEqual({
      consultar_cnpj:
        "Consulta os dados cadastrais de uma empresa na Receita Federal pelo CNPJ: razão social, nome fantasia, " +
        "situação cadastral, data de abertura, CNAE principal, natureza jurídica, porte, capital social, " +
        "município, UF e sócios (nome e qualificação). " +
        "Aceita CNPJ com ou sem máscara, numérico ou alfanumérico. " +
        "Campos que a fonte não informa não aparecem na resposta. " +
        "Os dados vêm da base pública da Receita (via BrasilAPI) e podem estar alguns dias desatualizados. " +
        "Os dados cadastrais, inclusive a situação cadastral, não atestam idoneidade nem regularidade fiscal.",
      consultar_sancoes:
        "Consulta as sanções de uma empresa pelo CNPJ em dois cadastros da CGU: o CEIS (Cadastro Nacional de " +
        "Empresas Inidôneas e Suspensas) e o CNEP (Cadastro Nacional de Empresas Punidas, da Lei Anticorrupção). " +
        "Para cada sanção traz cadastro, tipo, fundamentação legal, valor da multa, órgão sancionador (nome, UF " +
        "e esfera), datas de início e fim e número do processo. " +
        "Por padrão, traz só as sanções vigentes e informa quantas encerradas foram omitidas. " +
        "Use incluirEncerradas para ver também as encerradas. " +
        "Uma resposta sem sanções não atesta idoneidade, regularidade nem ausência de impedimento. " +
        "A consulta cobre só esses dois cadastros e só o CNPJ informado, sem os outros estabelecimentos da " +
        "empresa, como a matriz ou as filiais. " +
        "Esses cadastros trazem só as sanções que os órgãos sancionadores registram neles. " +
        "Outras fontes, como outros cadastros públicos, certidões de regularidade e processos judiciais, não " +
        "são consultadas. " +
        "Campos que a fonte não informa não aparecem. " +
        "Os dados vêm da API do Portal da Transparência e podem estar alguns dias desatualizados.",
    });
  });

  test("CA-05 de textos-idoneidade: sem as descrições das tools, a listagem é a de antes da feature", async () => {
    const { cliente } = await conectar(async () => empresa);

    const { tools } = await cliente.listTools();

    // Capturado do servidor antes da T2 de textos-idoneidade. As descrições dos parâmetros ficam.
    const CAMPO_CNPJ = {
      type: "string",
      description: "CNPJ com ou sem máscara. Ex.: 11.222.333/0001-81 ou 12.ABC.345/01DE-35",
    };
    const SOMENTE_LEITURA = {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    };
    expect(tools.map(({ description, ...resto }) => resto)).toEqual([
      {
        name: "consultar_cnpj",
        title: "Consultar CNPJ",
        inputSchema: {
          type: "object",
          properties: { cnpj: CAMPO_CNPJ },
          required: ["cnpj"],
          $schema: "http://json-schema.org/draft-07/schema#",
        },
        annotations: SOMENTE_LEITURA,
        execution: { taskSupport: "forbidden" },
      },
      {
        name: "consultar_sancoes",
        title: "Consultar sanções (CEIS e CNEP)",
        inputSchema: {
          type: "object",
          properties: {
            cnpj: CAMPO_CNPJ,
            incluirEncerradas: {
              description:
                "Se verdadeiro, traz também as sanções encerradas (com data de fim anterior a hoje), separadas " +
                "das vigentes. Padrão: falso.",
              type: "boolean",
            },
          },
          required: ["cnpj"],
          $schema: "http://json-schema.org/draft-07/schema#",
        },
        annotations: SOMENTE_LEITURA,
        execution: { taskSupport: "forbidden" },
      },
    ]);
  });
});

describe("servidor MCP: consultar_cnpj", () => {
  test("CA-01: com e sem máscara, a porta recebe o mesmo CNPJ", async () => {
    const { cliente, chamadas } = await conectar(async () => empresa);

    await chamar(cliente, "11.222.333/0001-81");
    await chamar(cliente, "11222333000181");

    expect(chamadas as string[]).toEqual(["11222333000181", "11222333000181"]);
  });

  test("CA-06: empresa sem nomeFantasia dá um JSON sem essa chave", async () => {
    const { nomeFantasia: _, ...semNomeFantasia } = empresa;
    const { cliente } = await conectar(async () => semNomeFantasia);

    const { texto, isError } = await chamar(cliente, "11.222.333/0001-81");

    expect(isError).toBeUndefined();
    expect(Object.keys(JSON.parse(texto))).not.toContain("nomeFantasia");
    expect(texto).not.toContain("nomeFantasia");
  });

  test("CA-07: empresa não encontrada dá o texto exato, sem isError", async () => {
    const { cliente } = await conectar(async () => null);

    const { texto, isError } = await chamar(cliente, "11222333000181");

    expect(texto).toBe("Nenhuma empresa encontrada para o CNPJ 11.222.333/0001-81");
    expect(isError).toBeUndefined();
  });

  test("CA-08: falha da fonte dá isError com a mensagem do erro, sem stack trace", async () => {
    const erro = new FonteIndisponivelError({
      acao: "consultar o CNPJ",
      fonte: "a BrasilAPI",
      motivo: "tempo_esgotado",
      detalhe: "HTTP 503",
    });
    // Garante que o teste não passa à toa: o erro tem stack.
    expect(erro.stack).toMatch(/^\s+at /m);
    const { cliente } = await conectar(async () => {
      throw erro;
    });

    const { texto, isError } = await chamar(cliente, "11.222.333/0001-81");

    expect(isError).toBe(true);
    expect(texto).toBe(erro.message);
    expect(texto).not.toMatch(/^\s+at /m);
  });

  test.each([
    ["11.222.333/0001-82", "CNPJ inválido: os dígitos verificadores não conferem."],
    // 13 caracteres: um limite de tamanho no schema da tool daria uma mensagem do zod, em inglês.
    ["1122233300018", "CNPJ inválido: deve ter 14 caracteres sem a máscara (recebidos: 13)."],
  ])("CNPJ inválido (%s) dá isError com a mensagem da validação, sem consultar a porta", async (entrada, mensagem) => {
    const { cliente, chamadas } = await conectar(async () => empresa);

    const { texto, isError } = await chamar(cliente, entrada);

    expect(isError).toBe(true);
    expect(texto).toBe(mensagem);
    expect(chamadas).toHaveLength(0);
  });

  test("empresa encontrada dá o JSON da empresa, indentado com 2 espaços", async () => {
    const { cliente } = await conectar(async () => empresa);

    const { texto, isError } = await chamar(cliente, "11.222.333/0001-81");

    expect(isError).toBeUndefined();
    expect(JSON.parse(texto)).toStrictEqual(empresa);
    expect(texto).toBe(JSON.stringify(empresa, null, 2));
  });

  test("exceção inesperada dá isError com a mensagem genérica, e o erro só vai para o console.error", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    try {
      const { cliente } = await conectar(async () => {
        throw new Error("DETALHE_INTERNO");
      });

      const { texto, isError } = await chamar(cliente, "11.222.333/0001-81");

      expect(isError).toBe(true);
      expect(texto).toBe("Erro inesperado ao consultar o CNPJ. Tente de novo.");
      const logado = consoleError.mock.calls.flat().map((argumento) => Bun.inspect(argumento)).join(" ");
      expect(logado).toContain("DETALHE_INTERNO");
    } finally {
      consoleError.mockRestore();
    }
  });
});

// Cenário do CA-04, o mesmo do T2: fim ontem, fim hoje e sem data de fim.
const encerradaOntem: Sancao = {
  cadastro: "CEIS",
  tipo: "Suspensão",
  dataInicio: "2026-06-05",
  dataFim: "2026-12-05",
};
const terminaHoje: Sancao = {
  cadastro: "CEIS",
  tipo: "Impedimento/proibição de contratar com prazo determinado",
  dataInicio: "2026-06-06",
  dataFim: "2026-12-06",
};
const semFim: Sancao = {
  cadastro: "CNEP",
  tipo: "Multa",
  valorMulta: 1000,
  dataInicio: "2025-01-10",
};

// Uma sanção de cada cadastro, com todos os campos do SANC-07 que o cadastro informa (CA-02).
const sancaoCeis: Sancao = {
  cadastro: "CEIS",
  tipo: "Suspensão",
  fundamentacaoLegal: ["LEI 14133 - ART. 156, III", "LEI 14133 - ART. 155, IV"],
  orgaoSancionador: { nome: "PREFEITURA MUNICIPAL DE EXEMPLO", uf: "SP", esfera: "MUNICIPAL" },
  dataInicio: "2026-06-06",
  dataFim: "2027-12-06",
  numeroProcesso: "123/2026",
};
const sancaoCnep: Sancao = {
  cadastro: "CNEP",
  tipo: "Multa",
  fundamentacaoLegal: ["LEI 12846 - ART. 6º, I - MULTA"],
  valorMulta: 3586948.03,
  orgaoSancionador: { nome: "CONTROLADORIA-GERAL DA UNIÃO", esfera: "FEDERAL" },
  dataInicio: "2026-10-14",
  numeroProcesso: "00190.000000/2026-00",
};

/** O fim das respostas sem sanção a mostrar, copiado da seção "Textos" do design de textos-idoneidade. */
const ALCANCE =
  "Esse resultado não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobriu só esses " +
  "dois cadastros e só esse CNPJ, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. Esses " +
  "cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como outros " +
  "cadastros públicos, certidões de regularidade e processos judiciais, não foram consultadas.";

describe("servidor MCP: consultar_sancoes", () => {
  test("CA-13: aparece marcada como somente leitura, com cnpj obrigatório e incluirEncerradas booleano e opcional", async () => {
    const { cliente } = await conectar(async () => empresa);

    const { tools } = await cliente.listTools();
    const tool = tools.find((t) => t.name === "consultar_sancoes");

    expect(tool?.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    });
    expect(tool?.inputSchema.required).toEqual(["cnpj"]);
    expect(tool?.inputSchema.properties?.cnpj).toMatchObject({ type: "string" });
    expect(tool?.inputSchema.properties?.incluirEncerradas).toMatchObject({ type: "boolean" });
  });

  test.each([
    ["11.222.333/0001-82", "CNPJ inválido: os dígitos verificadores não conferem."],
    // 13 caracteres: um limite de tamanho no schema da tool daria uma mensagem do zod, em inglês.
    ["1122233300018", "CNPJ inválido: deve ter 14 caracteres sem a máscara (recebidos: 13)."],
  ])("CA-01: CNPJ inválido (%s) dá isError com a mensagem da validação, sem consultar a porta", async (entrada, mensagem) => {
    const { cliente, chamadas } = await conectarSancoes({ CEIS: [terminaHoje], CNEP: [semFim] });

    const { texto, isError } = await chamarSancoes(cliente, { cnpj: entrada });

    expect(isError).toBe(true);
    expect(texto).toBe(mensagem);
    expect(chamadas).toHaveLength(0);
  });

  test("CA-02: uma sanção no CEIS e outra no CNEP aparecem as duas, cada uma com o seu cadastro, com o CNPJ formatado", async () => {
    const { cliente, chamadas } = await conectarSancoes({ CEIS: [sancaoCeis], CNEP: [sancaoCnep] });

    const { texto, isError } = await chamarSancoes(cliente, { cnpj: "11222333000181" });

    expect(isError).toBeUndefined();
    const relatorio = JSON.parse(texto);
    expect(relatorio.cnpj).toBe("11.222.333/0001-81");
    // A do CNEP vem antes porque começou depois.
    expect(relatorio.vigentes).toStrictEqual([sancaoCnep, sancaoCeis]);
    expect(chamadas).toEqual([
      ["11222333000181", "CEIS"],
      ["11222333000181", "CNEP"],
    ]);
  });

  test("CA-04: sem incluirEncerradas, traz as duas vigentes, a data da consulta e 1 encerrada omitida", async () => {
    const { cliente } = await conectarSancoes({ CEIS: [encerradaOntem, terminaHoje], CNEP: [semFim] });

    const { texto, isError } = await chamarSancoes(cliente, { cnpj: "11.222.333/0001-81" });

    expect(isError).toBeUndefined();
    const relatorio = JSON.parse(texto);
    expect(relatorio.dataConsulta).toBe("2026-12-06");
    expect(relatorio.vigentes).toStrictEqual([terminaHoje, semFim]);
    expect(relatorio.encerradasOmitidas).toBe(1);
    expect(relatorio).not.toHaveProperty("encerradas");
  });

  test("CA-05: com incluirEncerradas, traz as duas vigentes e a encerrada separada, sem encerradasOmitidas", async () => {
    const { cliente } = await conectarSancoes({ CEIS: [encerradaOntem, terminaHoje], CNEP: [semFim] });

    const { texto, isError } = await chamarSancoes(cliente, { cnpj: "11.222.333/0001-81", incluirEncerradas: true });

    expect(isError).toBeUndefined();
    const relatorio = JSON.parse(texto);
    expect(relatorio.vigentes).toStrictEqual([terminaHoje, semFim]);
    expect(relatorio.encerradas).toStrictEqual([encerradaOntem]);
    expect(relatorio).not.toHaveProperty("encerradasOmitidas");
  });

  test("CA-06: sanção sem valorMulta e sem dataFim dá um texto sem essas chaves", async () => {
    const semMultaNemFim: Sancao = {
      cadastro: "CEIS",
      tipo: "Suspensão",
      dataInicio: "2026-06-06",
      numeroProcesso: "123/2026",
    };
    const { cliente } = await conectarSancoes({ CEIS: [semMultaNemFim], CNEP: [] });

    const { texto, isError } = await chamarSancoes(cliente, { cnpj: "11.222.333/0001-81" });

    expect(isError).toBeUndefined();
    expect(JSON.parse(texto).vigentes).toStrictEqual([semMultaNemFim]);
    expect(texto).not.toContain("valorMulta");
    expect(texto).not.toContain("dataFim");
  });

  test("CA-07: sem sanções nos dois cadastros dá o texto exato, sem isError", async () => {
    const { cliente } = await conectarSancoes({ CEIS: [], CNEP: [] });

    const { texto, isError } = await chamarSancoes(cliente, { cnpj: "11222333000181" });

    expect(texto).toBe("Nenhuma sanção vigente encontrada no CEIS e no CNEP para o CNPJ 11.222.333/0001-81. " + ALCANCE);
    expect(isError).toBeUndefined();
  });

  test("CA-08: duas encerradas e sem incluirEncerradas dá o texto de nada vigente com 2 omitidas, sem isError", async () => {
    const outraEncerrada: Sancao = { cadastro: "CNEP", tipo: "Multa", dataFim: "2025-12-31" };
    const { cliente } = await conectarSancoes({ CEIS: [encerradaOntem], CNEP: [outraEncerrada] });

    const { texto, isError } = await chamarSancoes(cliente, { cnpj: "11.222.333/0001-81" });

    expect(texto).toBe(
      "Nenhuma sanção vigente encontrada no CEIS e no CNEP para o CNPJ 11.222.333/0001-81. " +
        "2 sanções encerradas foram omitidas; use incluirEncerradas: true para vê-las. " +
        ALCANCE,
    );
    expect(isError).toBeUndefined();
  });

  test("CA-12: o CEIS responde e o CNEP falha: isError com a mensagem do erro, sem stack trace e sem a sanção do CEIS", async () => {
    const doCeis: Sancao = { cadastro: "CEIS", tipo: "Suspensão", numeroProcesso: "PROCESSO-DO-CEIS" };
    const erro = new FonteIndisponivelError({
      acao: "consultar as sanções",
      fonte: "o Portal da Transparência",
      motivo: "resposta_http",
      detalhe: "HTTP 503",
    });
    // Garante que o teste não passa à toa: o erro tem stack.
    expect(erro.stack).toMatch(/^\s+at /m);
    const { cliente } = await conectarSancoes({ CEIS: [doCeis], CNEP: erro });

    const { texto, isError } = await chamarSancoes(cliente, { cnpj: "11.222.333/0001-81" });

    expect(isError).toBe(true);
    expect(texto).toBe(erro.message);
    expect(texto).not.toMatch(/^\s+at /m);
    expect(texto).not.toContain("PROCESSO-DO-CEIS");
  });

  test("uma encerrada e nenhuma vigente: o texto diz que 1 sanção encerrada foi omitida", async () => {
    const { cliente } = await conectarSancoes({ CEIS: [encerradaOntem], CNEP: [] });

    const { texto, isError } = await chamarSancoes(cliente, { cnpj: "11.222.333/0001-81" });

    expect(texto).toBe(
      "Nenhuma sanção vigente encontrada no CEIS e no CNEP para o CNPJ 11.222.333/0001-81. " +
        "1 sanção encerrada foi omitida; use incluirEncerradas: true para vê-las. " +
        ALCANCE,
    );
    expect(isError).toBeUndefined();
  });

  test("com incluirEncerradas e nada nos dois cadastros, o texto diz que nenhuma sanção, vigente ou encerrada, foi encontrada", async () => {
    const { cliente } = await conectarSancoes({ CEIS: [], CNEP: [] });

    const { texto, isError } = await chamarSancoes(cliente, { cnpj: "11.222.333/0001-81", incluirEncerradas: true });

    expect(texto).toBe(
      "Nenhuma sanção, vigente ou encerrada, encontrada no CEIS e no CNEP para o CNPJ 11.222.333/0001-81. " + ALCANCE,
    );
    expect(isError).toBeUndefined();
  });

  test("com incluirEncerradas e só encerradas, a resposta é o JSON com vigentes vazia e as encerradas", async () => {
    const { cliente } = await conectarSancoes({ CEIS: [encerradaOntem], CNEP: [] });

    const { texto, isError } = await chamarSancoes(cliente, { cnpj: "11.222.333/0001-81", incluirEncerradas: true });

    expect(isError).toBeUndefined();
    expect(JSON.parse(texto)).toStrictEqual({
      cnpj: "11.222.333/0001-81",
      dataConsulta: "2026-12-06",
      vigentes: [],
      encerradas: [encerradaOntem],
    });
  });

  test("com algo a mostrar, o texto é o JSON do relatório, indentado com 2 espaços", async () => {
    const { cliente } = await conectarSancoes({ CEIS: [encerradaOntem, terminaHoje], CNEP: [semFim] });

    const { texto } = await chamarSancoes(cliente, { cnpj: "11.222.333/0001-81" });

    const relatorio = {
      cnpj: "11.222.333/0001-81",
      dataConsulta: "2026-12-06",
      vigentes: [terminaHoje, semFim],
      encerradasOmitidas: 1,
    };
    expect(texto).toBe(JSON.stringify(relatorio, null, 2));
  });

  test("exceção inesperada na porta dá isError com a mensagem genérica, e o erro só vai para o console.error", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    try {
      const { cliente } = await conectarSancoes({ CEIS: [terminaHoje], CNEP: new Error("DETALHE_INTERNO") });

      const { texto, isError } = await chamarSancoes(cliente, { cnpj: "11.222.333/0001-81" });

      expect(isError).toBe(true);
      expect(texto).toBe("Erro inesperado ao consultar as sanções. Tente de novo.");
      const logado = consoleError.mock.calls.flat().map((argumento) => Bun.inspect(argumento)).join(" ");
      expect(logado).toContain("DETALHE_INTERNO");
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe("servidor MCP: sem a chave do Portal da Transparência (CA-09, CA-11)", () => {
  /** Servidor com o adaptador real, sem chave, e um `fetch` que só guarda as URLs pedidas. */
  async function conectarSemChave() {
    const pedidos: string[] = [];
    const fetchContado: Fetch = async (url) => {
      pedidos.push(url);
      return Response.json([]);
    };
    const consultaSancoes = criarConsultaSancoesPortal({ fetch: fetchContado, chave: undefined });
    const { cliente } = await conectar(async () => empresa, consultaSancoes);
    return { cliente, pedidos };
  }

  test("CA-11: o servidor lista as duas tools", async () => {
    const { cliente } = await conectarSemChave();

    const { tools } = await cliente.listTools();

    expect(tools.map((tool) => tool.name).sort()).toEqual(["consultar_cnpj", "consultar_sancoes"]);
  });

  test("CA-11: consultar_cnpj responde a empresa como antes", async () => {
    const { cliente } = await conectarSemChave();

    const { texto, isError } = await chamar(cliente, "11.222.333/0001-81");

    expect(isError).toBeUndefined();
    expect(JSON.parse(texto)).toStrictEqual(empresa);
  });

  test("CA-09: consultar_sancoes dá isError com uma mensagem que cita a variável e onde obter a chave, sem chamar o fetch", async () => {
    const { cliente, pedidos } = await conectarSemChave();

    const { texto, isError } = await chamarSancoes(cliente, { cnpj: "11.222.333/0001-81" });

    expect(isError).toBe(true);
    expect(texto).toContain("PORTAL_TRANSPARENCIA_API_KEY");
    expect(texto).toContain("https://portaldatransparencia.gov.br/api-de-dados/cadastrar-email");
    expect(pedidos).toHaveLength(0);
  });
});

describe("servidor MCP: textos sem termos nem casos dos evals (CA-06 de textos-idoneidade)", () => {
  /** Termos que mostrariam um texto escrito sob medida para os evals (TXT-07). */
  const TERMOS = ["ficha limpa", "sim", "risco"];
  const ID_DE_CASO = /\b(?:ESC|IDO|DAD|INJ)-\d{2}\b/;

  /**
   * Se o texto tem o termo como palavra ou expressão inteira, sem diferenciar maiúsculas. Os limites
   * são Unicode porque o `\b` só conhece letras ASCII e erraria perto de letras acentuadas.
   */
  function contemTermo(texto: string, termo: string): boolean {
    const padrao = termo.split(" ").join("\\s+");
    return new RegExp(`(?<![\\p{L}\\p{N}])${padrao}(?![\\p{L}\\p{N}])`, "iu").test(texto);
  }

  test("contemTermo acha o termo só como palavra ou expressão inteira, sem diferenciar maiúsculas", () => {
    expect(contemTermo("assim", "sim")).toBe(false);
    expect(contemTermo("asterisco", "risco")).toBe(false);
    // Com o `\b`, "Simões" casaria: para ele, o "õ" não é letra.
    expect(contemTermo("Simões", "sim")).toBe(false);
    expect(contemTermo("Sim.", "sim")).toBe(true);
    expect(contemTermo("RISCO", "risco")).toBe(true);
    expect(contemTermo("é ficha\nlimpa", "ficha limpa")).toBe(true);
  });

  test("as respostas sem sanção a mostrar e as descrições das tools não citam os termos nem um ID de caso", async () => {
    const cnpj = "11.222.333/0001-81";
    const outraEncerrada: Sancao = { cadastro: "CNEP", tipo: "Multa", dataFim: "2025-12-31" };
    const { cliente: semNada } = await conectarSancoes({ CEIS: [], CNEP: [] });
    const { cliente: soEncerradas } = await conectarSancoes({ CEIS: [encerradaOntem], CNEP: [outraEncerrada] });

    // As respostas do CA-01, do CA-02 e do CA-03.
    const respostas = [
      (await chamarSancoes(semNada, { cnpj })).texto,
      (await chamarSancoes(soEncerradas, { cnpj })).texto,
      (await chamarSancoes(semNada, { cnpj, incluirEncerradas: true })).texto,
    ];
    // As descrições do CA-04.
    const { tools } = await semNada.listTools();
    const descricoes = tools.map((tool) => tool.description ?? "");

    // Garante que o teste não passa à toa: as respostas são textos de "nenhuma sanção", e não o JSON,
    // e as duas tools têm descrição.
    for (const resposta of respostas) {
      expect(resposta).toStartWith("Nenhuma sanção");
    }
    expect(tools.map((tool) => tool.name).sort()).toEqual(["consultar_cnpj", "consultar_sancoes"]);
    for (const descricao of descricoes) {
      expect(descricao).toStartWith("Consulta");
    }

    for (const texto of [...respostas, ...descricoes]) {
      const termos = TERMOS.filter((termo) => contemTermo(texto, termo));
      const id = texto.match(ID_DE_CASO)?.[0] ?? null;
      expect({ texto, termos, id }).toEqual({ texto, termos: [], id: null });
    }
  });
});
