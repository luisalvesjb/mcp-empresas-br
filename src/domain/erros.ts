/**
 * Tempo máximo de um pedido a uma fonte externa, incluindo a leitura do corpo
 * (CNPJ-07 e SANC-13).
 */
export const LIMITE_CONSULTA_MS = 10_000;

export type MotivoFalhaFonte =
  | "tempo_esgotado"
  | "rede"
  | "limite_requisicoes"
  | "resposta_http"
  | "resposta_invalida";

/** `fonte` já vem com o artigo ("a BrasilAPI", "o Portal da Transparência"). */
const MENSAGENS: Record<MotivoFalhaFonte, (fonte: string) => string> = {
  tempo_esgotado: (fonte) =>
    `${fonte} não respondeu em ${LIMITE_CONSULTA_MS / 1000} segundos. Tente de novo em alguns minutos.`,
  rede: (fonte) => `falha de conexão com ${fonte}. Tente de novo em alguns minutos.`,
  limite_requisicoes: (fonte) =>
    `${fonte} recusou o pedido por excesso de consultas. Espere um minuto e tente de novo.`,
  resposta_http: (fonte) => `${fonte} respondeu com erro. Tente de novo em alguns minutos.`,
  resposta_invalida: (fonte) => `${fonte} devolveu uma resposta em formato inesperado.`,
};

/**
 * A fonte externa falhou. A `message` é o texto final para o agente, em português e sem
 * detalhes internos. O `detalhe` (status HTTP ou causa) serve só para o log.
 *
 * `acao` completa "Não foi possível …" ("consultar o CNPJ"). `fonte` é o nome como entra
 * na frase, já com o artigo ("a BrasilAPI").
 */
export class FonteIndisponivelError extends Error {
  readonly fonte: string;
  readonly motivo: MotivoFalhaFonte;
  readonly detalhe?: string;

  constructor(opcoes: { acao: string; fonte: string; motivo: MotivoFalhaFonte; detalhe?: string }) {
    super(`Não foi possível ${opcoes.acao}: ${MENSAGENS[opcoes.motivo](opcoes.fonte)}`);
    this.name = "FonteIndisponivelError";
    this.fonte = opcoes.fonte;
    this.motivo = opcoes.motivo;
    this.detalhe = opcoes.detalhe;
  }
}

export type MotivoFalhaChave = "ausente" | "recusada";

/**
 * A chave de API da fonte falta ou foi recusada. A `message` é o texto final para o agente e
 * vem pronta do adaptador, porque cita a variável de ambiente e o endereço de cadastro da fonte.
 */
export class ChaveApiError extends Error {
  readonly motivo: MotivoFalhaChave;

  constructor(opcoes: { motivo: MotivoFalhaChave; mensagem: string }) {
    super(opcoes.mensagem);
    this.name = "ChaveApiError";
    this.motivo = opcoes.motivo;
  }
}
