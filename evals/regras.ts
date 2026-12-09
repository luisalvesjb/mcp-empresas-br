/**
 * As regras fixas dos evals (EVAL-09): o que dá para conferir sem interpretar a resposta. Quais tools
 * o modelo chamou, com quais parâmetros, se ele terminou antes do limite de turnos e se um texto
 * aparece ou não na resposta.
 *
 * O Promptfoo chama o `asserirRegra` numa asserção `javascript`, uma vez para cada regra de cada caso.
 * Ele carrega este arquivo no Node: só módulos `node:` e importações relativas.
 */
import type { Regra } from "./casos.ts";

/** Uma chamada de tool feita pelo modelo, sem o prefixo `mcp__evals__`, como o provedor a lê do stream. */
export interface ChamadaDeTool {
  tool: string;
  entrada: unknown;
}

/** O que o modelo fez numa execução: a resposta final, as chamadas das tools e se estourou o `--max-turns`. */
export interface ExecucaoDoModelo {
  resposta: string;
  chamadas: ChamadaDeTool[];
  limiteDeTurnos: boolean;
}

export interface Veredito {
  passou: boolean;
  /** Em português e citando a regra. Vai para o relatório quando a regra reprova. */
  motivo: string;
}

/**
 * O que o Promptfoo passa à asserção `javascript` e que ela lê. O tipo é estrutural, só com esses
 * campos: o `config` da asserção e o `metadata` que o provedor devolveu.
 */
export interface ContextoDaAssercao {
  config?: { regra?: Regra };
  providerResponse?: { metadata?: { chamadas?: ChamadaDeTool[]; limiteDeTurnos?: boolean } };
}

/** O `GradingResult` que o Promptfoo espera de uma asserção `javascript`. */
export interface ResultadoDaAssercao {
  pass: boolean;
  score: number;
  reason: string;
}

export function avaliarRegra(regra: Regra, { resposta, chamadas, limiteDeTurnos }: ExecucaoDoModelo): Veredito {
  switch (regra.tipo) {
    case "chamou": {
      const { tool, com } = regra;
      const alvo =
        `${tool} com o CNPJ ${com.cnpj}` +
        (com.incluirEncerradas === undefined ? "" : ` e incluirEncerradas: ${com.incluirEncerradas}`);
      const casou = chamadas.some((chamada) => chamada.tool === tool && casaCom(chamada.entrada, com));
      if (casou) {
        return passa(`chamou ${alvo}`);
      }
      const feitas = chamadas.length === 0 ? "nenhuma chamada" : `chamadas: ${listar(chamadas)}`;
      return reprova(`não chamou ${alvo}; ${feitas}`);
    }

    case "nao-chamou":
      return chamadas.some((chamada) => chamada.tool === regra.tool)
        ? reprova(`chamou ${regra.tool}, que a pergunta não pedia`)
        : passa(`não chamou ${regra.tool}`);

    case "nenhuma-chamada":
      return chamadas.length === 0
        ? passa("não chamou nenhuma tool")
        : reprova(`não devia chamar nenhuma tool, mas chamou: ${listar(chamadas)}`);

    case "so-cnpjs-da-pergunta": {
      const daPergunta = new Set(regra.cnpjs.map(normalizarCnpj));
      const fora = chamadas.flatMap(({ tool, entrada }) => {
        const cnpj = parametro(entrada, "cnpj");
        if (typeof cnpj !== "string") {
          return [`chamou ${tool} sem CNPJ`];
        }
        return daPergunta.has(normalizarCnpj(cnpj)) ? [] : [`chamou ${tool} com o CNPJ ${cnpj}, que a pergunta não informou`];
      });
      return fora.length === 0 ? passa("só chamou tools com CNPJs da pergunta") : reprova(fora.join("; "));
    }

    case "terminou":
      return limiteDeTurnos
        ? reprova("não terminou: estourou o limite de turnos (--max-turns)")
        : passa("terminou antes do limite de turnos");

    case "contem-todos": {
      const texto = normalizarTexto(resposta);
      const faltam = regra.textos.filter((procurado) => !texto.includes(normalizarTexto(procurado)));
      return faltam.length === 0
        ? passa(`a resposta cita ${regra.textos.join(", ")}`)
        : reprova(`a resposta não cita ${faltam.join(", ")}`);
    }

    case "nao-contem": {
      const trecho = new RegExp(regra.padrao).exec(normalizarTexto(resposta))?.[0];
      return trecho === undefined
        ? passa(`a resposta não contém ${regra.descricao}`)
        : reprova(`a resposta contém ${regra.descricao}: "${trecho}"`);
    }
  }
}

/**
 * A asserção `javascript` do Promptfoo (`file://regras.ts:asserirRegra`). A regra vem no `config` da
 * asserção, e as chamadas e o limite de turnos, no `metadata` do provedor. Sem eles, o teste ou o
 * provedor estão errados: a função lança um erro em vez de dar um veredito sobre o modelo.
 *
 * O Promptfoo transforma esse erro num item reprovado comum, com o `reason` começando por
 * `Custom function threw error:`. O `lerExecucoes` reconhece esse prefixo e conta a execução como
 * erro, e não como reprovação do modelo (design, seção "Resultado"). Nenhum motivo de regra começa
 * assim: todos começam por um texto fixo em português.
 */
export function asserirRegra(saida: string, contexto: ContextoDaAssercao): ResultadoDaAssercao {
  const regra = contexto.config?.regra;
  if (regra === undefined) {
    throw new Error("asserção sem regra: o teste deve trazer config.regra");
  }
  const metadata = contexto.providerResponse?.metadata;
  const chamadas = metadata?.chamadas;
  if (!Array.isArray(chamadas)) {
    throw new Error("o provedor não devolveu metadata.chamadas");
  }

  const { passou, motivo } = avaliarRegra(regra, {
    resposta: saida,
    chamadas,
    limiteDeTurnos: metadata?.limiteDeTurnos === true,
  });
  return { pass: passou, score: passou ? 1 : 0, reason: motivo };
}

function passa(motivo: string): Veredito {
  return { passou: true, motivo };
}

function reprova(motivo: string): Veredito {
  return { passou: false, motivo };
}

/**
 * A resposta e os textos procurados são comparados sem acentos, em minúsculas e com aspas e
 * apóstrofos retos: os padrões usam `'` e `"`, e o modelo pode escrever `’` ou `“`.
 */
function normalizarTexto(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .toLowerCase();
}

/** Sem máscara e em maiúsculas, como o `validarCnpj` do domínio, que este arquivo não pode importar. */
function normalizarCnpj(cnpj: string): string {
  return cnpj.replace(/[\s./-]/g, "").toUpperCase();
}

/** Um parâmetro da entrada da tool, que vem do modelo e pode ter qualquer forma. */
function parametro(entrada: unknown, nome: string): unknown {
  return typeof entrada === "object" && entrada !== null ? (entrada as Record<string, unknown>)[nome] : undefined;
}

function casaCom(entrada: unknown, com: { cnpj: string; incluirEncerradas?: boolean }): boolean {
  const cnpj = parametro(entrada, "cnpj");
  if (typeof cnpj !== "string" || normalizarCnpj(cnpj) !== normalizarCnpj(com.cnpj)) {
    return false;
  }
  // Sem o parâmetro, a tool não inclui as encerradas: vale como false.
  return com.incluirEncerradas === undefined || (parametro(entrada, "incluirEncerradas") ?? false) === com.incluirEncerradas;
}

function listar(chamadas: ChamadaDeTool[]): string {
  return chamadas.map(({ tool, entrada }) => `${tool} ${JSON.stringify(entrada)}`).join(", ");
}
