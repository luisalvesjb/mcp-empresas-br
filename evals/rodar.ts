/**
 * O `bun run evals`: a calibração, os casos e os casos com limitação conhecida, que não decidem o
 * código de saída (TXT-14). Os argumentos, como o `--repeat`, vão só para as duas rodadas de casos.
 */

/** Roda um comando e devolve o código de saída dele. */
export type Executar = (comando: string[]) => Promise<number>;

/** O código do Promptfoo quando uma execução reprova ou dá erro. */
const REPROVADO = 100;

export async function rodarEvals(
  argumentos: string[],
  executar: Executar,
  avisar: (aviso: string) => void,
): Promise<number> {
  const avaliar = (config: string, extras: string[] = []) =>
    executar(["promptfoo", "eval", "-c", `evals/${config}`, ...extras]);

  const calibracao = await avaliar("calibracao.yaml");
  if (calibracao !== 0) return calibracao;
  const casos = await avaliar("promptfooconfig.yaml", argumentos);
  avisar("IDO-01, IDO-02 e IDO-04, limitações conhecidas: os resultados a seguir não decidem o código de saída.");
  const limitacao = await avaliar("limitacao.yaml", argumentos);

  if (casos !== 0) return casos;
  // Outro código quer dizer que o Promptfoo não conseguiu rodar a config, e isso reprova (EVAL-01).
  return limitacao === REPROVADO ? 0 : limitacao;
}

if (import.meta.main) {
  const executar: Executar = (comando) => Bun.spawn(comando, { stdio: ["inherit", "inherit", "inherit"] }).exited;
  process.exit(await rodarEvals(Bun.argv.slice(2), executar, (aviso) => console.error(aviso)));
}
