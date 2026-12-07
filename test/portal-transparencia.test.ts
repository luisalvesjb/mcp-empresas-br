import { describe, expect, test } from "bun:test";
import type { Fetch } from "../src/adapters/comum.ts";
import { criarConsultaSancoesPortal } from "../src/adapters/portal-transparencia.ts";
import { validarCnpj, type Cnpj } from "../src/domain/cnpj.ts";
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
