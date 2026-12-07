import { describe, expect, test } from "bun:test";
import { dataDeHojeEmBrasilia, estaEncerrada, type Sancao } from "../src/domain/sancao.ts";

describe("estaEncerrada", () => {
  const hoje = "2026-12-06";

  test.each([
    ["fim ontem (2026-12-05) está encerrada", { cadastro: "CEIS", dataFim: "2026-12-05" }, true],
    ["fim hoje (2026-12-06) está vigente", { cadastro: "CEIS", dataFim: "2026-12-06" }, false],
    ["sem dataFim está vigente", { cadastro: "CNEP" }, false],
  ] as const satisfies ReadonlyArray<readonly [string, Sancao, boolean]>)("CA-04: %s", (_, sancao, esperado) => {
    expect(estaEncerrada(sancao, hoje)).toBe(esperado);
  });
});

describe("dataDeHojeEmBrasilia", () => {
  test("02:30 UTC de 07/12 ainda é 06/12 em Brasília", () => {
    expect(dataDeHojeEmBrasilia(new Date("2026-12-07T02:30:00Z"))).toBe("2026-12-06");
  });

  test("03:00 UTC de 07/12 já é 07/12 em Brasília", () => {
    expect(dataDeHojeEmBrasilia(new Date("2026-12-07T03:00:00Z"))).toBe("2026-12-07");
  });
});
