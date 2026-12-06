/**
 * Dados cadastrais de uma empresa na Receita Federal.
 * Todos os campos, menos `cnpj`, são opcionais: o que a fonte não informa fica ausente (CNPJ-05).
 */
export interface Empresa {
  /** Sempre presente, formatado: "11.222.333/0001-81". */
  cnpj: string;
  razaoSocial?: string;
  nomeFantasia?: string;
  /** "ATIVA", "BAIXADA", "INAPTA", "SUSPENSA" ou "NULA". */
  situacaoCadastral?: string;
  /** AAAA-MM-DD */
  dataAbertura?: string;
  /** `codigo` tem 7 dígitos, com zeros à esquerda. */
  cnaePrincipal?: { codigo?: string; descricao?: string };
  naturezaJuridica?: string;
  /** "MICRO EMPRESA", "EMPRESA DE PEQUENO PORTE" ou "DEMAIS". */
  porte?: string;
  /** Em reais. */
  capitalSocial?: number;
  municipio?: string;
  uf?: string;
  socios?: Socio[];
}

/** Não tem campo de documento: o CPF de um sócio não tem onde ficar (CNPJ-08). */
export interface Socio {
  nome: string;
  qualificacao?: string;
}
