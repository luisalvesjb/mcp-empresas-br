/**
 * As opções do `bun run evals` (EVAL-10, design, seção "Comando") e os argumentos do Promptfoo.
 *
 * - `--repeticoes N`: quantas vezes cada caso roda, um inteiro de 1 em diante (padrão 3);
 * - `--modelo nome`: o modelo do avaliado e do juiz (padrão `sonnet`, design, decisão 9).
 *
 * Qualquer outra opção, uma opção repetida, ou um valor ausente ou inválido, dá a mensagem de uso.
 */

export type Opcoes = { ok: true; repeticoes: number; modelo: string } | { ok: false; mensagem: string };

export const REPETICOES_PADRAO = 3;
export const MODELO_PADRAO = "sonnet";

export const USO = [
  "Uso: bun run evals [--repeticoes N] [--modelo nome]",
  "",
  `  --repeticoes N   quantas vezes cada caso roda, de 1 em diante (padrão: ${REPETICOES_PADRAO})`,
  `  --modelo nome    o modelo do Claude Code avaliado e do juiz, como sonnet ou opus (padrão: ${MODELO_PADRAO})`,
  "",
  "Exemplo: bun run evals --repeticoes 5 --modelo opus",
].join("\n");

/** Um inteiro de 1 em diante, sem sinal, zeros à esquerda, decimais nem notação científica. */
const INTEIRO_POSITIVO = /^[1-9][0-9]*$/;

export function lerOpcoes(argv: string[]): Opcoes {
  let repeticoes: number | undefined;
  let modelo: string | undefined;

  for (let indice = 0; indice < argv.length; indice += 2) {
    const opcao = argv[indice] as string;
    const valor = argv[indice + 1];
    if (opcao !== "--repeticoes" && opcao !== "--modelo") {
      return uso(`Opção desconhecida: ${JSON.stringify(opcao)}.`);
    }
    if (valor === undefined || valor.startsWith("--")) {
      return uso(`Falta o valor de ${opcao}.`);
    }
    if ((opcao === "--repeticoes" ? repeticoes : modelo) !== undefined) {
      return uso(`Opção repetida: ${opcao}.`);
    }

    if (opcao === "--modelo") {
      // O nome vai para o --model do Claude Code: um "-" no começo seria lido como outra opção.
      if (valor === "" || valor.startsWith("-")) {
        return uso(`Valor inválido para --modelo: ${JSON.stringify(valor)}.`);
      }
      modelo = valor;
    } else if (INTEIRO_POSITIVO.test(valor) && Number.isSafeInteger(Number(valor))) {
      repeticoes = Number(valor);
    } else {
      return uso(`Valor inválido para --repeticoes: ${JSON.stringify(valor)}. Use um número inteiro de 1 em diante.`);
    }
  }

  return { ok: true, repeticoes: repeticoes ?? REPETICOES_PADRAO, modelo: modelo ?? MODELO_PADRAO };
}

/**
 * Os argumentos de uma chamada ao Promptfoo: sem cache (cada repetição chama o Claude Code de novo),
 * sem gravar no banco local, sem compartilhar, sem a tabela no terminal e com o JSON completo no `-o`
 * (design, decisão 14).
 */
export function argumentosDoPromptfoo({
  config,
  repeticoes,
  arquivo,
}: {
  config: string;
  repeticoes: number;
  arquivo: string;
}): string[] {
  return [
    "eval",
    "-c",
    config,
    "--repeat",
    String(repeticoes),
    "--no-cache",
    "--no-write",
    "--no-share",
    "--no-table",
    "-o",
    arquivo,
  ];
}

function uso(problema: string): Opcoes {
  return { ok: false, mensagem: `${problema}\n\n${USO}` };
}
