import { describe, expect, test } from "bun:test";
import { formatarCnpj, validarCnpj, type Cnpj } from "../src/domain/cnpj.ts";

function cnpjValido(entrada: string): Cnpj {
  const resultado = validarCnpj(entrada);
  if (!resultado.ok) {
    throw new Error(`esperava "${entrada}" válido, veio: ${resultado.mensagem}`);
  }
  return resultado.cnpj;
}

function mensagemDeErro(entrada: string): string {
  const resultado = validarCnpj(entrada);
  if (resultado.ok) {
    throw new Error(`esperava "${entrada}" inválido, veio válido`);
  }
  return resultado.mensagem;
}

describe("validarCnpj", () => {
  test("CA-01: com e sem máscara dão o mesmo CNPJ", () => {
    expect(cnpjValido("11.222.333/0001-81")).toBe(cnpjValido("11222333000181"));
    expect(cnpjValido("11222333000181") as string).toBe("11222333000181");
  });

  test("CA-02: alfanumérico com máscara ou em minúsculas é válido", () => {
    expect(cnpjValido("12.ABC.345/01DE-35") as string).toBe("12ABC34501DE35");
    expect(cnpjValido("12abc34501de35") as string).toBe("12ABC34501DE35");
  });

  test("CA-03: dígito verificador errado é inválido", () => {
    expect(mensagemDeErro("11.222.333/0001-82")).toBe(
      "CNPJ inválido: os dígitos verificadores não conferem.",
    );
  });

  describe("CA-04", () => {
    test("todos os caracteres iguais é inválido", () => {
      expect(mensagemDeErro("00000000000000")).toBe(
        "CNPJ inválido: todos os caracteres são iguais.",
      );
    });

    test("13 caracteres é inválido", () => {
      expect(mensagemDeErro("1122233300018")).toBe(
        "CNPJ inválido: deve ter 14 caracteres sem a máscara (recebidos: 13).",
      );
    });

    test("letras nos dígitos verificadores é inválido", () => {
      expect(mensagemDeErro("12ABC34501DEAB")).toBe(
        "CNPJ inválido: os dois últimos caracteres (dígitos verificadores) devem ser números.",
      );
    });
  });

  test("caractere que não é letra nem número é inválido", () => {
    expect(mensagemDeErro("1122233300018#")).toBe("CNPJ inválido: use só letras e números.");
  });

  test("letra fora de A-Z é inválida, mesmo que vire A-Z em maiúscula", () => {
    // "ı" (i sem ponto) vira "I" com toUpperCase(); não pode passar como letra válida.
    expect(mensagemDeErro("12ABC34501DEı5")).toBe("CNPJ inválido: use só letras e números.");
  });

  test("espaços em volta e no meio são ignorados", () => {
    expect(cnpjValido(" 11 222 333 0001 81 ") as string).toBe("11222333000181");
  });
});

describe("formatarCnpj", () => {
  test("formata CNPJ numérico", () => {
    expect(formatarCnpj(cnpjValido("11222333000181"))).toBe("11.222.333/0001-81");
  });

  test("formata CNPJ alfanumérico", () => {
    expect(formatarCnpj(cnpjValido("12abc34501de35"))).toBe("12.ABC.345/01DE-35");
  });
});
