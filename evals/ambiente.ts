/**
 * O ambiente passado adiante, ao Promptfoo e ao Claude Code (design, decisão 6).
 *
 * Saem as credenciais e as variáveis de uma sessão do Claude Code em volta:
 * - toda variável terminada em `_API_KEY`: a `ANTHROPIC_API_KEY`, que o `claude -p` usaria no lugar
 *   do login da assinatura (EVAL-02), a chave do Portal e as de outros provedores, que o Promptfoo
 *   usaria como juiz padrão;
 * - a `ANTHROPIC_AUTH_TOKEN`;
 * - a `CLAUDECODE` e toda `CLAUDE_CODE_*`, como as que desviam a cobrança (`CLAUDE_CODE_USE_BEDROCK`,
 *   `CLAUDE_CODE_OAUTH_TOKEN`) e as de uma sessão em volta (`CLAUDE_CODE_SESSION_ID`).
 *
 * O resto fica: proxy, certificados e o `CLAUDE_CONFIG_DIR`, de quem usa outra pasta de configuração.
 *
 * O Promptfoo carrega este arquivo no Node: só módulos `node:` e importações relativas.
 */

/** Um ambiente de processo, sem valores ausentes. */
export type Ambiente = Record<string, string>;

/** Tira as credenciais e as variáveis de uma sessão do Claude Code em volta. Não muda o objeto recebido. */
export function semCredenciais(ambiente: Readonly<Record<string, string | undefined>>): Ambiente {
  const limpo: Ambiente = {};
  for (const [nome, valor] of Object.entries(ambiente)) {
    if (valor !== undefined && !eCredencialOuSessao(nome)) {
      limpo[nome] = valor;
    }
  }
  return limpo;
}

/**
 * O ambiente do Promptfoo: o `semCredenciais`, sem telemetria nem busca de atualização, com a saída 0
 * quando um teste reprova (a decisão é do `rodar.ts`, design, decisão 12) e com o modelo e o caminho
 * do Bun, que o provedor lê.
 */
export function ambienteDoPromptfoo(
  ambiente: Readonly<Record<string, string | undefined>>,
  { modelo, bun }: { modelo: string; bun: string },
): Ambiente {
  return {
    ...semCredenciais(ambiente),
    PROMPTFOO_DISABLE_TELEMETRY: "1",
    PROMPTFOO_DISABLE_UPDATE: "1",
    PROMPTFOO_FAILED_TEST_EXIT_CODE: "0",
    EVALS_MODELO: modelo,
    EVALS_BUN: bun,
  };
}

function eCredencialOuSessao(nome: string): boolean {
  return (
    nome.endsWith("_API_KEY") ||
    nome === "ANTHROPIC_AUTH_TOKEN" ||
    nome === "CLAUDECODE" ||
    nome.startsWith("CLAUDE_CODE_")
  );
}
