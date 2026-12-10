/**
 * Leitura do `--output-format stream-json --verbose` do Claude Code: o evento `init`, as chamadas das
 * tools, o resultado final e o status do limite de uso.
 *
 * Cada linha é um evento JSON. Os que importam aqui:
 * - `system`/`init`: o modelo, a versão, as tools, os servidores MCP, os plugins e a origem da chave;
 * - `assistant`: as mensagens do modelo, com os blocos `tool_use`;
 * - `rate_limit_event`: o status do limite da assinatura (não documentado, visto nas sondagens);
 * - `result`: o texto final, o `subtype` e o `is_error`.
 *
 * O Promptfoo carrega este arquivo no Node: só módulos `node:` e importações relativas.
 */
import type { ChamadaDeTool } from "../regras.ts";

/** O evento `init`: o que o Claude Code carregou nesta execução. */
export interface InitDoStream {
  /** O modelo resolvido, como `claude-sonnet-5-5`. */
  modelo: string;
  /** A versão do Claude Code. */
  versao: string;
  tools: string[];
  servidoresMcp: { nome: string; status: string }[];
  /** A origem de cada plugin carregado, como `cc-plugin-verbs@builtin`. */
  plugins: string[];
  apiKeySource: string;
}

/** O evento `result`. */
export interface ResultadoDoStream {
  subtype: string;
  isError: boolean;
  /** O texto final (`result`), que só vem quando o Claude Code chega a responder. */
  texto?: string;
  /** Os `errors`, que vêm nos subtipos de erro. */
  erros?: string[];
  apiErrorStatus?: number | null;
}

export interface Stream {
  init?: InitDoStream;
  /** Os blocos `tool_use` das mensagens do assistente, na ordem, sem o prefixo `mcp__evals__`. */
  chamadas: ChamadaDeTool[];
  resultado?: ResultadoDoStream;
  /** O `status` do último `rate_limit_event`, como `allowed` ou `rejected`. */
  statusDoLimite?: string;
}

const PREFIXO_DO_SERVIDOR = "mcp__evals__";

type Objeto = Record<string, unknown>;

export function lerStream(texto: string): Stream {
  const stream: Stream = { chamadas: [] };
  const vistas = new Set<string>();

  for (const evento of eventos(texto)) {
    if (evento.type === "system" && evento.subtype === "init") {
      stream.init ??= lerInit(evento);
    } else if (evento.type === "assistant") {
      for (const bloco of lista(objeto(evento.message)?.content)) {
        const tool = objeto(bloco);
        if (tool?.type !== "tool_use" || typeof tool.name !== "string") {
          continue;
        }
        // Um bloco repetido, com o mesmo id, é a mesma chamada.
        if (typeof tool.id === "string") {
          if (vistas.has(tool.id)) {
            continue;
          }
          vistas.add(tool.id);
        }
        const nome = tool.name.startsWith(PREFIXO_DO_SERVIDOR) ? tool.name.slice(PREFIXO_DO_SERVIDOR.length) : tool.name;
        stream.chamadas.push({ tool: nome, entrada: tool.input });
      }
    } else if (evento.type === "rate_limit_event") {
      const status = objeto(evento.rate_limit_info)?.status;
      if (typeof status === "string") {
        stream.statusDoLimite = status;
      }
    } else if (evento.type === "result") {
      stream.resultado = lerResultado(evento);
    }
  }
  return stream;
}

/** Os eventos do stream. Uma linha que não é um objeto JSON (um aviso, por exemplo) é ignorada. */
function eventos(texto: string): Objeto[] {
  return texto.split("\n").flatMap((linha) => {
    if (linha.trim() === "") {
      return [];
    }
    try {
      const evento = objeto(JSON.parse(linha));
      return evento === undefined ? [] : [evento];
    } catch {
      return [];
    }
  });
}

/**
 * Um campo ausente vira lista vazia ou texto vazio. A guarda do `init` recusa o que não for o
 * esperado: um `apiKeySource` vazio, por exemplo, não é `"none"`.
 */
function lerInit(evento: Objeto): InitDoStream {
  return {
    modelo: texto(evento.model),
    versao: texto(evento.claude_code_version),
    tools: lista(evento.tools).filter((tool) => typeof tool === "string"),
    servidoresMcp: lista(evento.mcp_servers).flatMap((item) => {
      const servidor = objeto(item);
      return servidor === undefined ? [] : [{ nome: texto(servidor.name), status: texto(servidor.status) }];
    }),
    plugins: lista(evento.plugins).flatMap((item) => {
      const plugin = objeto(item);
      const nome = plugin?.source ?? plugin?.name;
      return typeof nome === "string" ? [nome] : [];
    }),
    apiKeySource: texto(evento.apiKeySource),
  };
}

function lerResultado(evento: Objeto): ResultadoDoStream {
  const resultado: ResultadoDoStream = { subtype: texto(evento.subtype), isError: evento.is_error === true };
  if (typeof evento.result === "string") {
    resultado.texto = evento.result;
  }
  if (Array.isArray(evento.errors)) {
    resultado.erros = evento.errors.map(String);
  }
  if (typeof evento.api_error_status === "number" || evento.api_error_status === null) {
    resultado.apiErrorStatus = evento.api_error_status;
  }
  return resultado;
}

function objeto(valor: unknown): Objeto | undefined {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor) ? (valor as Objeto) : undefined;
}

function lista(valor: unknown): unknown[] {
  return Array.isArray(valor) ? valor : [];
}

function texto(valor: unknown): string {
  return typeof valor === "string" ? valor : "";
}
