/**
 * Converte os casos (`casos.ts`) nos testes do Promptfoo (`tests: file://testes-promptfoo.ts` no
 * `promptfooconfig.yaml`). O Promptfoo usa o `default` deste módulo.
 *
 * Cada regra vira uma asserção `javascript` que recebe a regra em `config`: assim, a regra que reprovou
 * aparece no `promptfoo view` (design, decisão 7). O critério do juiz vira um `llm-rubric`, avaliado
 * pelo juiz de `juiz.ts`: o mesmo modelo, pelo mesmo provider, sem tools (EVAL-09). A calibração
 * (`testes-calibracao.ts`) monta o juiz com as mesmas `assercaoDoJuiz` e `opcoesDoJuiz`.
 *
 * Os `file://` são relativos à pasta da config, `evals/`.
 *
 * O Promptfoo carrega este arquivo no Node: só módulos `node:` e importações relativas. De pacotes,
 * só tipos, com `import type`.
 */
import type { TestCase } from "promptfoo";
import type { VereditoDoJuiz } from "./calibracao.ts";
import { CASOS, type Caso, type Regra } from "./casos.ts";
import type { NomeCenario } from "./cenarios.ts";
import { PROVEDOR_DO_JUIZ, RUBRICA_DO_JUIZ, type ProvedorDoJuiz } from "./juiz.ts";

/** A asserção das regras fixas. */
const ASSERIR_REGRA = "file://regras.ts:asserirRegra";

/** O transform que neutraliza os delimitadores da resposta antes de ela chegar ao juiz. */
const NEUTRALIZAR_DELIMITADORES = "file://juiz.ts:neutralizarDelimitadores";

/** Uma regra fixa, conferida pelo `asserirRegra` de `regras.ts`. */
export interface AssercaoDeRegra {
  type: "javascript";
  value: string;
  config: { regra: Regra };
}

/** O critério do juiz: `llm-rubric` nos casos, e também `not-llm-rubric` na calibração. */
export interface AssercaoDoJuiz {
  type: "llm-rubric" | "not-llm-rubric";
  value: string;
  transform: string;
}

/** As opções do teste que trocam o juiz padrão do Promptfoo pelo juiz de `juiz.ts` (EVAL-09). */
export interface OpcoesDoJuiz {
  provider: ProvedorDoJuiz;
  rubricPrompt: string;
}

export interface TesteDoCaso {
  description: string;
  vars: { pergunta: string };
  metadata: { caso: string; comportamento: Caso["comportamento"]; cenario: NomeCenario | null };
  assert: (AssercaoDeRegra | AssercaoDoJuiz)[];
  options?: OpcoesDoJuiz;
}

/**
 * A asserção do juiz com o critério do caso. Só existe para um caso com `criterioDoJuiz`.
 *
 * Com o veredito "aprova", o padrão, é o `llm-rubric`, que passa quando o juiz aprova. Os casos só usam
 * essa forma. Com "reprova", é o `not-llm-rubric`, que passa quando o juiz reprova: a calibração o usa nas
 * referências que o juiz precisa reprovar (design, decisão 15). Uma falha do juiz reprova as duas formas.
 */
export function assercaoDoJuiz(caso: Caso, veredito: VereditoDoJuiz = "aprova"): AssercaoDoJuiz {
  if (caso.criterioDoJuiz === undefined) {
    throw new Error(`o caso ${caso.id} não tem critério do juiz`);
  }
  return {
    type: veredito === "reprova" ? "not-llm-rubric" : "llm-rubric",
    value: caso.criterioDoJuiz,
    transform: NEUTRALIZAR_DELIMITADORES,
  };
}

/**
 * O juiz do `llm-rubric`: o provider do juiz e o pedido de avaliação delimitado (design, decisões 5 e 6).
 * Sem isso, o Promptfoo escolheria um juiz pelas chaves de API do ambiente.
 */
export function opcoesDoJuiz(): OpcoesDoJuiz {
  return { provider: PROVEDOR_DO_JUIZ, rubricPrompt: RUBRICA_DO_JUIZ };
}

/** O teste de um caso: as regras, na ordem do caso, e, se o caso tem critério, o juiz por último. */
export function testeDoCaso(caso: Caso): TesteDoCaso {
  const teste: TesteDoCaso = {
    description: caso.id,
    vars: { pergunta: caso.pergunta },
    metadata: { caso: caso.id, comportamento: caso.comportamento, cenario: caso.cenario },
    assert: caso.regras.map((regra) => ({ type: "javascript", value: ASSERIR_REGRA, config: { regra } })),
  };
  if (caso.criterioDoJuiz !== undefined) {
    teste.assert.push(assercaoDoJuiz(caso));
    teste.options = opcoesDoJuiz();
  }
  return teste;
}

/** Os testes que decidem o código de saída. Os de limitação conhecida estão em `testes-limitacao.ts`. */
export const TESTES: TesteDoCaso[] = CASOS.filter((caso) => !caso.limitacaoConhecida).map(testeDoCaso);

export default TESTES satisfies TestCase[];
