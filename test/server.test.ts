import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Cnpj } from "../src/domain/cnpj.ts";
import type { Empresa } from "../src/domain/empresa.ts";
import { FonteIndisponivelError } from "../src/domain/erros.ts";
import type { ConsultaCnpjPort } from "../src/domain/ports.ts";
import { criarServidor } from "../src/server.ts";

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

/**
 * Liga um Client ao servidor real por um par de transportes em memória.
 * A porta falsa guarda cada CNPJ que recebe e responde com `responder`.
 */
async function conectar(responder: () => Promise<Empresa | null>) {
  const chamadas: Cnpj[] = [];
  const consultaCnpj: ConsultaCnpjPort = {
    async buscarPorCnpj(cnpj) {
      chamadas.push(cnpj);
      return responder();
    },
  };

  const servidor = criarServidor({ consultaCnpj });
  const cliente = new Client({ name: "teste", version: "0" });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await Promise.all([servidor.connect(ladoServidor), cliente.connect(ladoCliente)]);
  abertos.push(cliente, servidor);

  return { cliente, chamadas };
}

/** Chama `consultar_cnpj` e devolve o texto do único conteúdo e o `isError`. */
async function chamar(cliente: Client, cnpj: string): Promise<{ texto: string; isError?: boolean }> {
  // O retorno do callTool também admite o formato antigo (`toolResult`): o schema estreita o tipo.
  const resultado = CallToolResultSchema.parse(
    await cliente.callTool({ name: "consultar_cnpj", arguments: { cnpj } }),
  );

  expect(resultado.content).toHaveLength(1);
  const [conteudo] = resultado.content;
  if (conteudo?.type !== "text") {
    throw new Error(`esperava um conteúdo do tipo text, veio ${JSON.stringify(conteudo)}`);
  }
  return { texto: conteudo.text, isError: resultado.isError };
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
