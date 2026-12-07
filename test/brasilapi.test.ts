import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { criarConsultaCnpjBrasilApi } from "../src/adapters/brasilapi.ts";
import type { Fetch } from "../src/adapters/comum.ts";
import { validarCnpj, type Cnpj } from "../src/domain/cnpj.ts";
import type { Empresa } from "../src/domain/empresa.ts";
import { FonteIndisponivelError, type MotivoFalhaFonte } from "../src/domain/erros.ts";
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

/** fetch falso que responde sempre com `resposta`. */
function responde(resposta: Response): Fetch {
  return async () => resposta;
}

/** Consulta com `fetch` e devolve o FonteIndisponivelError lançado. Qualquer outro desfecho falha o teste. */
async function falhaDe(fetch: Fetch, timeoutMs?: number): Promise<FonteIndisponivelError> {
  let resultado: Empresa | null;
  try {
    resultado = await criarConsultaCnpjBrasilApi({ fetch, timeoutMs }).buscarPorCnpj(CNPJ);
  } catch (erro) {
    if (erro instanceof FonteIndisponivelError) {
      return erro;
    }
    throw erro;
  }
  throw new Error(`esperava FonteIndisponivelError, a consulta resolveu com ${JSON.stringify(resultado)}`);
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

  test("sem timeoutMs, o fetch recebe um AbortSignal", async () => {
    const inits: (RequestInit | undefined)[] = [];
    const fetch: Fetch = async (_url, init) => {
      inits.push(init);
      return Response.json(corpoDaFixture());
    };

    await criarConsultaCnpjBrasilApi({ fetch }).buscarPorCnpj(CNPJ);

    expect(inits).toHaveLength(1);
    expect(inits[0]?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("BrasilAPI: não encontrado", () => {
  test("CA-07: um 404 dá null", async () => {
    const fetch = responde(
      Response.json(
        { name: "NotFoundError", message: "CNPJ 11222333000181 não encontrado.", type: "not_found" },
        { status: 404 },
      ),
    );

    expect(await criarConsultaCnpjBrasilApi({ fetch }).buscarPorCnpj(CNPJ)).toBeNull();
  });
});

describe("BrasilAPI: falhas", () => {
  function silenciarConsoleError() {
    return spyOn(console, "error").mockImplementation(() => {});
  }
  let consoleError: ReturnType<typeof silenciarConsoleError>;

  beforeEach(() => {
    consoleError = silenciarConsoleError();
  });
  afterEach(() => {
    consoleError.mockRestore();
  });

  test("CA-08: fetch que rejeita com TypeError dá motivo rede", async () => {
    const fetch: Fetch = async () => {
      throw new TypeError("fetch failed");
    };

    expect((await falhaDe(fetch)).motivo).toBe("rede");
  });

  test("CA-08: fetch que só termina quando o signal aborta dá motivo tempo_esgotado", async () => {
    const fetch: Fetch = (_url, init) =>
      new Promise((_resolver, rejeitar) => {
        const sinal = init?.signal;
        if (!sinal) {
          // Sem signal, o fake ficaria pendurado até o timeout do bun test.
          rejeitar(new Error("o fetch não recebeu signal"));
          return;
        }
        sinal.addEventListener("abort", () => rejeitar(sinal.reason), { once: true });
      });

    expect((await falhaDe(fetch, 20)).motivo).toBe("tempo_esgotado");
  });

  test.each([500, 503])("CA-08: HTTP %d dá motivo resposta_http", async (status) => {
    const fetch = responde(new Response("Service Unavailable", { status }));

    expect((await falhaDe(fetch)).motivo).toBe("resposta_http");
  });

  test.each<[number, MotivoFalhaFonte]>([
    [429, "limite_requisicoes"],
    [400, "resposta_http"],
  ])("HTTP %d dá motivo %s", async (status, motivo) => {
    const fetch = responde(Response.json({ message: "erro" }, { status }));

    expect((await falhaDe(fetch)).motivo).toBe(motivo);
  });

  test("200 com corpo que não é JSON dá resposta_invalida", async () => {
    const fetch = responde(new Response("<html>Bad Gateway</html>", { status: 200 }));

    expect((await falhaDe(fetch)).motivo).toBe("resposta_invalida");
  });

  test('200 com capital_social "abc" dá resposta_invalida', async () => {
    const corpo = corpoDaFixture();
    corpo.capital_social = "abc";

    expect((await falhaDe(responde(Response.json(corpo)))).motivo).toBe("resposta_invalida");
  });

  // O segredo abre o corpo para que um JSON.parse quebrado o cite na mensagem de erro.
  const SEGREDO = "SEGREDO_DO_CORPO";

  test.each<[string, () => Response, MotivoFalhaFonte, RegExp]>([
    ["HTTP 500", () => new Response(`${SEGREDO} detalhes internos`, { status: 500 }), "resposta_http", /\b500\b/],
    ["200 que não é JSON", () => new Response(`${SEGREDO} não é JSON`), "resposta_invalida", /\b200\b/],
    [
      "200 fora do schema",
      () => Response.json({ ...corpoDaFixture(), capital_social: SEGREDO }),
      "resposta_invalida",
      /\b200\b/,
    ],
  ])("numa falha (%s), o console.error recebe uma linha com CNPJ, motivo e status, sem o corpo", async (_, resposta, motivo, status) => {
    await falhaDe(responde(resposta()));

    expect(consoleError).toHaveBeenCalledTimes(1);
    const logado = consoleError.mock.calls.flat().map((argumento) => Bun.inspect(argumento)).join(" ");
    expect(logado).toContain("11222333000181");
    expect(logado).toContain(motivo);
    expect(logado).toMatch(status);
    expect(logado).not.toContain(SEGREDO);
  });
});
