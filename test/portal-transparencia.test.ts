import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Fetch } from "../src/adapters/comum.ts";
import { criarConsultaSancoesPortal } from "../src/adapters/portal-transparencia.ts";
import { validarCnpj, type Cnpj } from "../src/domain/cnpj.ts";
import { ChaveApiError, FonteIndisponivelError, type MotivoFalhaFonte } from "../src/domain/erros.ts";
import type { Cadastro, Sancao } from "../src/domain/sancao.ts";
import fixtureCeis from "./fixtures/portal-ceis.json";
import fixtureCnep from "./fixtures/portal-cnep.json";

const CNPJ = cnpjValido("11.222.333/0001-81");
const CHAVE = "chave-falsa-de-teste";

type Item = Record<string, unknown>;

function cnpjValido(entrada: string): Cnpj {
  const validacao = validarCnpj(entrada);
  if (!validacao.ok) {
    throw new Error(validacao.mensagem);
  }
  return validacao.cnpj;
}

/** Cópias das fixtures: cada teste altera as suas sem afetar os outros. */
function itensDoCeis(): Item[] {
  return structuredClone(fixtureCeis);
}
function itensDoCnep(): Item[] {
  return structuredClone(fixtureCnep);
}
/** O único item do CEIS: uma suspensão municipal, com data de fim. */
function itemDoCeis(): Item {
  return itensDoCeis()[0]!;
}
/** O primeiro item do CNEP: uma multa federal, sem data de fim. */
function multaDoCnep(): Item {
  return itensDoCnep()[0]!;
}

/** Põe `valor` no `campo` do item. Com `undefined`, tira o campo. */
function definir(item: Item, campo: string, valor: unknown): Item {
  if (valor === undefined) {
    delete item[campo];
  } else {
    item[campo] = valor;
  }
  return item;
}

interface Pedido {
  url: string;
  chave: string | null;
}

/**
 * Fonte falsa: responde 200 com `paginas[n - 1]` à página n e com [] depois da última.
 * Guarda a URL e o cabeçalho da chave de cada pedido.
 */
function fonteFalsa(paginas: unknown[][]) {
  const pedidos: Pedido[] = [];
  const fetch: Fetch = async (url, init) => {
    pedidos.push({ url, chave: new Headers(init?.headers).get("chave-api-dados") });
    const pagina = Number(new URL(url).searchParams.get("pagina"));
    return Response.json(paginas[pagina - 1] ?? []);
  };
  return { fetch, pedidos };
}

/** Busca as sanções do `cadastro` numa fonte falsa com estas `paginas`. */
async function buscar(cadastro: Cadastro, paginas: unknown[][], chave = CHAVE) {
  const { fetch, pedidos } = fonteFalsa(paginas);
  const sancoes = await criarConsultaSancoesPortal({ fetch, chave }).buscarSancoes(CNPJ, cadastro);
  return { sancoes, pedidos };
}

/** Busca uma página com um único item e devolve a única sanção. */
async function sancaoDe(cadastro: Cadastro, item: Item): Promise<Sancao> {
  const { sancoes } = await buscar(cadastro, [[item]]);
  expect(sancoes).toHaveLength(1);
  return sancoes[0]!;
}

/** Uma página cheia: 15 cópias do item do CEIS. */
function quinzeItens(): Item[] {
  return Array.from({ length: 15 }, () => itemDoCeis());
}

/**
 * Fonte falsa para os casos de falha: responde à página n com `responder(n, init)`.
 * Guarda as páginas pedidas e o `init` de cada pedido.
 */
function fonte(responder: (pagina: number, init: RequestInit | undefined) => Response | Promise<Response>) {
  const paginas: number[] = [];
  const inits: (RequestInit | undefined)[] = [];
  const fetch: Fetch = async (url, init) => {
    const pagina = Number(new URL(url).searchParams.get("pagina"));
    paginas.push(pagina);
    inits.push(init);
    return responder(pagina, init);
  };
  return { fetch, paginas, inits };
}

/** A consulta do `cadastro` (padrão: CEIS) com `fetch` e a chave falsa. */
function consultar(fetch: Fetch, opcoes: { cadastro?: Cadastro; timeoutMs?: number } = {}): Promise<Sancao[]> {
  return criarConsultaSancoesPortal({ fetch, chave: CHAVE, timeoutMs: opcoes.timeoutMs }).buscarSancoes(
    CNPJ,
    opcoes.cadastro ?? "CEIS",
  );
}

/** Espera a `consulta` falhar e devolve o erro. Se ela resolver, o teste falha. */
async function erroDe(consulta: Promise<Sancao[]>): Promise<unknown> {
  let sancoes: Sancao[];
  try {
    sancoes = await consulta;
  } catch (erro) {
    return erro;
  }
  throw new Error(`esperava um erro, a consulta resolveu com ${sancoes.length} sanções`);
}

async function falhaDaFonte(consulta: Promise<Sancao[]>): Promise<FonteIndisponivelError> {
  const erro = await erroDe(consulta);
  expect(erro).toBeInstanceOf(FonteIndisponivelError);
  return erro as FonteIndisponivelError;
}

async function falhaDeChave(consulta: Promise<Sancao[]>): Promise<ChaveApiError> {
  const erro = await erroDe(consulta);
  expect(erro).toBeInstanceOf(ChaveApiError);
  return erro as ChaveApiError;
}

const MENSAGEM_CHAVE_AUSENTE =
  "Não foi possível consultar as sanções: a chave da API do Portal da Transparência não está configurada. " +
  "Defina a variável de ambiente PORTAL_TRANSPARENCIA_API_KEY no servidor MCP. " +
  "A chave é gratuita e pode ser obtida em https://portaldatransparencia.gov.br/api-de-dados/cadastrar-email.";

const MENSAGEM_CHAVE_RECUSADA =
  "Não foi possível consultar as sanções: o Portal da Transparência recusou a chave de API. " +
  "Confira o valor da variável de ambiente PORTAL_TRANSPARENCIA_API_KEY. " +
  "Uma chave válida pode ser obtida em https://portaldatransparencia.gov.br/api-de-dados/cadastrar-email.";

const INICIO_DA_FALHA = "Não foi possível consultar as sanções";

describe("Portal da Transparência: resposta 200", () => {
  test("CA-02: a fixture do CEIS vira a Sancao esperada", async () => {
    const { sancoes } = await buscar("CEIS", [itensDoCeis()]);

    expect(sancoes).toStrictEqual([
      {
        cadastro: "CEIS",
        tipo: "Suspensão",
        fundamentacaoLegal: [
          "LEI 8666 - ART. 87, III - SUSPENSÃO TEMPORÁRIA",
          "LEI 8666 - ART. 88, II - ATO ILÍCITO PARA FRUSTRAR A LICITAÇÃO",
        ],
        orgaoSancionador: { nome: "PREFEITURA MUNICIPAL DE EXEMPLO", uf: "SP", esfera: "MUNICIPAL" },
        dataInicio: "2026-06-06",
        dataFim: "2027-12-06",
        numeroProcesso: "123/2026",
      },
    ]);
  });

  test("CA-02: a fixture do CNEP vira as duas Sancao esperadas", async () => {
    const { sancoes } = await buscar("CNEP", [itensDoCnep()]);

    expect(sancoes).toStrictEqual([
      {
        cadastro: "CNEP",
        tipo: "Multa",
        fundamentacaoLegal: ["LEI 12846 - ART. 6º, I - MULTA"],
        valorMulta: 3586948.03,
        orgaoSancionador: { nome: "MINISTÉRIO DE EXEMPLO", esfera: "FEDERAL" },
        dataInicio: "2026-10-14",
        numeroProcesso: "00190.000000/2026-00",
      },
      {
        cadastro: "CNEP",
        tipo: "Publicação extraordinária da decisão condenatória",
        fundamentacaoLegal: ["LEI 12846 - ART. 6º, II - PUBLICAÇÃO EXTRAORDINÁRIA"],
        orgaoSancionador: { nome: "AGÊNCIA ESTADUAL DE EXEMPLO", uf: "MG" },
        dataInicio: "2026-08-20",
        dataFim: "2027-02-20",
        numeroProcesso: "1500.01.0000000/2026-00",
      },
    ]);
  });

  test.each<[Cadastro, () => Item[], string]>([
    ["CEIS", itensDoCeis, "https://api.portaldatransparencia.gov.br/api-de-dados/ceis?codigoSancionado=11222333000181"],
    ["CNEP", itensDoCnep, "https://api.portaldatransparencia.gov.br/api-de-dados/cnep?codigoSancionado=11222333000181"],
  ])("CA-02: o %s é pedido pela URL do cadastro, com o CNPJ sem máscara e a chave no cabeçalho", async (cadastro, itens, url) => {
    const { pedidos } = await buscar(cadastro, [itens()]);

    expect(pedidos).toEqual([
      { url: `${url}&pagina=1`, chave: CHAVE },
      { url: `${url}&pagina=2`, chave: CHAVE },
    ]);
  });

  test("uma chave com espaços em volta vai sem eles no cabeçalho", async () => {
    const { pedidos } = await buscar("CEIS", [], `  ${CHAVE}\n`);

    expect(pedidos.map((pedido) => pedido.chave)).toEqual([CHAVE]);
  });

  test.each<[Cadastro, () => Item[]]>([
    ["CEIS", itensDoCeis],
    ["CNEP", itensDoCnep],
  ])("o resultado do %s não traz pessoa, telefone de contato nem link da publicação", async (cadastro, itens) => {
    const corpo = itens();
    // Garante que o teste não passa à toa: a fixture traz esses blocos.
    for (const trecho of ["pessoa", "telefoneContato", "0000-0000", "linkPublicacao", "exemplo.invalid"]) {
      expect(JSON.stringify(corpo)).toContain(trecho);
    }

    const { sancoes } = await buscar(cadastro, [corpo]);
    const json = JSON.stringify(sancoes);

    expect(sancoes).toHaveLength(corpo.length);
    for (const trecho of ["pessoa", "telefoneContato", "0000-0000", "linkPublicacao", "exemplo.invalid"]) {
      expect(json).not.toContain(trecho);
    }
  });

  test("um item sem sancionado.codigoFormatado é aceito", async () => {
    const item = itemDoCeis();
    delete (item.sancionado as Item).codigoFormatado;

    const sancao = await sancaoDe("CEIS", item);

    expect(sancao.numeroProcesso).toBe("123/2026");
  });

  test("um sancionado.codigoFormatado sem máscara também é aceito", async () => {
    const item = itemDoCeis();
    (item.sancionado as Item).codigoFormatado = "11222333000181";

    const sancao = await sancaoDe("CEIS", item);

    expect(sancao.numeroProcesso).toBe("123/2026");
  });

  test("sem timeoutMs, cada pedido recebe o seu próprio AbortSignal", async () => {
    const { fetch, inits } = fonte((pagina) => Response.json(pagina === 1 ? [itemDoCeis()] : []));

    await criarConsultaSancoesPortal({ fetch, chave: CHAVE }).buscarSancoes(CNPJ, "CEIS");

    expect(inits).toHaveLength(2);
    expect(inits[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(inits[1]?.signal).toBeInstanceOf(AbortSignal);
    expect(inits[0]?.signal).not.toBe(inits[1]?.signal);
  });
});

describe("Portal da Transparência: paginação", () => {
  test("CA-03: páginas com 15, 3 e 0 itens dão as 18 sanções, na ordem da fonte, e param na página 3", async () => {
    const processos = Array.from({ length: 18 }, (_, i) => `PROCESSO-${i + 1}`);
    const itens = processos.map((numeroProcesso) => ({ ...itemDoCeis(), numeroProcesso }));

    const { sancoes, pedidos } = await buscar("CEIS", [itens.slice(0, 15), itens.slice(15)]);

    expect(sancoes.map((sancao) => sancao.numeroProcesso)).toEqual(processos);
    expect(pedidos.map((pedido) => new URL(pedido.url).searchParams.get("pagina"))).toEqual(["1", "2", "3"]);
  });

  test("com a página 1 vazia, o resultado é [] com um único pedido", async () => {
    const { sancoes, pedidos } = await buscar("CNEP", []);

    expect(sancoes).toEqual([]);
    expect(pedidos).toHaveLength(1);
  });
});

describe("Portal da Transparência: campos ausentes", () => {
  test.each<[string, string | null | undefined]>([
    ['"Sem informação"', "Sem informação"],
    ["vazia", ""],
    ["null", null],
    ["ausente", undefined],
  ])("CA-06: no CEIS, dataFimSancao %s faz dataFim sumir, e valorMulta também fica ausente", async (_, valor) => {
    const item = definir(itemDoCeis(), "dataFimSancao", valor);
    // Garante que o teste não passa à toa: o item do CEIS não tem multa, e o resto é mapeado.
    expect(item).not.toHaveProperty("valorMulta");

    const sancao = await sancaoDe("CEIS", item);

    expect(sancao).not.toHaveProperty("dataFim");
    expect(sancao).not.toHaveProperty("valorMulta");
    expect(sancao.dataInicio).toBe("2026-06-06");
  });

  test('CA-06: a sanção do CNEP com valorMulta "0,00" fica sem valorMulta', async () => {
    const itens = itensDoCnep();
    expect(itens[1]!.valorMulta).toBe("0,00");

    const { sancoes } = await buscar("CNEP", [itens]);

    expect(sancoes).toHaveLength(2);
    expect(sancoes[1]).not.toHaveProperty("valorMulta");
    expect(sancoes[1]!.tipo).toBe("Publicação extraordinária da decisão condenatória");
  });

  test.each<[string, string | null | undefined]>([
    ["null", null],
    ["vazio", ""],
    ["ausente", undefined],
  ])("CA-06: valorMulta %s faz a chave valorMulta sumir", async (_, valor) => {
    const sancao = await sancaoDe("CNEP", definir(multaDoCnep(), "valorMulta", valor));

    expect(sancao).not.toHaveProperty("valorMulta");
    expect(sancao.tipo).toBe("Multa");
  });

  test('dataInicioSancao "Sem informação" faz dataInicio sumir', async () => {
    const sancao = await sancaoDe("CEIS", definir(itemDoCeis(), "dataInicioSancao", "Sem informação"));

    expect(sancao).not.toHaveProperty("dataInicio");
    expect(sancao.dataFim).toBe("2027-12-06");
  });

  test.each<[string, number]>([
    ["3.586.948,03", 3586948.03],
    ["6.000,00", 6000],
    ["9,99", 9.99],
  ])("a multa %s vira %p", async (valor, reais) => {
    const sancao = await sancaoDe("CNEP", definir(multaDoCnep(), "valorMulta", valor));

    expect(sancao.valorMulta).toBe(reais);
  });

  test("uma fundamentação com descricao vazia é descartada", async () => {
    const item = itemDoCeis();
    (item.fundamentacao as Item[])[0]!.descricao = "  ";

    const sancao = await sancaoDe("CEIS", item);

    expect(sancao.fundamentacaoLegal).toEqual(["LEI 8666 - ART. 88, II - ATO ILÍCITO PARA FRUSTRAR A LICITAÇÃO"]);
  });

  test.each<[string, unknown]>([
    ["só com descrições vazias", [{ codigo: "", descricao: "" }, { codigo: null, descricao: null }]],
    ["vazia", []],
    ["null", null],
    ["ausente", undefined],
  ])("fundamentacao %s faz fundamentacaoLegal sumir", async (_, valor) => {
    const sancao = await sancaoDe("CEIS", definir(itemDoCeis(), "fundamentacao", valor));

    expect(sancao).not.toHaveProperty("fundamentacaoLegal");
    expect(sancao.tipo).toBe("Suspensão");
  });

  test("esfera null e siglaUf vazia fazem uf e esfera sumirem, e o nome entra com trim", async () => {
    const item = definir(itemDoCeis(), "orgaoSancionador", {
      nome: "  ÓRGÃO DE EXEMPLO  ",
      siglaUf: "",
      poder: "Executivo",
      esfera: null,
    });

    const sancao = await sancaoDe("CEIS", item);

    expect(sancao.orgaoSancionador).toStrictEqual({ nome: "ÓRGÃO DE EXEMPLO" });
  });

  test.each<[string, unknown]>([
    ["sem nenhum campo preenchido", { nome: " ", siglaUf: "", poder: "Executivo", esfera: null }],
    ["vazio", {}],
    ["null", null],
    ["ausente", undefined],
  ])("órgão sancionador %s faz orgaoSancionador sumir", async (_, valor) => {
    const sancao = await sancaoDe("CEIS", definir(itemDoCeis(), "orgaoSancionador", valor));

    expect(sancao).not.toHaveProperty("orgaoSancionador");
    expect(sancao.tipo).toBe("Suspensão");
  });
});

describe("Portal da Transparência: chave e falhas", () => {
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

  /** Tudo o que foi para o console.error, num texto só. */
  function logado(): string {
    return consoleError.mock.calls
      .flat()
      .map((argumento) => Bun.inspect(argumento))
      .join(" ");
  }

  test.each<[string, string | undefined]>([
    ["ausente", undefined],
    ["vazia", ""],
    ["só com espaços", "   "],
  ])("CA-09: chave %s lança ChaveApiError com o motivo ausente, sem chamar o fetch", async (_, chave) => {
    const { fetch, paginas } = fonte(() => Response.json([]));

    const erro = await falhaDeChave(criarConsultaSancoesPortal({ fetch, chave }).buscarSancoes(CNPJ, "CEIS"));

    expect(erro.motivo).toBe("ausente");
    expect(erro.message).toBe(MENSAGEM_CHAVE_AUSENTE);
    expect(paginas).toHaveLength(0);
  });

  test("CA-10: um 401 lança ChaveApiError com o motivo recusada, e a chave não aparece na mensagem nem no log", async () => {
    const { fetch } = fonte(() => Response.json({ "Erro na API": "Chave de API inválida!" }, { status: 401 }));

    const erro = await falhaDeChave(consultar(fetch));

    expect(erro.motivo).toBe("recusada");
    expect(erro.message).toBe(MENSAGEM_CHAVE_RECUSADA);
    expect(Bun.inspect(erro)).not.toContain(CHAVE);
    // Garante que o teste não passa à toa: a recusa é registrada.
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(logado()).toContain("401");
    expect(logado()).not.toContain(CHAVE);
  });

  test("CA-12: fetch que rejeita com TypeError dá motivo rede", async () => {
    const { fetch } = fonte(() => {
      throw new TypeError("fetch failed");
    });

    const erro = await falhaDaFonte(consultar(fetch));

    expect(erro.motivo).toBe("rede");
    expect(erro.message).toStartWith(INICIO_DA_FALHA);
  });

  test("CA-12: fetch que só termina quando o signal aborta dá motivo tempo_esgotado", async () => {
    const { fetch } = fonte(
      (_pagina, init) =>
        new Promise((_resolver, rejeitar) => {
          const sinal = init?.signal;
          if (!sinal) {
            // Sem signal, o fake ficaria pendurado até o timeout do bun test.
            rejeitar(new Error("o fetch não recebeu signal"));
            return;
          }
          sinal.addEventListener("abort", () => rejeitar(sinal.reason), { once: true });
        }),
    );

    const erro = await falhaDaFonte(consultar(fetch, { timeoutMs: 20 }));

    expect(erro.motivo).toBe("tempo_esgotado");
    expect(erro.message).toStartWith(INICIO_DA_FALHA);
  });

  test.each([500, 503])("CA-12: HTTP %d dá motivo resposta_http", async (status) => {
    const { fetch } = fonte(() => new Response("Service Unavailable", { status }));

    const erro = await falhaDaFonte(consultar(fetch));

    expect(erro.motivo).toBe("resposta_http");
    expect(erro.message).toStartWith(INICIO_DA_FALHA);
  });

  test("CA-12: página 1 com 15 itens e página 2 com 503 dá resposta_http, sem resultado parcial", async () => {
    const { fetch, paginas } = fonte((pagina) =>
      pagina === 1 ? Response.json(quinzeItens()) : new Response("Service Unavailable", { status: 503 }),
    );

    const erro = await falhaDaFonte(consultar(fetch));

    expect(erro.motivo).toBe("resposta_http");
    expect(erro.message).toStartWith(INICIO_DA_FALHA);
    expect(paginas).toEqual([1, 2]);
  });

  test.each<[number, MotivoFalhaFonte]>([
    [429, "limite_requisicoes"],
    [400, "resposta_http"],
    [403, "resposta_http"],
  ])("HTTP %d dá motivo %s", async (status, motivo) => {
    const { fetch } = fonte(() => Response.json({ "Erro na API": "erro" }, { status }));

    expect((await falhaDaFonte(consultar(fetch))).motivo).toBe(motivo);
  });

  test.each<[string, () => Response]>([
    ["corpo que não é JSON", () => new Response("<html>Bad Gateway</html>")],
    ["um objeto em vez de array", () => Response.json({ "Erro na API": "erro" })],
  ])("200 com %s dá resposta_invalida", async (_, resposta) => {
    const { fetch } = fonte(resposta);

    expect((await falhaDaFonte(consultar(fetch))).motivo).toBe("resposta_invalida");
  });

  test.each<[string, string]>([
    ["dataFimSancao", "2026-12-06"],
    ["dataFimSancao", "31/12/26"],
    ["dataInicioSancao", "2026-12-06"],
  ])("%s %p, em formato desconhecido, dá resposta_invalida", async (campo, valor) => {
    const { fetch } = fonte((pagina) => Response.json(pagina === 1 ? [definir(itemDoCeis(), campo, valor)] : []));

    expect((await falhaDaFonte(consultar(fetch))).motivo).toBe("resposta_invalida");
  });

  test.each(["abc", "1,5"])("a multa %p, em formato desconhecido, dá resposta_invalida", async (valor) => {
    const { fetch } = fonte((pagina) =>
      Response.json(pagina === 1 ? [definir(multaDoCnep(), "valorMulta", valor)] : []),
    );

    expect((await falhaDaFonte(consultar(fetch, { cadastro: "CNEP" }))).motivo).toBe("resposta_invalida");
  });

  test("uma sanção de outro CNPJ dá resposta_invalida", async () => {
    const itens = itensDoCeis();
    (itens[0]!.sancionado as Item).codigoFormatado = "11.444.777/0001-61";
    const { fetch } = fonte((pagina) => Response.json(pagina === 1 ? itens : []));

    expect((await falhaDaFonte(consultar(fetch))).motivo).toBe("resposta_invalida");
  });

  test("uma fonte que sempre devolve 15 itens dá resposta_invalida depois de exatamente 50 pedidos", async () => {
    const { fetch, paginas } = fonte(() => Response.json(quinzeItens()));

    const erro = await falhaDaFonte(consultar(fetch));

    expect(erro.motivo).toBe("resposta_invalida");
    expect(paginas).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });

  // O segredo vai no corpo, para provar que nada do corpo chega ao log.
  const SEGREDO = "SEGREDO_DO_CORPO";

  test.each<[string, Cadastro, (pagina: number) => Response, number, MotivoFalhaFonte, RegExp]>([
    [
      "HTTP 503 na página 2",
      "CNEP",
      (pagina) =>
        pagina === 1 ? Response.json(quinzeItens()) : new Response(`${SEGREDO} detalhes internos`, { status: 503 }),
      2,
      "resposta_http",
      /\b503\b/,
    ],
    ["200 que não é JSON", "CEIS", () => new Response(`${SEGREDO} não é JSON`), 1, "resposta_invalida", /\b200\b/],
    [
      "200 fora do schema",
      "CEIS",
      () => Response.json([{ ...itemDoCeis(), tipoSancao: SEGREDO }]),
      1,
      "resposta_invalida",
      /\b200\b/,
    ],
    [
      "data em formato desconhecido",
      "CEIS",
      () => Response.json([definir(itemDoCeis(), "dataFimSancao", SEGREDO)]),
      1,
      "resposta_invalida",
      /\b200\b/,
    ],
    [
      "multa em formato desconhecido",
      "CNEP",
      () => Response.json([definir(multaDoCnep(), "valorMulta", SEGREDO)]),
      1,
      "resposta_invalida",
      /\b200\b/,
    ],
    [
      "sanção de outro CNPJ",
      "CEIS",
      () => Response.json([{ ...itemDoCeis(), sancionado: { codigoFormatado: SEGREDO } }]),
      1,
      "resposta_invalida",
      /\b200\b/,
    ],
  ])(
    "numa falha (%s), o console.error recebe uma linha com cadastro, página, motivo e status, sem o corpo",
    async (_, cadastro, responder, pagina, motivo, status) => {
      const { fetch } = fonte(responder);

      await falhaDaFonte(consultar(fetch, { cadastro }));

      expect(consoleError).toHaveBeenCalledTimes(1);
      const log = logado();
      expect(log).toContain(cadastro);
      expect(log).toContain("11222333000181");
      expect(log).toContain(`página ${pagina}`);
      expect(log).toContain(motivo);
      expect(log).toMatch(status);
      expect(log).not.toContain(SEGREDO);
      expect(log).not.toContain(CHAVE);
    },
  );
});
