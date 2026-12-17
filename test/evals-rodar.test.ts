import { describe, expect, test } from "bun:test";
import { rodarEvals } from "../evals/rodar.ts";

const CALIBRACAO = ["promptfoo", "eval", "-c", "evals/calibracao.yaml"];
const CASOS = ["promptfoo", "eval", "-c", "evals/promptfooconfig.yaml"];
const LIMITACAO = ["promptfoo", "eval", "-c", "evals/limitacao.yaml"];

/** Roda o script com um `executar` falso, que devolve o código de cada config e anota o que foi chamado. */
async function rodar(codigos: { calibracao?: number; casos?: number; limitacao?: number } = {}, argumentos: string[] = []) {
  const { calibracao = 0, casos = 0, limitacao = 0 } = codigos;
  const passos: (string[] | string)[] = [];
  const porConfig: Record<string, number> = {
    "evals/calibracao.yaml": calibracao,
    "evals/promptfooconfig.yaml": casos,
    "evals/limitacao.yaml": limitacao,
  };
  const saida = await rodarEvals(
    argumentos,
    async (comando) => {
      passos.push(comando);
      return porConfig[comando[3] as string] as number;
    },
    (aviso) => passos.push(aviso),
  );
  return { saida, passos };
}

const AVISO = expect.stringMatching(/IDO-04.*não decide o código de saída/);

describe("CA-12: o script dos evals (rodar.ts)", () => {
  test("roda a calibração, os casos, o aviso e o IDO-04, nessa ordem", async () => {
    expect((await rodar()).passos).toEqual([CALIBRACAO, CASOS, AVISO, LIMITACAO]);
  });

  test("com a calibração reprovada, nada mais roda, e o código é o dela", async () => {
    expect(await rodar({ calibracao: 100 })).toEqual({ saida: 100, passos: [CALIBRACAO] });
  });

  test.each([
    { casos: 0, limitacao: 0, saida: 0 },
    { casos: 0, limitacao: 100, saida: 0 },
    { casos: 0, limitacao: 1, saida: 1 },
    { casos: 100, limitacao: 0, saida: 100 },
    { casos: 100, limitacao: 100, saida: 100 },
    { casos: 1, limitacao: 0, saida: 1 },
  ])("com os casos em $casos e o IDO-04 em $limitacao, sai com $saida", async ({ casos, limitacao, saida }) => {
    expect((await rodar({ casos, limitacao })).saida).toBe(saida);
  });

  test("com os casos reprovados, o IDO-04 roda mesmo assim", async () => {
    expect((await rodar({ casos: 100 })).passos).toEqual([CALIBRACAO, CASOS, AVISO, LIMITACAO]);
  });

  test("os argumentos chegam aos casos e ao IDO-04, e não à calibração", async () => {
    const repeat = ["--repeat", "5"];

    expect((await rodar({}, repeat)).passos).toEqual([CALIBRACAO, [...CASOS, ...repeat], AVISO, [...LIMITACAO, ...repeat]]);
  });
});
