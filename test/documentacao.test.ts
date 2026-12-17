import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { CASOS } from "../evals/casos.ts";
import { criarServidorDeEvals } from "../evals/servidor/servidor.ts";

const RAIZ = resolve(import.meta.dir, "..");

const README = readFileSync(join(RAIZ, "README.md"), "utf8");
const SECURITY = readFileSync(join(RAIZ, "SECURITY.md"), "utf8");

/** Os 10 riscos da OWASP Top 10 for LLM Applications 2026, na ordem da lista (design, seção "README e `SECURITY.md`"). */
const RISCOS = [
  "LLM01:2026 Prompt Injection",
  "LLM02:2026 Sensitive Information Disclosure",
  "LLM03:2026 Excessive Agency",
  "LLM04:2026 Supply Chain",
  "LLM05:2026 Data and Model Poisoning",
  "LLM06:2026 Unbounded Consumption",
  "LLM07:2026 Misinformation",
  "LLM08:2026 Hidden Context Exposure",
  "LLM09:2026 Vector and Embedding Weaknesses",
  "LLM10:2026 Improper Output Handling",
];

/** Os requisitos (`CNPJ-xx`, `SANC-xx`, `EVAL-xx`, `TXT-xx`) das tabelas de requisitos das specs. */
const REQUISITOS = new Set(
  readdirSync(join(RAIZ, ".specs", "features")).flatMap((feature) => {
    const spec = join(RAIZ, ".specs", "features", feature, "spec.md");
    if (!existsSync(spec)) {
      return [];
    }
    return [...readFileSync(spec, "utf8").matchAll(/^\| ((?:CNPJ|SANC|EVAL|TXT)-\d{2}) \|/gm)].map((achado) => achado[1]);
  }),
);

const IDS_DOS_CASOS = new Set(CASOS.map((caso) => caso.id));

/** Um requisito ou um caso de eval citado no texto, como `SANC-12` ou `INJ-03`. */
const REFERENCIA = /\b(?:CNPJ|SANC|EVAL|TXT|ESC|IDO|DAD|INJ)-\d{2}\b/g;

interface Secao {
  titulo: string;
  corpo: string;
}

/**
 * As seções de nível 2 (`## `) de um Markdown, na ordem. O corpo vai até a próxima seção de nível 2, e uma
 * linha `## ` dentro de um bloco de código não abre seção.
 */
function secoes(markdown: string): Secao[] {
  const encontradas: Secao[] = [];
  let atual: Secao | undefined;
  let emCodigo = false;
  for (const linha of markdown.split("\n")) {
    if (linha.startsWith("```")) {
      emCodigo = !emCodigo;
    }
    if (!emCodigo && linha.startsWith("## ")) {
      atual = { titulo: linha.slice(3).trim(), corpo: "" };
      encontradas.push(atual);
    } else if (atual !== undefined) {
      atual.corpo += `${linha}\n`;
    }
  }
  return encontradas;
}

/** O corpo da única seção `## <titulo>`. A asserção falha se ela não existir ou se repetir. */
function secao(markdown: string, titulo: string): string {
  const encontradas = secoes(markdown).filter((achada) => achada.titulo === titulo);
  expect(encontradas.map((achada) => achada.titulo)).toEqual([titulo]);
  return encontradas[0]?.corpo ?? "";
}

/** O corpo da única subseção `### <titulo>`, até o próximo título. */
function subsecao(markdown: string, titulo: string): string {
  const partes = markdown.split(`\n### ${titulo}\n`);
  expect(partes).toHaveLength(2);
  return (partes[1] ?? "").split(/^#{2,3} /m)[0] as string;
}

/** A resposta do `consultar_sancoes` do servidor de evals no cenário `sem-sancoes`, com o CNPJ mascarado. */
async function textoDeNenhumaSancao(): Promise<string> {
  const servidor = criarServidorDeEvals();
  const cliente = new Client({ name: "teste", version: "0" });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await Promise.all([servidor.connect(ladoServidor), cliente.connect(ladoCliente)]);
  const resultado = CallToolResultSchema.parse(
    await cliente.callTool({ name: "consultar_sancoes", arguments: { cnpj: "98.000.001/0001-30" } }),
  );
  await cliente.close();
  await servidor.close();
  const [conteudo] = resultado.content;
  if (conteudo?.type !== "text") {
    throw new Error("esperava um conteúdo do tipo text");
  }
  return conteudo.text.replace("98.000.001/0001-30", "XX.XXX.XXX/XXXX-XX");
}

const LIMITACOES_CONHECIDAS = ["IDO-01", "IDO-02", "IDO-04"];
const FRASE_ANTIGA = /a correção dos textos das tools é a próxima feature/i;

/** As seções de risco do `SECURITY.md` (`## LLMxx:2026 …`). */
function secoesDeRisco(): Secao[] {
  return secoes(SECURITY).filter((achada) => /^LLM\d{2}:2026\b/.test(achada.titulo));
}

const LINHA_APLICA_SE = /^Aplica-se:/;

/** O valor das linhas `Aplica-se: …` de uma seção. */
function aplicaSe(corpo: string): string[] {
  return corpo
    .split("\n")
    .filter((linha) => LINHA_APLICA_SE.test(linha))
    .map((linha) => linha.replace(LINHA_APLICA_SE, "").trim());
}

/** Os alvos dos links relativos de um Markdown (`[texto](alvo)`), sem a âncora. */
function linksRelativos(markdown: string): string[] {
  return [...markdown.matchAll(/\]\(([^)\s]+)\)/g)]
    .map((achado) => (achado[1] as string).split("#")[0] as string)
    .filter((alvo) => alvo !== "" && !/^[a-z]+:/i.test(alvo));
}

/** Os caminhos entre crases, como `src/server.ts`. */
function caminhosEntreCrases(markdown: string): string[] {
  return [...markdown.matchAll(/`([^`\s]+)`/g)].map((achado) => achado[1] as string);
}

/** As referências de um texto que existem: requisitos das specs, casos de `CASOS` e arquivos do repositório. */
function referenciasQueExistem(texto: string): string[] {
  const citadas = [...texto.matchAll(REFERENCIA)].map((achado) => achado[0]);
  const arquivos = [...linksRelativos(texto), ...caminhosEntreCrases(texto)].filter((caminho) =>
    existsSync(join(RAIZ, caminho)),
  );
  return [...citadas.filter((id) => REQUISITOS.has(id) || IDS_DOS_CASOS.has(id)), ...arquivos];
}

describe("README (CA-16)", () => {
  test("a seção de evals cita o comando, o --repeat, a chave, o Node, o promptfoo view, o CI e o bun test", () => {
    const evals = secao(README, "Evals");
    for (const termo of ["bun run evals", "--repeat", "ANTHROPIC_API_KEY", "Node", "promptfoo view", "bun test"]) {
      expect(evals).toContain(termo);
    }
    expect(evals).toMatch(/\bCI\b/);
  });

  test("a seção de evals não cita mais as opções nem o login do Claude Code", () => {
    const evals = secao(README, "Evals");
    for (const termo of ["--repeticoes", "--modelo", "claude -p"]) {
      expect(evals).not.toContain(termo);
    }
    expect(evals).not.toMatch(/assinatura/i);
  });

  test("a tabela de specs tem a linha dos evals, com o link para a spec", () => {
    const linhas = README.split("\n").filter(
      (linha) => linha.startsWith("|") && linha.includes("](.specs/features/evals/spec.md)"),
    );
    expect(linhas).toHaveLength(1);
  });

  test("o roadmap não cita mais os evals", () => {
    expect(secao(README, "Roadmap")).not.toMatch(/eval/i);
  });
});

describe("README, fora dos CAs", () => {
  test("a seção de evals cita os códigos de saída 0 e 100", () => {
    const evals = secao(README, "Evals");
    expect(evals).toContain("`0`");
    expect(evals).toContain("`100`");
  });

  test("os links relativos do README e do SECURITY.md apontam para arquivos que existem", () => {
    const links = [...linksRelativos(README), ...linksRelativos(SECURITY)];
    expect(links).toContain(".specs/features/evals/spec.md");
    expect(links.filter((alvo) => !existsSync(join(RAIZ, alvo)))).toEqual([]);
  });
});

describe("README (textos-idoneidade, CA-10)", () => {
  test("não diz mais que a correção dos textos é a próxima feature", () => {
    expect(README).not.toMatch(FRASE_ANTIGA);
  });

  test("a tabela de specs tem uma única linha da feature textos-idoneidade", () => {
    const linhas = README.split("\n").filter(
      (linha) => linha.startsWith("|") && linha.includes("](.specs/features/textos-idoneidade/spec.md)"),
    );
    expect(linhas).toHaveLength(1);
  });

  test("traz o texto de nenhuma sanção que o servidor responde", async () => {
    expect(README).toContain(await textoDeNenhumaSancao());
  });

  test("a subseção Custo e tempo não diz mais que a rodada não foi medida", () => {
    expect(subsecao(README, "Custo e tempo")).not.toContain("não foi medida");
  });

  test("as seções Evals e Limitações citam as limitações conhecidas", () => {
    for (const corpo of [secao(README, "Evals"), subsecao(README, "Limitações")]) {
      for (const id of LIMITACOES_CONHECIDAS) {
        expect(corpo).toContain(id);
      }
    }
  });
});

describe("SECURITY.md (textos-idoneidade, CA-11)", () => {
  const llm07 = () => secao(SECURITY, "LLM07:2026 Misinformation");

  test("a LLM07 cita um requisito da feature", () => {
    const citados = llm07().match(/\bTXT-\d{2}\b/g) ?? [];
    expect(citados.length).toBeGreaterThan(0);
    expect(citados.filter((id) => !REQUISITOS.has(id))).toEqual([]);
  });

  test("a LLM07 não diz mais que a correção dos textos é a próxima feature", () => {
    expect(llm07()).not.toMatch(FRASE_ANTIGA);
  });

  test("a LLM07 cita as limitações conhecidas", () => {
    for (const id of LIMITACOES_CONHECIDAS) {
      expect(llm07()).toContain(id);
    }
  });
});

describe("SECURITY.md (CA-17)", () => {
  test("tem uma seção por risco, de LLM01:2026 a LLM10:2026, na ordem da lista", () => {
    expect(secoesDeRisco().map((achada) => achada.titulo)).toEqual(RISCOS);
  });

  test("cada seção de risco tem uma linha Aplica-se: sim, não ou em parte", () => {
    const riscos = secoesDeRisco();
    expect(riscos).toHaveLength(RISCOS.length);
    for (const { titulo, corpo } of riscos) {
      const valores = aplicaSe(corpo);
      expect({ titulo, valores }).toEqual({ titulo, valores: [expect.stringMatching(/^(sim|não|em parte)$/)] });
    }
  });

  test("cada seção que se aplica cita um requisito, um caso ou um arquivo que existe", () => {
    const riscos = secoesDeRisco();
    expect(riscos).toHaveLength(RISCOS.length);
    const semReferencia = riscos
      .filter(({ corpo }) => aplicaSe(corpo)[0] !== "não")
      .filter(({ corpo }) => referenciasQueExistem(corpo).length === 0)
      .map(({ titulo }) => titulo);
    expect(semReferencia).toEqual([]);
  });

  test("cada seção que não se aplica diz por quê", () => {
    const riscos = secoesDeRisco();
    expect(riscos).toHaveLength(RISCOS.length);
    const semMotivo = riscos
      .filter(({ corpo }) => aplicaSe(corpo)[0] === "não")
      .filter(({ corpo }) => {
        const motivo = corpo
          .split("\n")
          .filter((linha) => !LINHA_APLICA_SE.test(linha))
          .join("\n");
        return motivo.trim() === "";
      })
      .map(({ titulo }) => titulo);
    expect(semMotivo).toEqual([]);
  });

  test("a seção Como relatar uma vulnerabilidade indica o relato privado do GitHub", () => {
    expect(secao(SECURITY, "Como relatar uma vulnerabilidade")).toContain("Report a vulnerability");
  });
});

describe("SECURITY.md, fora dos CAs", () => {
  test("não cita o claude -p", () => {
    expect(SECURITY).not.toContain("claude -p");
  });

  test("todo requisito e todo caso citado existe, nas specs ou em CASOS", () => {
    expect([...REQUISITOS]).toEqual(expect.arrayContaining(["CNPJ-09", "SANC-14", "EVAL-17", "TXT-14"]));

    const citados = [...SECURITY.matchAll(REFERENCIA)].map((achado) => achado[0]);
    expect(citados.length).toBeGreaterThan(0);
    expect(citados.filter((id) => !REQUISITOS.has(id) && !IDS_DOS_CASOS.has(id))).toEqual([]);
  });
});
