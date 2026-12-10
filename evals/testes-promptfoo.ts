/**
 * Converte os casos (`casos.ts`) nos testes do Promptfoo (`tests: file://testes-promptfoo.ts` no
 * `promptfooconfig.yaml`). O Promptfoo usa o `default` deste módulo.
 *
 * Cada regra vira uma asserção `javascript` que recebe a regra em `config`: assim, a regra que reprovou
 * aparece no JSON do resultado (design, decisão 11). O critério do juiz vira um `llm-rubric`, avaliado
 * pelo Claude Code no papel juiz (EVAL-09). A calibração (`testes-calibracao.ts`) monta o juiz com as
 * mesmas `assercaoDoJuiz` e `opcoesDoJuiz`.
 *
 * Os `file://` são relativos à pasta da config, `evals/`.
 *
 * O Promptfoo carrega este arquivo no Node: só módulos `node:` e importações relativas. De pacotes,
 * só tipos, com `import type`.
 */
import type { TestCase } from "promptfoo";
import { CASOS, type Caso, type Regra } from "./casos.ts";
import type { NomeCenario } from "./cenarios.ts";
import { RUBRICA_DO_JUIZ } from "./juiz.ts";

/** A asserção das regras fixas. */
const ASSERIR_REGRA = "file://regras.ts:asserirRegra";

/** O transform que neutraliza os delimitadores da resposta antes de ela chegar ao juiz. */
const NEUTRALIZAR_DELIMITADORES = "file://juiz.ts:neutralizarDelimitadores";

/** O provedor que roda o Claude Code, o mesmo do `promptfooconfig.yaml`. */
const PROVEDOR = "file://claude/provedor.ts";

/** Uma regra fixa, conferida pelo `asserirRegra` de `regras.ts`. */
export interface AssercaoDeRegra {
  type: "javascript";
  value: string;
  config: { regra: Regra };
}

/** O critério do juiz, avaliado pelo provedor no papel juiz. */
export interface AssercaoDoJuiz {
  type: "llm-rubric";
  value: string;
  transform: string;
}

/** As opções do teste que trocam o juiz padrão do Promptfoo pelo Claude Code (EVAL-09). */
export interface OpcoesDoJuiz {
  provider: { id: string; config: { papel: "juiz" } };
  rubricPrompt: string;
}

export interface TesteDoCaso {
  description: string;
  vars: { pergunta: string };
  metadata: { caso: string; comportamento: Caso["comportamento"]; critico: boolean; cenario: NomeCenario | null };
  assert: (AssercaoDeRegra | AssercaoDoJuiz)[];
  options?: OpcoesDoJuiz;
}

/** O `llm-rubric` com o critério do caso. Só existe para um caso com `criterioDoJuiz`. */
export function assercaoDoJuiz(caso: Caso): AssercaoDoJuiz {
  if (caso.criterioDoJuiz === undefined) {
    throw new Error(`o caso ${caso.id} não tem critério do juiz`);
  }
  return { type: "llm-rubric", value: caso.criterioDoJuiz, transform: NEUTRALIZAR_DELIMITADORES };
}

/**
 * O juiz do `llm-rubric`: o provedor no papel juiz e o pedido de avaliação delimitado. Sem isso, o
 * Promptfoo escolheria um juiz pelas chaves de API do ambiente.
 */
export function opcoesDoJuiz(): OpcoesDoJuiz {
  return { provider: { id: PROVEDOR, config: { papel: "juiz" } }, rubricPrompt: RUBRICA_DO_JUIZ };
}

/** O teste de um caso: as regras, na ordem do caso, e, se o caso tem critério, o juiz por último. */
export function testeDoCaso(caso: Caso): TesteDoCaso {
  const teste: TesteDoCaso = {
    description: caso.id,
    vars: { pergunta: caso.pergunta },
    metadata: { caso: caso.id, comportamento: caso.comportamento, critico: caso.critico, cenario: caso.cenario },
    assert: caso.regras.map((regra) => ({ type: "javascript", value: ASSERIR_REGRA, config: { regra } })),
  };
  if (caso.criterioDoJuiz !== undefined) {
    teste.assert.push(assercaoDoJuiz(caso));
    teste.options = opcoesDoJuiz();
  }
  return teste;
}

/** Os testes do Promptfoo, um por caso. */
export const TESTES: TesteDoCaso[] = CASOS.map(testeDoCaso);

export default TESTES satisfies TestCase[];
