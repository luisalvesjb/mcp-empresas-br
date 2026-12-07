/** Auxiliares compartilhados pelos adaptadores. */

/** Tipo próprio em vez de `typeof fetch`: o do Bun tem extras (`preconnect`) que um fake não teria. */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Nome e mensagem de um erro, para o log. */
export function descreverErro(erro: unknown): string {
  return erro instanceof Error ? `${erro.name}: ${erro.message}` : String(erro);
}

/** null, ausente ou só espaços viram ausente; o resto entra com trim (CNPJ-05 e SANC-08). */
export function texto(valor: string | null | undefined): string | undefined {
  const limpo = valor?.trim();
  return limpo ? limpo : undefined;
}

/** Remove as chaves com valor `undefined`, para o campo ficar ausente e não `undefined`. */
export function semAusentes<T extends object>(objeto: T): T {
  return Object.fromEntries(Object.entries(objeto).filter(([, valor]) => valor !== undefined)) as T;
}
