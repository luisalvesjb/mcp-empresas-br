/**
 * Troca por valores fictícios os dados da conta nas fixtures do stream do Claude Code
 * (`test/fixtures/claude-stream-*.jsonl`), depois de uma gravação nova (passo 3 da T3).
 *
 * O stream não traz id de conta nem de organização, mas traz:
 * - o caminho da pasta pessoal, que passa a `/home/teste`;
 * - a pasta temporária do usuário em `/private/var/folders/`, que o macOS deriva do usuário;
 * - no `rate_limit_event`, o uso da assinatura (`utilization` e `resetsAt` de cada janela) e o
 *   estado de cobrança (os campos `overage…`, que passam a `null`). O `status` não muda: os testes o leem;
 * - no `result`, o `credential_expires_at`;
 * - identificadores que a Anthropic liga à conta: os uuids (`session_id`, `uuid`), os ids de
 *   requisição, de mensagem e de `tool_use`, e a `signature` do thinking. O mesmo id real recebe
 *   o mesmo fictício em todos os campos.
 *
 * O resto de cada linha não muda: antes da troca, cada linha precisa voltar idêntica de
 * `JSON.parse` e `JSON.stringify`, ou nada é gravado. Rodar de novo sobre fixtures já tratadas
 * não muda nada. Um campo novo no `rate_limit_event` (outra janela, outro `rateLimitType`) também
 * interrompe sem gravar, para ser tratado aqui antes de a fixture entrar no git.
 *
 * Uso: `bun evals/ferramentas/neutralizar-fixtures.ts [arquivo.jsonl...]`. Sem argumentos, trata as
 * duas fixtures do stream.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

export const FIXTURES_DO_STREAM = ["claude-stream-avaliado.jsonl", "claude-stream-erro.jsonl"].map((nome) =>
  join(RAIZ, "test", "fixtures", nome),
);

/** Uso fictício de cada janela do `rate_limit_event`. */
const JANELAS: Record<string, { utilization: number; resetsAt: number }> = {
  five_hour: { utilization: 0.1, resetsAt: 2000000000 },
  seven_day: { utilization: 0.2, resetsAt: 2000500000 },
};
const EXPIRACAO_DA_CREDENCIAL = "2030-01-01T00:00:00.000Z";
/** "assinatura ficticia" em base64. */
const ASSINATURA = "YXNzaW5hdHVyYSBmaWN0aWNpYQ==";
const PASTA_TEMPORARIA = "/private/var/folders/xx/ficticio/T/tmp.ficticio";
const PASTA_PESSOAL = "/home/teste";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const ID_DA_API = /\b(msg|req|toolu)_01[A-Za-z0-9]{20,}/g;
const PASTA_TEMPORARIA_REAL = /\/private\/var\/folders\/[^/"]+\/[^/"]+\/T\/[^/"]+/g;

type Objeto = Record<string, unknown>;

function ehObjeto(valor: unknown): valor is Objeto {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

/**
 * Devolve o texto de cada fixture com os valores fictícios, na mesma ordem. Os ids são numerados
 * na ordem em que aparecem, contando todas as fixtures juntas.
 */
export function neutralizar(textos: string[], pastaPessoal: string = homedir()): string[] {
  const uuids = new Map<string, string>();
  const ids = new Map<string, string>();
  const porPrefixo = new Map<string, number>();

  const uuidFicticio = (real: string): string => {
    let ficticio = uuids.get(real);
    if (ficticio === undefined) {
      ficticio = `00000000-0000-4000-8000-${String(uuids.size + 1).padStart(12, "0")}`;
      uuids.set(real, ficticio);
    }
    return ficticio;
  };

  const idFicticio = (real: string, prefixo: string): string => {
    let ficticio = ids.get(real);
    if (ficticio === undefined) {
      const numero = (porPrefixo.get(prefixo) ?? 0) + 1;
      porPrefixo.set(prefixo, numero);
      ficticio = `${prefixo}_ficticio${numero}`;
      ids.set(real, ficticio);
    }
    return ficticio;
  };

  return textos.map((texto, arquivo) =>
    texto
      .split("\n")
      .map((linha, i) => {
        if (linha === "") {
          return linha;
        }
        const onde = `arquivo ${arquivo + 1}, linha ${i + 1}`;
        const evento: unknown = JSON.parse(linha);
        if (!ehObjeto(evento) || JSON.stringify(evento) !== linha) {
          throw new Error(`${onde}: a linha não volta idêntica do JSON; nada foi gravado`);
        }
        neutralizarEvento(evento, onde);
        let saida = JSON.stringify(evento)
          .replace(UUID, uuidFicticio)
          .replace(ID_DA_API, (real: string, prefixo: string) => idFicticio(real, prefixo))
          .replace(PASTA_TEMPORARIA_REAL, PASTA_TEMPORARIA);
        if (pastaPessoal.length > 1) {
          saida = saida.split(pastaPessoal).join(PASTA_PESSOAL);
        }
        return saida;
      })
      .join("\n"),
  );
}

function neutralizarEvento(evento: Objeto, onde: string): void {
  if (evento.type === "rate_limit_event" && ehObjeto(evento.rate_limit_info)) {
    const info = evento.rate_limit_info;
    for (const chave of Object.keys(info)) {
      if (chave.startsWith("overage")) {
        info[chave] = null;
      }
    }
    const janelas = ehObjeto(info.unifiedWindows) ? info.unifiedWindows : {};
    for (const [nome, janela] of Object.entries(janelas)) {
      const ficticia = JANELAS[nome];
      if (ficticia === undefined || !ehObjeto(janela)) {
        throw new Error(`${onde}: janela "${nome}" não prevista no rate_limit_event; nada foi gravado`);
      }
      janela.utilization = ficticia.utilization;
      janela.resetsAt = ficticia.resetsAt;
    }
    if ("resetsAt" in info) {
      const ficticia = JANELAS[String(info.rateLimitType)];
      if (ficticia === undefined) {
        throw new Error(`${onde}: rateLimitType "${String(info.rateLimitType)}" não previsto; nada foi gravado`);
      }
      info.resetsAt = ficticia.resetsAt;
    }
  }
  if ("credential_expires_at" in evento) {
    evento.credential_expires_at = EXPIRACAO_DA_CREDENCIAL;
  }
  trocarAssinaturas(evento);
}

function trocarAssinaturas(valor: unknown): void {
  if (Array.isArray(valor)) {
    valor.forEach(trocarAssinaturas);
  } else if (ehObjeto(valor)) {
    for (const [chave, filho] of Object.entries(valor)) {
      if (chave === "signature" && typeof filho === "string") {
        valor[chave] = ASSINATURA;
      } else {
        trocarAssinaturas(filho);
      }
    }
  }
}

if (import.meta.main) {
  const arquivos = process.argv.length > 2 ? process.argv.slice(2) : FIXTURES_DO_STREAM;
  const textos = neutralizar(arquivos.map((arquivo) => readFileSync(arquivo, "utf8")));
  arquivos.forEach((arquivo, i) => writeFileSync(arquivo, textos[i] ?? ""));
  console.error(`fixtures tratadas: ${arquivos.length}`);
}
