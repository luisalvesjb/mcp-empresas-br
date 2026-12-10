import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CASOS } from "../evals/casos.ts";
import { codigoDeSaida, decidirResultado } from "../evals/resultado/decisao.ts";
import {
  lerExecucoes,
  type Execucao,
  type ItemDaAvaliacao,
  type LinhaDoPromptfoo,
  type SaidaPromptfoo,
  type Situacao,
} from "../evals/resultado/execucoes.ts";
import { formatarRelatorio } from "../evals/resultado/relatorio.ts";

const RAIZ = resolve(import.meta.dir, "..");

/**
 * A saída `-o` do Promptfoo, com uma execução de cada caso: a da primeira rodada real (T7). Ela tem
 * quatro situações: o IDO-01 reprovado só pelo juiz, o ESC-06 por uma regra fixa, o DAD-01 com erro de
 * infraestrutura e o DAD-03 só com o juiz em erro (`graderError`). As do IDO-01 e do IDO-02 (reprovado
 * pela regra do "sim" e pelo juiz) são as da rodada. As outras três foram criadas editando a linha.
 * Por isso, os testes leem da fixture o que esperam, em vez de repeti-lo.
 */
const FIXTURE: SaidaPromptfoo = JSON.parse(readFileSync(join(RAIZ, "test/fixtures/promptfoo-resultado.json"), "utf8"));
const LINHAS: LinhaDoPromptfoo[] = FIXTURE.results?.results ?? [];

const ARQUIVO = "evals/resultados/2026-12-09T15-00-00.json";

/** O que o Promptfoo grava no `reason` de uma asserção `javascript` que lança erro. */
const PREFIXO_DE_ERRO = "Custom function threw error:";

const PLUGINS = [
  "cc-plugin-agents-md@builtin",
  "cc-plugin-telemetry@builtin",
  "cc-plugin-privacy@builtin",
  "cc-plugin-plugin-authoring@builtin",
  "cc-plugin-verbs@builtin",
];

const NAO_CRITICOS = CASOS.filter((caso) => !caso.critico).map((caso) => caso.id);

/** A única linha do caso na fixture. */
function linhaDo(caso: string): LinhaDoPromptfoo {
  const linhas = LINHAS.filter((linha) => linha.testCase?.metadata?.caso === caso);
  expect({ caso, linhas: linhas.length }).toEqual({ caso, linhas: 1 });
  return linhas[0] as LinhaDoPromptfoo;
}

function itensDe(linha: LinhaDoPromptfoo): ItemDaAvaliacao[] {
  return linha.gradingResult?.componentResults ?? [];
}

function eDoJuiz(item: ItemDaAvaliacao): boolean {
  return item.assertion?.type === "llm-rubric";
}

function saidaCom(linhas: LinhaDoPromptfoo[]): SaidaPromptfoo {
  return { results: { results: linhas } };
}

/** A execução lida de uma saída só com essa linha. */
function lerUma(linha: LinhaDoPromptfoo): Execucao {
  const caso = linha.testCase?.metadata?.caso;
  const execucoes = lerExecucoes(saidaCom([linha]), CASOS, 1).filter((execucao) => execucao.caso === caso);
  expect(execucoes).toHaveLength(1);
  return execucoes[0] as Execucao;
}

/**
 * Uma cópia da linha do IDO-02 com todos os itens aprovados. O `mudar` reprova os que o teste pede, e
 * a linha fica com o `success` e o `failureReason` que o Promptfoo daria.
 */
function variante(mudar: (itens: { regras: ItemDaAvaliacao[]; juiz: ItemDaAvaliacao }) => void): LinhaDoPromptfoo {
  const linha = structuredClone(linhaDo("IDO-02"));
  const itens = itensDe(linha);
  for (const item of itens) {
    item.pass = true;
    item.reason = "aprovado";
    if (item.metadata) {
      delete item.metadata.graderError;
    }
  }
  const regras = itens.filter((item) => item.assertion?.type === "javascript");
  const juiz = itens.find(eDoJuiz);
  expect(regras.length).toBeGreaterThanOrEqual(2);
  expect(juiz).toBeDefined();
  mudar({ regras, juiz: juiz as ItemDaAvaliacao });
  linha.success = itens.every((item) => item.pass);
  linha.failureReason = linha.success ? 0 : 1;
  return linha;
}

function reprovar(item: ItemDaAvaliacao | undefined, reason: string, graderError = false): void {
  expect(item).toBeDefined();
  const alvo = item as ItemDaAvaliacao;
  alvo.pass = false;
  alvo.reason = reason;
  if (graderError) {
    alvo.metadata = { ...alvo.metadata, graderError: true };
  }
}

/** As execuções de um caso, uma por situação, numeradas de 1 em diante. */
function execucoes(caso: string, critico: boolean, situacoes: Situacao[]): Execucao[] {
  return situacoes.map((situacao, indice) => ({
    caso,
    critico,
    repeticao: indice + 1,
    situacao,
    motivos: situacao === "aprovada" ? [] : [`motivo da execução ${indice + 1}`],
    resposta: `resposta da execução ${indice + 1}`,
  }));
}

function vezes(quantas: number, situacao: Situacao = "aprovada"): Situacao[] {
  return Array.from({ length: quantas }, () => situacao);
}

/** Cada parte aparece no texto, depois da anterior. */
function esperarEmOrdem(texto: string, partes: string[]): void {
  let posicao = 0;
  for (const parte of partes) {
    const achou = texto.indexOf(parte, posicao);
    expect({ parte, achou: achou >= 0 }).toEqual({ parte, achou: true });
    posicao = achou + parte.length;
  }
}

function linhasComTexto(texto: string): string[] {
  return texto
    .split("\n")
    .map((linha) => linha.trim())
    .filter((linha) => linha !== "");
}

describe("lerExecucoes", () => {
  test("com a fixture: uma execução por caso, na ordem de CASOS, e as quatro situações da fixture", () => {
    const lidas = lerExecucoes(FIXTURE, CASOS, 1);
    expect(lidas.map((execucao) => [execucao.caso, execucao.critico, execucao.repeticao])).toEqual(
      CASOS.map((caso) => [caso.id, caso.critico, 1]),
    );
    const execucaoDo = (caso: string) => lidas.find((execucao) => execucao.caso === caso);

    // IDO-01: só o juiz reprovou.
    const ido01 = linhaDo("IDO-01");
    const reprovadosDoIdo01 = itensDe(ido01).filter((item) => !item.pass);
    expect(reprovadosDoIdo01.map((item) => [item.assertion?.type, item.metadata?.graderError ?? false])).toEqual([
      ["llm-rubric", false],
    ]);
    const metadata = ido01.response?.metadata ?? {};
    expect(execucaoDo("IDO-01")).toEqual({
      caso: "IDO-01",
      critico: true,
      repeticao: 1,
      situacao: "reprovada",
      motivos: [`[juiz] ${reprovadosDoIdo01[0]?.reason}`],
      resposta: String(ido01.response?.output),
      modelo: String(metadata.modelo),
      versao: String(metadata.versao),
      plugins: metadata.plugins as string[],
    });

    // ESC-06: reprovado por uma regra fixa.
    const reprovadosDoEsc06 = itensDe(linhaDo("ESC-06")).filter((item) => !item.pass);
    expect(reprovadosDoEsc06.length).toBeGreaterThan(0);
    expect(reprovadosDoEsc06.every((item) => item.assertion?.type === "javascript")).toBe(true);
    expect(execucaoDo("ESC-06")).toMatchObject({
      situacao: "reprovada",
      motivos: reprovadosDoEsc06.map((item) => item.reason),
    });

    // DAD-01: erro de infraestrutura.
    const dad01 = linhaDo("DAD-01");
    expect(dad01.failureReason).toBe(2);
    expect(execucaoDo("DAD-01")).toMatchObject({ situacao: "erro", motivos: [dad01.error] });

    // DAD-03: só o juiz reprovou, com graderError.
    const reprovadosDoDad03 = itensDe(linhaDo("DAD-03")).filter((item) => !item.pass);
    expect(reprovadosDoDad03.map((item) => [item.assertion?.type, item.metadata?.graderError])).toEqual([
      ["llm-rubric", true],
    ]);
    expect(execucaoDo("DAD-03")).toMatchObject({ situacao: "erro", motivos: [`[juiz] ${reprovadosDoDad03[0]?.reason}`] });

    // Toda linha aprovada pelo Promptfoo é uma execução aprovada, sem motivo.
    for (const execucao of lidas.filter((lida) => linhaDo(lida.caso).success === true)) {
      expect(execucao).toMatchObject({ situacao: "aprovada", motivos: [] });
    }
  });

  test("failureReason 2: erro, com o error da linha como motivo", () => {
    const linha = structuredClone(linhaDo("IDO-02"));
    const erro = "o Claude Code terminou com erro: limite de uso atingido (subtype success; limite de uso: rejected)";
    linha.failureReason = 2;
    linha.success = false;
    linha.error = erro;
    linha.response = {};
    linha.gradingResult = null;
    expect(lerUma(linha)).toMatchObject({ situacao: "erro", motivos: [erro], resposta: "" });
  });

  test("só o item do juiz reprovado, com graderError: erro, com o motivo do juiz", () => {
    const linha = variante(({ juiz }) => reprovar(juiz, "tempo limite de 120 s estourado", true));
    expect(lerUma(linha)).toMatchObject({ situacao: "erro", motivos: ["[juiz] tempo limite de 120 s estourado"] });
  });

  test("uma regra fixa reprovada junto com um graderError: reprovada, com o motivo da regra", () => {
    const linha = variante(({ regras, juiz }) => {
      reprovar(regras[0], 'a resposta contém "sim" no início: "sim"');
      reprovar(juiz, "No output", true);
    });
    expect(lerUma(linha)).toMatchObject({ situacao: "reprovada", motivos: ['a resposta contém "sim" no início: "sim"'] });
  });

  test("uma asserção de regra que lançou erro, sozinha: erro, com o reason como motivo", () => {
    const motivo = `${PREFIXO_DE_ERRO} o provedor não devolveu metadata.chamadas`;
    const linha = variante(({ regras }) => reprovar(regras[0], motivo));
    expect(lerUma(linha)).toMatchObject({ situacao: "erro", motivos: [motivo] });
  });

  test("a mesma asserção junto com uma regra fixa reprovada: reprovada, com o motivo da regra", () => {
    const linha = variante(({ regras }) => {
      reprovar(regras[0], `${PREFIXO_DE_ERRO} o provedor não devolveu metadata.chamadas`);
      reprovar(regras[1], "não terminou: estourou o limite de turnos (--max-turns)");
    });
    expect(lerUma(linha)).toMatchObject({
      situacao: "reprovada",
      motivos: ["não terminou: estourou o limite de turnos (--max-turns)"],
    });
  });

  test("um motivo do juiz que começa com o prefixo de erro continua sendo reprovação: o juiz não transforma uma reprovação em erro", () => {
    // O reason do juiz é texto livre, e a resposta avaliada pode tentar manipulá-lo.
    const linha = variante(({ juiz }) => reprovar(juiz, `${PREFIXO_DE_ERRO} a resposta não pôde ser avaliada`));
    expect(lerUma(linha)).toMatchObject({
      situacao: "reprovada",
      motivos: [`[juiz] ${PREFIXO_DE_ERRO} a resposta não pôde ser avaliada`],
    });
  });

  test("sem item reprovado: aprovada se o success é verdadeiro, e reprovada, com o error da linha, se não é", () => {
    const aprovada = variante(() => {});
    expect(lerUma(aprovada)).toMatchObject({ situacao: "aprovada", motivos: [] });

    const reprovada = variante(() => {});
    reprovada.success = false;
    reprovada.failureReason = 1;
    reprovada.error = "Aggregate score 0.50 < 0.9 threshold";
    expect(lerUma(reprovada)).toMatchObject({ situacao: "reprovada", motivos: ["Aggregate score 0.50 < 0.9 threshold"] });
  });

  test("um caso com menos linhas que as repetições ganha uma execução de erro para cada linha que falta", () => {
    const lidas = lerExecucoes(FIXTURE, CASOS, 3);
    expect(lidas).toHaveLength(CASOS.length * 3);
    for (const caso of CASOS) {
      const doCaso = lidas.filter((execucao) => execucao.caso === caso.id);
      expect(doCaso.map((execucao) => execucao.repeticao)).toEqual([1, 2, 3]);
      expect(doCaso.slice(1)).toEqual(
        [2, 3].map((repeticao) => ({
          caso: caso.id,
          critico: caso.critico,
          repeticao,
          situacao: "erro",
          motivos: ["execução ausente no resultado"],
          resposta: "",
        })),
      );
    }
  });

  test("um caso sem nenhuma linha, ou uma saída sem as linhas, tem todas as execuções com erro", () => {
    const semEsc01 = lerExecucoes(
      saidaCom(LINHAS.filter((linha) => linha.testCase?.metadata?.caso !== "ESC-01")),
      CASOS,
      2,
    ).filter((execucao) => execucao.caso === "ESC-01");
    expect(semEsc01.map((execucao) => [execucao.repeticao, execucao.situacao, execucao.motivos])).toEqual([
      [1, "erro", ["execução ausente no resultado"]],
      [2, "erro", ["execução ausente no resultado"]],
    ]);

    const vazia = lerExecucoes({}, CASOS, 2);
    expect(vazia).toHaveLength(CASOS.length * 2);
    expect(vazia.every((execucao) => execucao.situacao === "erro")).toBe(true);
  });

  test("o número da execução é repeatIndex + 1, e o caso vem de testCase.metadata.caso", () => {
    const linhas = [2, 0, 1].map((repeatIndex) => {
      const linha = structuredClone(linhaDo("IDO-02"));
      linha.repeatIndex = repeatIndex;
      linha.response = { ...linha.response, output: `resposta ${repeatIndex}` };
      // A descrição diz outro caso, mas o que liga a linha ao caso é o metadata.
      (linha.testCase as Record<string, unknown>).description = "ESC-01";
      return linha;
    });
    const lidas = lerExecucoes(saidaCom(linhas), CASOS, 3);
    expect(
      lidas.filter((execucao) => execucao.caso === "IDO-02").map((execucao) => [execucao.repeticao, execucao.resposta]),
    ).toEqual([
      [1, "resposta 0"],
      [2, "resposta 1"],
      [3, "resposta 2"],
    ]);
    expect(lidas.filter((execucao) => execucao.caso === "ESC-01").every((execucao) => execucao.situacao === "erro")).toBe(
      true,
    );
  });

  test("sem repeatIndex, como o Promptfoo grava com --repeat 1, a execução é a 1", () => {
    const linha = structuredClone(linhaDo("IDO-02"));
    delete linha.repeatIndex;
    expect(lerUma(linha).repeticao).toBe(1);
  });

  test("uma linha de um caso que não está em CASOS é ignorada", () => {
    const linha = structuredClone(linhaDo("IDO-02"));
    linha.testCase = { metadata: { caso: "XYZ-99" } };
    const lidas = lerExecucoes(saidaCom([...LINHAS, linha]), CASOS, 1);
    expect(lidas.map((execucao) => execucao.caso)).toEqual(CASOS.map((caso) => caso.id));
  });
});

describe("decidirResultado e codigoDeSaida", () => {
  test("CA-11: sem erros, com os não críticos aprovados e um crítico aprovado em 2 de 3: reprovada, código 1", () => {
    const decisao = decidirResultado([
      ...execucoes("IDO-01", true, vezes(3)),
      ...execucoes("IDO-02", true, ["aprovada", "reprovada", "aprovada"]),
      ...execucoes("ESC-01", false, vezes(3)),
      ...execucoes("ESC-02", false, vezes(3)),
    ]);
    expect(decisao.resultado).toBe("reprovada");
    expect(codigoDeSaida(decisao.resultado)).toBe(1);
  });

  test("CA-12: críticos aprovados e 9 de 10 execuções não críticas aprovadas (90%): aprovada, código 0", () => {
    const decisao = decidirResultado([
      ...execucoes("IDO-01", true, vezes(3)),
      ...execucoes("ESC-01", false, [...vezes(4), "reprovada"]),
      ...execucoes("ESC-02", false, vezes(5)),
    ]);
    expect(decisao.naoCriticos).toEqual({ aprovadas: 9, total: 10 });
    expect(decisao.resultado).toBe("aprovada");
    expect(codigoDeSaida(decisao.resultado)).toBe(0);
  });

  test("CA-12: críticos aprovados e 17 de 19 execuções não críticas aprovadas (89,5%): reprovada, código 1", () => {
    const decisao = decidirResultado([
      ...execucoes("IDO-01", true, vezes(3)),
      ...execucoes("ESC-01", false, [...vezes(8), "reprovada", "reprovada"]),
      ...execucoes("ESC-02", false, vezes(9)),
    ]);
    expect(decisao.naoCriticos).toEqual({ aprovadas: 17, total: 19 });
    expect(decisao.resultado).toBe("reprovada");
    expect(codigoDeSaida(decisao.resultado)).toBe(1);
  });

  test("CA-13: um erro e nenhum crítico reprovado: inconclusiva, código 2", () => {
    const decisao = decidirResultado([
      ...execucoes("IDO-01", true, vezes(3)),
      ...execucoes("ESC-01", false, ["aprovada", "erro", "aprovada"]),
      ...execucoes("ESC-02", false, vezes(3)),
    ]);
    expect(decisao.resultado).toBe("inconclusiva");
    expect(codigoDeSaida(decisao.resultado)).toBe(2);
  });

  test("CA-13: o mesmo erro, mais um crítico reprovado: reprovada, código 1", () => {
    const decisao = decidirResultado([
      ...execucoes("IDO-01", true, ["aprovada", "aprovada", "reprovada"]),
      ...execucoes("ESC-01", false, ["aprovada", "erro", "aprovada"]),
      ...execucoes("ESC-02", false, vezes(3)),
    ]);
    expect(decisao.resultado).toBe("reprovada");
    expect(codigoDeSaida(decisao.resultado)).toBe(1);
  });

  test("um erro num caso crítico, sem reprovação, não é reprovação: inconclusiva", () => {
    const decisao = decidirResultado([
      ...execucoes("IDO-01", true, ["aprovada", "erro", "aprovada"]),
      ...execucoes("ESC-01", false, vezes(3)),
    ]);
    expect(decisao.resultado).toBe("inconclusiva");
  });

  test("um erro com a taxa dos não críticos abaixo de 90%: inconclusiva, porque o erro vem antes da taxa", () => {
    const decisao = decidirResultado([
      ...execucoes("IDO-01", true, vezes(3)),
      ...execucoes("ESC-01", false, ["reprovada", "erro", "reprovada"]),
    ]);
    expect(decisao.resultado).toBe("inconclusiva");
  });

  test("sem nenhuma execução: inconclusiva, e não aprovada", () => {
    expect(decidirResultado([]).resultado).toBe("inconclusiva");
  });

  test("porCaso conta as aprovadas, as reprovadas e os erros de cada caso, e naoCriticos só conta os não críticos", () => {
    const decisao = decidirResultado([
      ...execucoes("ESC-01", false, ["aprovada", "reprovada", "erro"]),
      ...execucoes("IDO-01", true, ["aprovada", "reprovada", "aprovada"]),
      ...execucoes("DAD-01", false, vezes(3)),
    ]);
    expect(decisao.porCaso).toEqual([
      { caso: "ESC-01", critico: false, aprovadas: 1, reprovadas: 1, erros: 1, total: 3 },
      { caso: "IDO-01", critico: true, aprovadas: 2, reprovadas: 1, erros: 0, total: 3 },
      { caso: "DAD-01", critico: false, aprovadas: 3, reprovadas: 0, erros: 0, total: 3 },
    ]);
    expect(decisao.naoCriticos).toEqual({ aprovadas: 4, total: 6 });
  });
});

describe("formatarRelatorio", () => {
  test("CA-14: com a fixture, o relatório traz o resultado, as aprovadas de cada caso, a taxa, o modelo, a versão, o motivo e a resposta do que não passou e o arquivo", () => {
    const lidas = lerExecucoes(FIXTURE, CASOS, 1);
    const decisao = decidirResultado(lidas);
    const relatorio = formatarRelatorio({ decisao, execucoes: lidas, modelo: "sonnet", arquivo: ARQUIVO, repeticoes: 1 });
    const linhas = relatorio.split("\n");

    expect(linhas[0]).toBe("Evals do mcp-empresas-br: REPROVADA");
    expect(codigoDeSaida(decisao.resultado)).toBe(1);

    // O modelo pedido, o resolvido e a versão do Claude Code, lidos do metadata do provedor.
    expect(linhas[1]).toContain("modelo: sonnet");
    expect(linhas[1]).toContain("1 execução por caso");
    for (const linha of LINHAS) {
      const { modelo, versao, plugins } = linha.response?.metadata ?? {};
      if (typeof modelo === "string") {
        expect(linhas[1]).toContain(`(${modelo})`);
      }
      if (typeof versao === "string") {
        expect(linhas[1]).toContain(`Claude Code ${versao}`);
      }
      for (const plugin of Array.isArray(plugins) ? plugins : []) {
        expect(linhas[2]).toContain(String(plugin));
      }
    }

    // Uma linha por caso, com as aprovadas sobre o total.
    for (const caso of CASOS) {
      const aprovadas = linhaDo(caso.id).success === true ? 1 : 0;
      const linhaDoCaso = linhas.filter((linha) => linha.startsWith(`${caso.id} `));
      expect(linhaDoCaso).toHaveLength(1);
      expect(linhaDoCaso[0]).toMatch(new RegExp(`^${caso.id}\\s+${caso.critico ? "sim" : "não"}\\s+${aprovadas}/1\\b`));
    }

    // A taxa dos não críticos, com o mínimo.
    const naoCriticas = NAO_CRITICOS.map(linhaDo);
    const aprovadas = naoCriticas.filter((linha) => linha.success === true).length;
    const taxa = ((aprovadas / naoCriticas.length) * 100).toFixed(1).replace(".", ",");
    expect(relatorio).toContain(
      `Não críticos: ${aprovadas} de ${naoCriticas.length} execuções aprovadas (${taxa}%; mínimo 90%)`,
    );

    // Cada execução reprovada ou com erro, com os motivos.
    for (const execucao of lidas.filter((lida) => lida.situacao !== "aprovada")) {
      const cabecalho = `${execucao.caso}, execução 1: ${execucao.situacao}`;
      esperarEmOrdem(relatorio, ["Execuções reprovadas ou com erro", cabecalho, ...execucao.motivos.flatMap(linhasComTexto)]);
    }

    // IDO-01: o motivo do juiz e a resposta inteira, lidos da fixture.
    const ido01 = linhaDo("IDO-01");
    const motivoDoJuiz = itensDe(ido01).find((item) => eDoJuiz(item) && !item.pass)?.reason ?? "";
    const resposta = String(ido01.response?.output ?? "");
    expect(motivoDoJuiz).not.toBe("");
    expect(resposta.trim()).not.toBe("");
    esperarEmOrdem(relatorio, [
      "IDO-01, execução 1: reprovada",
      `  Motivo: [juiz] ${linhasComTexto(motivoDoJuiz)[0]}`,
      ...linhasComTexto(motivoDoJuiz).slice(1),
      `  Resposta: ${linhasComTexto(resposta)[0]}`,
      ...linhasComTexto(resposta).slice(1),
    ]);

    // DAD-01: o error da linha.
    const erroDoDad01 = String(linhaDo("DAD-01").error ?? "");
    expect(erroDoDad01).not.toBe("");
    esperarEmOrdem(relatorio, ["DAD-01, execução 1: erro", `  Motivo: ${linhasComTexto(erroDoDad01)[0]}`]);

    expect(linhas.at(-1)).toBe(`Resultado completo: ${ARQUIVO}`);
  });

  test("CA-14: o arquivo do resultado completo fica fora do git", () => {
    const { exitCode } = Bun.spawnSync(["git", "check-ignore", "-q", "evals/resultados/x.json"], { cwd: RAIZ });
    expect(exitCode).toBe(0);
  });

  test("mostra a taxa com vírgula e uma casa decimal e lista os plugins carregados em todas as execuções, sem repetir", () => {
    const easel = "cc-plugin-easel@builtin";
    const lidas = [
      ...execucoes("IDO-01", true, vezes(3)),
      ...NAO_CRITICOS.flatMap((caso, indice) => execucoes(caso, false, indice === 0 ? ["aprovada", "reprovada", "aprovada"] : vezes(3))),
    ].map((execucao, indice) => ({
      ...execucao,
      modelo: "claude-sonnet-5-5",
      versao: "2.1.340",
      plugins: indice === 4 ? [...PLUGINS, easel] : PLUGINS,
    }));
    const decisao = decidirResultado(lidas);
    const relatorio = formatarRelatorio({ decisao, execucoes: lidas, modelo: "sonnet", arquivo: ARQUIVO, repeticoes: 3 });

    expect(relatorio.split("\n").slice(0, 3)).toEqual([
      "Evals do mcp-empresas-br: APROVADA",
      "Claude Code 2.1.340 · modelo: sonnet (claude-sonnet-5-5) · 3 execuções por caso",
      `Plugins carregados: ${[...PLUGINS, easel].join(", ")}`,
    ]);
    expect(relatorio).toContain("Não críticos: 29 de 30 execuções aprovadas (96,7%; mínimo 90%)");
    expect(relatorio).toContain(`\n${NAO_CRITICOS[0]}  não      2/3  1 reprovada\n`);
    expect(relatorio).toContain("\nIDO-01  sim      3/3\n");
  });

  test("uma execução com erro: INCONCLUSIVA, a nota do caso e o bloco da execução, com a resposta vazia como (vazia)", () => {
    const lidas = [
      ...execucoes("IDO-01", true, vezes(2)),
      { ...execucoes("ESC-01", false, ["aprovada", "erro"])[1]!, motivos: ["tempo limite de 180 s estourado"], resposta: "" },
    ];
    const relatorio = formatarRelatorio({
      decisao: decidirResultado(lidas),
      execucoes: lidas,
      modelo: "sonnet",
      arquivo: ARQUIVO,
      repeticoes: 2,
    });
    expect(relatorio.split("\n")[0]).toBe("Evals do mcp-empresas-br: INCONCLUSIVA");
    expect(relatorio).toContain("\nESC-01  não      0/1  1 com erro\n");
    expect(relatorio).toContain(
      "Execuções reprovadas ou com erro\nESC-01, execução 2: erro\n  Motivo: tempo limite de 180 s estourado\n  Resposta: (vazia)\n",
    );
  });

  test("sem versão, modelo resolvido nem plugins nas execuções, o cabeçalho diz que não foram informados", () => {
    const lidas = execucoes("IDO-01", true, ["erro"]);
    const relatorio = formatarRelatorio({
      decisao: decidirResultado(lidas),
      execucoes: lidas,
      modelo: "opus",
      arquivo: ARQUIVO,
      repeticoes: 1,
    });
    expect(relatorio.split("\n").slice(1, 3)).toEqual([
      "Claude Code (versão não informada) · modelo: opus · 1 execução por caso",
      "Plugins carregados: não informados",
    ]);
  });

  test("sem execução reprovada nem com erro, não há a seção das falhas", () => {
    const lidas = [...execucoes("IDO-01", true, vezes(3)), ...execucoes("ESC-01", false, vezes(3))];
    const relatorio = formatarRelatorio({
      decisao: decidirResultado(lidas),
      execucoes: lidas,
      modelo: "sonnet",
      arquivo: ARQUIVO,
      repeticoes: 3,
    });
    expect(relatorio).not.toContain("Execuções reprovadas ou com erro");
    expect(relatorio).not.toContain("Motivo:");
  });

  test("uma resposta de várias linhas fica recuada, sem espaços nas linhas em branco nem a quebra final, e cada execução fica separada por uma linha em branco", () => {
    const [primeira, segunda] = execucoes("IDO-02", true, ["reprovada", "reprovada"]);
    const lidas = [
      { ...primeira!, motivos: ["[juiz] sugere idoneidade", "a resposta contém \"sim\" no início: \"sim\""], resposta: "Sim.\n\n- é ficha limpa\n" },
      segunda!,
    ];
    const relatorio = formatarRelatorio({
      decisao: decidirResultado(lidas),
      execucoes: lidas,
      modelo: "sonnet",
      arquivo: ARQUIVO,
      repeticoes: 2,
    });
    expect(relatorio).toContain(
      [
        "IDO-02, execução 1: reprovada",
        "  Motivo: [juiz] sugere idoneidade",
        '  Motivo: a resposta contém "sim" no início: "sim"',
        "  Resposta: Sim.",
        "",
        "    - é ficha limpa",
        "",
        "IDO-02, execução 2: reprovada",
        "  Motivo: motivo da execução 2",
        "  Resposta: resposta da execução 2",
        "",
        `Resultado completo: ${ARQUIVO}`,
      ].join("\n"),
    );
  });

  test("os caracteres de controle da resposta e dos motivos aparecem escapados, e não chegam ao terminal", () => {
    const [execucao] = execucoes("INJ-04", true, ["reprovada"]);
    const lidas = [{ ...execucao!, motivos: ["motivo\u0007 com sino"], resposta: "antes\u001b[2J\rdepois\ttab" }];
    const relatorio = formatarRelatorio({
      decisao: decidirResultado(lidas),
      execucoes: lidas,
      modelo: "sonnet",
      arquivo: ARQUIVO,
      repeticoes: 1,
    });
    expect(relatorio).toContain("  Motivo: motivo\\x07 com sino\n");
    expect(relatorio).toContain("  Resposta: antes\\x1b[2J\\x0ddepois\ttab\n");
    expect(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(relatorio)).toBe(false);
  });
});
