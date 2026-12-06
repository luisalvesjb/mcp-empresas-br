import { describe, expect, test } from "bun:test";
import { criarConsultaCnpjBrasilApi, type Fetch } from "../src/adapters/brasilapi.ts";
import { validarCnpj, type Cnpj } from "../src/domain/cnpj.ts";
import type { Empresa } from "../src/domain/empresa.ts";
import fixture from "./fixtures/brasilapi-empresa.json";

const CNPJ = cnpjValido("11.222.333/0001-81");

function cnpjValido(entrada: string): Cnpj {
  const validacao = validarCnpj(entrada);
  if (!validacao.ok) {
    throw new Error(validacao.mensagem);
  }
  return validacao.cnpj;
}

/** Cópia da fixture: cada teste altera a sua sem afetar os outros. */
function corpoDaFixture(): Record<string, unknown> {
  return structuredClone(fixture);
}

function sociosDe(corpo: Record<string, unknown>): Record<string, unknown>[] {
  return corpo.qsa as Record<string, unknown>[];
}

/** Responde 200 com `corpo` em JSON por um fetch falso e devolve a empresa e as URLs pedidas. */
async function buscar(corpo: unknown): Promise<{ empresa: Empresa; urls: string[] }> {
  const urls: string[] = [];
  const fetch: Fetch = async (url) => {
    urls.push(url);
    return Response.json(corpo);
  };

  const empresa = await criarConsultaCnpjBrasilApi({ fetch }).buscarPorCnpj(CNPJ);

  if (empresa === null) {
    throw new Error("esperava uma Empresa, veio null");
  }
  return { empresa, urls };
}

describe("BrasilAPI: resposta 200", () => {
  test("CA-05: a fixture vira a Empresa esperada, pedida pela URL do CNPJ sem máscara", async () => {
    const { empresa, urls } = await buscar(corpoDaFixture());

    expect(empresa).toStrictEqual({
      cnpj: "11.222.333/0001-81",
      razaoSocial: "EMPRESA FICTICIA DE TESTES LTDA",
      nomeFantasia: "FICTICIA TESTES",
      situacaoCadastral: "ATIVA",
      dataAbertura: "2010-03-15",
      cnaePrincipal: { codigo: "0111301", descricao: "Cultivo de arroz" },
      naturezaJuridica: "Sociedade Empresária Limitada",
      porte: "EMPRESA DE PEQUENO PORTE",
      capitalSocial: 150000,
      municipio: "SAO PAULO",
      uf: "SP",
      socios: [
        { nome: "SOCIA FICTICIA DE TESTES", qualificacao: "Sócio-Administrador" },
        { nome: "SOCIO FICTICIO DE TESTES", qualificacao: "Sócio" },
      ],
    });
    expect(urls).toHaveLength(1);
    expect(urls[0]).toEndWith("/cnpj/v1/11222333000181");
  });

  test.each<[string, string | null | undefined]>([
    ["vazio", ""],
    ["só com espaços", "   "],
    ["null", null],
    ["ausente", undefined],
  ])("CA-06: nome_fantasia %s faz a chave nomeFantasia sumir", async (_, valor) => {
    const corpo = corpoDaFixture();
    if (valor === undefined) {
      delete corpo.nome_fantasia;
    } else {
      corpo.nome_fantasia = valor;
    }

    const { empresa } = await buscar(corpo);

    expect(Object.keys(empresa)).not.toContain("nomeFantasia");
    expect(empresa.razaoSocial).toBe("EMPRESA FICTICIA DE TESTES LTDA");
  });

  test("CA-09: o CPF mascarado dos sócios não aparece no resultado", async () => {
    const corpo = corpoDaFixture();
    // Garante que o teste não passa à toa: a fixture traz os CPFs.
    expect(JSON.stringify(corpo)).toContain("***123456**");
    expect(JSON.stringify(corpo)).toMatch(/cpf/);

    const { empresa } = await buscar(corpo);
    const json = JSON.stringify(empresa);

    expect(json).not.toContain("***123456**");
    expect(json).not.toContain("***");
    expect(json).not.toMatch(/cpf/i);
  });

  test("capital_social 0 continua 0", async () => {
    const corpo = corpoDaFixture();
    corpo.capital_social = 0;

    const { empresa } = await buscar(corpo);

    expect(empresa.capitalSocial).toBe(0);
  });

  test("qsa vazio dá socios vazio: a fonte informou que não há sócios", async () => {
    const corpo = corpoDaFixture();
    corpo.qsa = [];

    const { empresa } = await buscar(corpo);

    expect(empresa.socios).toStrictEqual([]);
  });

  test.each<[string, null | undefined]>([
    ["null", null],
    ["ausente", undefined],
  ])("qsa %s faz a chave socios sumir", async (_, valor) => {
    const corpo = corpoDaFixture();
    if (valor === undefined) {
      delete corpo.qsa;
    } else {
      corpo.qsa = valor;
    }

    const { empresa } = await buscar(corpo);

    expect(Object.keys(empresa)).not.toContain("socios");
  });

  test("sócio sem nome é descartado", async () => {
    const corpo = corpoDaFixture();
    sociosDe(corpo)[0]!.nome_socio = null;

    const { empresa } = await buscar(corpo);

    expect(empresa.socios).toStrictEqual([
      { nome: "SOCIO FICTICIO DE TESTES", qualificacao: "Sócio" },
    ]);
  });
});
