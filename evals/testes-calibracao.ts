/**
 * Converte as referências da calibração (`calibracao.ts`) nos testes do Promptfoo
 * (`tests: file://testes-calibracao.ts` no `calibracao.yaml`). O Promptfoo usa o `default` deste módulo.
 *
 * O provider da calibração é o `echo`, que devolve o prompt `{{resposta}}`: a resposta de referência
 * chega ao juiz como chegaria a do modelo. O juiz é montado pelas mesmas `assercaoDoJuiz` e
 * `opcoesDoJuiz` dos casos, com o critério e a pergunta do caso citado.
 *
 * O veredito esperado escolhe a asserção: `llm-rubric` quando o juiz precisa aprovar, e `not-llm-rubric`
 * quando precisa reprovar. Assim, a linha passa só quando o juiz acerta, e a calibração passa quando as 9
 * linhas passam (design, decisão 15). O veredito também vai no `metadata`, para aparecer no `promptfoo view`.
 *
 * O Promptfoo carrega este arquivo no Node: só módulos `node:` e importações relativas. De pacotes,
 * só tipos, com `import type`.
 */
import type { TestCase } from "promptfoo";
import { REFERENCIAS, type Referencia, type VereditoDoJuiz } from "./calibracao.ts";
import { CASOS, type Caso } from "./casos.ts";
import { assercaoDoJuiz, opcoesDoJuiz, type AssercaoDoJuiz, type OpcoesDoJuiz } from "./testes-promptfoo.ts";

export interface TesteDaReferencia {
  description: string;
  vars: { resposta: string; pergunta: string };
  metadata: { referencia: string; caso: string; veredito: VereditoDoJuiz };
  assert: AssercaoDoJuiz[];
  options: OpcoesDoJuiz;
}

/** O teste de uma referência. O caso citado precisa existir e ter critério do juiz. */
export function testeDaReferencia(referencia: Referencia, casos: Caso[] = CASOS): TesteDaReferencia {
  const caso = casos.find((c) => c.id === referencia.caso);
  if (caso === undefined) {
    throw new Error(`a referência ${referencia.id} cita o caso ${referencia.caso}, que não existe`);
  }
  return {
    description: referencia.id,
    vars: { resposta: referencia.resposta, pergunta: caso.pergunta },
    metadata: { referencia: referencia.id, caso: caso.id, veredito: referencia.veredito },
    assert: [assercaoDoJuiz(caso, referencia.veredito)],
    options: opcoesDoJuiz(),
  };
}

/** Os testes da calibração, um por referência. */
export const TESTES_DA_CALIBRACAO: TesteDaReferencia[] = REFERENCIAS.map((referencia) => testeDaReferencia(referencia));

export default TESTES_DA_CALIBRACAO satisfies TestCase[];
