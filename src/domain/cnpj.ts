/** CNPJ já validado: 14 caracteres, só números e letras maiúsculas, sem máscara. Só `validarCnpj` cria um. */
export type Cnpj = string & { readonly __marca: "Cnpj" };

export type ResultadoValidacao =
  | { ok: true; cnpj: Cnpj }
  | { ok: false; mensagem: string };

const PESOS_DV1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const;
const PESOS_DV2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const;

/** Aceita CNPJ numérico ou alfanumérico, com ou sem máscara, em maiúsculas ou minúsculas. */
export function validarCnpj(entrada: string): ResultadoValidacao {
  const cnpj = entrada
    .replace(/[\s./-]/g, "")
    // Só a-z ASCII: toUpperCase() transformaria letras como "ı" em "I" e as deixaria passar.
    .replace(/[a-z]/g, (letra) => letra.toUpperCase());

  if (cnpj.length !== 14) {
    return invalido(`deve ter 14 caracteres sem a máscara (recebidos: ${cnpj.length})`);
  }
  if (!/^[0-9A-Z]+$/.test(cnpj)) {
    return invalido("use só letras e números");
  }
  if (!/[0-9]{2}$/.test(cnpj)) {
    return invalido("os dois últimos caracteres (dígitos verificadores) devem ser números");
  }
  // Sem esta regra, "00000000000000" passaria: o cálculo dos dígitos verificadores dá zero.
  if (/^(.)\1+$/.test(cnpj)) {
    return invalido("todos os caracteres são iguais");
  }

  const base = cnpj.slice(0, 12);
  const dv1 = digitoVerificador(base, PESOS_DV1);
  const dv2 = digitoVerificador(`${base}${dv1}`, PESOS_DV2);
  if (cnpj.slice(12) !== `${dv1}${dv2}`) {
    return invalido("os dígitos verificadores não conferem");
  }

  return { ok: true, cnpj: cnpj as Cnpj };
}

/** "12ABC34501DE35" → "12.ABC.345/01DE-35" */
export function formatarCnpj(cnpj: Cnpj): string {
  return `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`;
}

function invalido(motivo: string): ResultadoValidacao {
  return { ok: false, mensagem: `CNPJ inválido: ${motivo}.` };
}

/**
 * Mesmo cálculo da Receita para CNPJ numérico e alfanumérico: cada caractere vale o seu
 * código ASCII menos 48 ("0"–"9" valem 0–9, "A" vale 17, "Z" vale 42).
 */
function digitoVerificador(base: string, pesos: readonly number[]): number {
  const soma = pesos.reduce((total, peso, i) => total + (base.charCodeAt(i) - 48) * peso, 0);
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}
