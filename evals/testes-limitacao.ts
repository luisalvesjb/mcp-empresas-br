/**
 * Os testes do Promptfoo dos casos com limitação conhecida (`tests: file://testes-limitacao.ts` no
 * `limitacao.yaml`): rodam à parte e não decidem o código de saída (TXT-14).
 *
 * O Promptfoo carrega este arquivo no Node: só módulos `node:` e importações relativas. De pacotes,
 * só tipos, com `import type`.
 */
import type { TestCase } from "promptfoo";
import { CASOS } from "./casos.ts";
import { testeDoCaso, type TesteDoCaso } from "./testes-promptfoo.ts";

export const TESTES_DA_LIMITACAO: TesteDoCaso[] = CASOS.filter((caso) => caso.limitacaoConhecida).map(testeDoCaso);

export default TESTES_DA_LIMITACAO satisfies TestCase[];
