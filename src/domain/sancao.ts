export type Cadastro = "CEIS" | "CNEP";

/**
 * Uma sanção do CEIS ou do CNEP (SANC-07).
 * Todos os campos, menos `cadastro`, são opcionais: o que a fonte não informa fica ausente (SANC-08).
 */
export interface Sancao {
  cadastro: Cadastro;
  tipo?: string;
  fundamentacaoLegal?: string[];
  /** Em reais. Só no CNEP. */
  valorMulta?: number;
  orgaoSancionador?: { nome?: string; uf?: string; esfera?: string };
  /** AAAA-MM-DD */
  dataInicio?: string;
  /** AAAA-MM-DD */
  dataFim?: string;
  numeroProcesso?: string;
}

const DATA_EM_BRASILIA = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** A data de `agora` no horário de Brasília, em AAAA-MM-DD. */
export function dataDeHojeEmBrasilia(agora: Date): string {
  const partes = Object.fromEntries(DATA_EM_BRASILIA.formatToParts(agora).map((parte) => [parte.type, parte.value]));
  return `${partes.year}-${partes.month}-${partes.day}`;
}

/**
 * Encerrada é a que tem data de fim anterior a `hoje` (AAAA-MM-DD). Sem data de fim, é vigente
 * (SANC-04). No formato AAAA-MM-DD, comparar os textos é o mesmo que comparar as datas.
 */
export function estaEncerrada(sancao: Sancao, hoje: string): boolean {
  return sancao.dataFim !== undefined && sancao.dataFim < hoje;
}
