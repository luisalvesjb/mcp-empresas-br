/** Tempo máximo de uma consulta a uma fonte externa, incluindo a leitura do corpo (CNPJ-07). */
export const LIMITE_CONSULTA_MS = 10_000;

export type MotivoFalhaFonte =
  | "tempo_esgotado"
  | "rede"
  | "limite_requisicoes"
  | "resposta_http"
  | "resposta_invalida";

const MENSAGENS: Record<MotivoFalhaFonte, (fonte: string) => string> = {
  tempo_esgotado: (fonte) =>
    `a ${fonte} não respondeu em ${LIMITE_CONSULTA_MS / 1000} segundos. Tente de novo em alguns minutos.`,
  rede: (fonte) => `falha de conexão com a ${fonte}. Tente de novo em alguns minutos.`,
  limite_requisicoes: (fonte) =>
    `a ${fonte} recusou o pedido por excesso de consultas. Espere um minuto e tente de novo.`,
  resposta_http: (fonte) => `a ${fonte} respondeu com erro. Tente de novo em alguns minutos.`,
  resposta_invalida: (fonte) => `a ${fonte} devolveu uma resposta em formato inesperado.`,
};

/**
 * A fonte externa falhou. A `message` é o texto final para o agente, em português e sem
 * detalhes internos. O `detalhe` (status HTTP ou causa) serve só para o log.
 */
export class FonteIndisponivelError extends Error {
  readonly fonte: string;
  readonly motivo: MotivoFalhaFonte;
  readonly detalhe?: string;

  constructor(opcoes: { fonte: string; motivo: MotivoFalhaFonte; detalhe?: string }) {
    super(`Não foi possível consultar o CNPJ: ${MENSAGENS[opcoes.motivo](opcoes.fonte)}`);
    this.name = "FonteIndisponivelError";
    this.fonte = opcoes.fonte;
    this.motivo = opcoes.motivo;
    this.detalhe = opcoes.detalhe;
  }
}
