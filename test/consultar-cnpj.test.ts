import { describe, expect, test } from "bun:test";
import type { Cnpj } from "../src/domain/cnpj.ts";
import { consultarCnpj } from "../src/domain/consultar-cnpj.ts";
import type { Empresa } from "../src/domain/empresa.ts";
import { FonteIndisponivelError } from "../src/domain/erros.ts";
import type { ConsultaCnpjPort } from "../src/domain/ports.ts";

/** Porta falsa: guarda cada CNPJ que recebe e responde com `responder`. */
function portaFalsa(responder: () => Promise<Empresa | null>) {
  const chamadas: Cnpj[] = [];
  const porta: ConsultaCnpjPort = {
    async buscarPorCnpj(cnpj) {
      chamadas.push(cnpj);
      return responder();
    },
  };
  return { porta, chamadas };
}

const empresa: Empresa = {
  cnpj: "11.222.333/0001-81",
  razaoSocial: "EMPRESA FICTICIA DE TESTES LTDA",
  situacaoCadastral: "ATIVA",
  socios: [{ nome: "SOCIA FICTICIA DE TESTES", qualificacao: "Sócio-Administrador" }],
};

describe("consultarCnpj", () => {
  test("CA-03: CNPJ inválido dá cnpj_invalido e a porta não é chamada", async () => {
    const { porta, chamadas } = portaFalsa(async () => empresa);

    expect(await consultarCnpj("11.222.333/0001-82", porta)).toEqual({
      tipo: "cnpj_invalido",
      mensagem: "CNPJ inválido: os dígitos verificadores não conferem.",
    });
    expect(chamadas).toHaveLength(0);
  });

  test("CA-07: porta devolve null e o resultado é nao_encontrada com o CNPJ formatado", async () => {
    const { porta, chamadas } = portaFalsa(async () => null);

    expect(await consultarCnpj("11222333000181", porta)).toEqual({
      tipo: "nao_encontrada",
      cnpj: "11.222.333/0001-81",
    });
    expect(chamadas as string[]).toEqual(["11222333000181"]);
  });

  test("CA-08: porta lança FonteIndisponivelError e o resultado é falha_fonte com a mesma mensagem", async () => {
    const erro = new FonteIndisponivelError({
      acao: "consultar o CNPJ",
      fonte: "a BrasilAPI",
      motivo: "tempo_esgotado",
    });
    const { porta } = portaFalsa(async () => {
      throw erro;
    });

    expect(await consultarCnpj("11.222.333/0001-81", porta)).toEqual({
      tipo: "falha_fonte",
      mensagem: erro.message,
    });
  });

  test("porta devolve uma Empresa e o resultado é encontrada com essa mesma empresa", async () => {
    const { porta } = portaFalsa(async () => empresa);

    const resultado = await consultarCnpj("11.222.333/0001-81", porta);

    if (resultado.tipo !== "encontrada") {
      throw new Error(`esperava "encontrada", veio "${resultado.tipo}"`);
    }
    expect(resultado.empresa).toBe(empresa);
  });

  test("porta lança outro erro e a promessa é rejeitada com esse erro", async () => {
    const erro = new Error("falha inesperada");
    const { porta } = portaFalsa(async () => {
      throw erro;
    });

    await expect(consultarCnpj("11.222.333/0001-81", porta)).rejects.toBe(erro);
  });
});

describe("FonteIndisponivelError", () => {
  test.each([
    [
      "tempo_esgotado",
      "Não foi possível consultar o CNPJ: a BrasilAPI não respondeu em 10 segundos. Tente de novo em alguns minutos.",
    ],
    [
      "rede",
      "Não foi possível consultar o CNPJ: falha de conexão com a BrasilAPI. Tente de novo em alguns minutos.",
    ],
    [
      "limite_requisicoes",
      "Não foi possível consultar o CNPJ: a BrasilAPI recusou o pedido por excesso de consultas. Espere um minuto e tente de novo.",
    ],
    [
      "resposta_http",
      "Não foi possível consultar o CNPJ: a BrasilAPI respondeu com erro. Tente de novo em alguns minutos.",
    ],
    [
      "resposta_invalida",
      "Não foi possível consultar o CNPJ: a BrasilAPI devolveu uma resposta em formato inesperado.",
    ],
  ] as const)("motivo %s gera a mensagem do design", (motivo, mensagem) => {
    // O detalhe serve só para o log: a mensagem exata prova que ele não vaza para o agente.
    const erro = new FonteIndisponivelError({
      acao: "consultar o CNPJ",
      fonte: "a BrasilAPI",
      motivo,
      detalhe: "HTTP 503",
    });

    expect(erro).toBeInstanceOf(Error);
    expect(erro.message).toBe(mensagem);
    expect(erro.motivo).toBe(motivo);
    expect(erro.detalhe).toBe("HTTP 503");
  });

  test.each([
    [
      "tempo_esgotado",
      "Não foi possível consultar as sanções: o Portal da Transparência não respondeu em 10 segundos. Tente de novo em alguns minutos.",
    ],
    [
      "rede",
      "Não foi possível consultar as sanções: falha de conexão com o Portal da Transparência. Tente de novo em alguns minutos.",
    ],
    [
      "limite_requisicoes",
      "Não foi possível consultar as sanções: o Portal da Transparência recusou o pedido por excesso de consultas. Espere um minuto e tente de novo.",
    ],
    [
      "resposta_http",
      "Não foi possível consultar as sanções: o Portal da Transparência respondeu com erro. Tente de novo em alguns minutos.",
    ],
    [
      "resposta_invalida",
      "Não foi possível consultar as sanções: o Portal da Transparência devolveu uma resposta em formato inesperado.",
    ],
  ] as const)("com a ação e a fonte das sanções, motivo %s gera a mensagem do design", (motivo, mensagem) => {
    // A fonte vem com o artigo ("o"), e os moldes não podem acrescentar outro.
    const erro = new FonteIndisponivelError({
      acao: "consultar as sanções",
      fonte: "o Portal da Transparência",
      motivo,
    });

    expect(erro.message).toBe(mensagem);
    expect(erro.motivo).toBe(motivo);
  });
});
