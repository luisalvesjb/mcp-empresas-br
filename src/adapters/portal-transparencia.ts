import { z } from "zod";
import { validarCnpj, type Cnpj } from "../domain/cnpj.ts";
import {
  ChaveApiError,
  FonteIndisponivelError,
  LIMITE_CONSULTA_MS,
  type MotivoFalhaChave,
  type MotivoFalhaFonte,
} from "../domain/erros.ts";
import type { ConsultaSancoesPort } from "../domain/ports.ts";
import type { Cadastro, Sancao } from "../domain/sancao.ts";
import { descreverErro, semAusentes, texto, type Fetch } from "./comum.ts";

/** Variável de ambiente com a chave da API de dados (SANC-10). */
export const VARIAVEL_CHAVE = "PORTAL_TRANSPARENCIA_API_KEY";

/** Rótulo dos logs. */
const FONTE = "Portal da Transparência";
/** Como a fonte e a ação entram na mensagem ao agente. */
const ACAO = "consultar as sanções";
const FONTE_NA_FRASE = "o Portal da Transparência";
const URL_BASE = "https://api.portaldatransparencia.gov.br/api-de-dados";
/** O endereço que a própria API indica na resposta 401, trocado para https. */
const URL_CADASTRO_CHAVE = "https://portaldatransparencia.gov.br/api-de-dados/cadastrar-email";

/** Citam a variável e o endereço de cadastro, mas nunca o valor da chave (SANC-12). */
const MENSAGENS_CHAVE: Record<MotivoFalhaChave, string> = {
  ausente:
    `Não foi possível ${ACAO}: a chave da API do Portal da Transparência não está configurada. ` +
    `Defina a variável de ambiente ${VARIAVEL_CHAVE} no servidor MCP. ` +
    `A chave é gratuita e pode ser obtida em ${URL_CADASTRO_CHAVE}.`,
  recusada:
    `Não foi possível ${ACAO}: o Portal da Transparência recusou a chave de API. ` +
    `Confira o valor da variável de ambiente ${VARIAVEL_CHAVE}. ` +
    `Uma chave válida pode ser obtida em ${URL_CADASTRO_CHAVE}.`,
};
/**
 * Proteção contra laço infinito: no máximo 50 pedidos por cadastro. Com páginas de 15 itens,
 * isso só falha acima de 735 sanções, bem mais que o maior caso visto (68).
 */
const LIMITE_PAGINAS = 50;
/** O que a fonte põe numa data que ela não tem. */
const SEM_INFORMACAO = "Sem informação";
const DATA_DA_FONTE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const MULTA_DA_FONTE = /^\d{1,3}(\.\d{3})*,\d{2}$/;

/**
 * Só os campos usados, todos nullish. O zod descarta as chaves fora do schema, então `pessoa`,
 * `fonteSancao` (telefone e endereço) e `linkPublicacao` somem já aqui.
 */
const ItemPortal = z.object({
  tipoSancao: z.object({ descricaoResumida: z.string().nullish() }).nullish(),
  fundamentacao: z.array(z.object({ descricao: z.string().nullish() })).nullish(),
  valorMulta: z.string().nullish(),
  orgaoSancionador: z
    .object({
      nome: z.string().nullish(),
      siglaUf: z.string().nullish(),
      esfera: z.string().nullish(),
    })
    .nullish(),
  dataInicioSancao: z.string().nullish(),
  dataFimSancao: z.string().nullish(),
  numeroProcesso: z.string().nullish(),
  sancionado: z.object({ codigoFormatado: z.string().nullish() }).nullish(),
});

type ItemPortal = z.infer<typeof ItemPortal>;

const PaginaPortal = z.array(ItemPortal);

/** Um pedido de página, para o log. */
interface PedidoDePagina {
  cnpj: Cnpj;
  cadastro: Cadastro;
  pagina: number;
}

/** Um valor da fonte fora do formato conhecido. A mensagem nunca traz o valor recebido. */
class FormatoInesperado extends Error {}

/**
 * Busca as sanções do CNPJ no CEIS ou no CNEP, página por página, até a primeira página vazia.
 * Não para numa página com menos de 15 itens: se o portal diminuir o tamanho da página, nenhuma
 * sanção se perde.
 *
 * A chave é conferida a cada consulta, e não aqui: o servidor inicia sem ela (SANC-11).
 * `timeoutMs` (padrão `LIMITE_CONSULTA_MS`) vale para cada pedido, leitura do corpo incluída.
 * Não há nova tentativa. Qualquer falha, em qualquer página, derruba a consulta inteira: não há
 * resultado parcial (SANC-13).
 */
export function criarConsultaSancoesPortal(opcoes: {
  fetch: Fetch;
  chave: string | undefined;
  timeoutMs?: number;
}): ConsultaSancoesPort {
  const chave = (opcoes.chave ?? "").trim();
  const timeoutMs = opcoes.timeoutMs ?? LIMITE_CONSULTA_MS;

  /** As sanções de uma página. A chave vai só no cabeçalho, nunca na URL (SANC-12). */
  async function buscarPagina(pedido: PedidoDePagina): Promise<Sancao[]> {
    const { cnpj, cadastro, pagina } = pedido;
    const sinal = AbortSignal.timeout(timeoutMs);
    const falhaDeConexao = (erro: unknown) =>
      falha(pedido, sinal.aborted ? "tempo_esgotado" : "rede", descreverErro(erro));

    const url = `${URL_BASE}/${cadastro.toLowerCase()}?codigoSancionado=${cnpj}&pagina=${pagina}`;
    const resposta = await opcoes.fetch(url, { headers: { "chave-api-dados": chave }, signal: sinal }).catch((erro) => {
      throw falhaDeConexao(erro);
    });

    if (resposta.status === 401) {
      registrar(pedido, "chave recusada", "HTTP 401");
      throw new ChaveApiError({ motivo: "recusada", mensagem: MENSAGENS_CHAVE.recusada });
    }
    if (resposta.status === 429) {
      throw falha(pedido, "limite_requisicoes", "HTTP 429");
    }
    if (resposta.status !== 200) {
      throw falha(pedido, "resposta_http", `HTTP ${resposta.status}`);
    }

    // O mesmo sinal corta a leitura do corpo, se ela passar do limite.
    const corpo = await resposta.text().catch((erro) => {
      throw falhaDeConexao(erro);
    });

    let json: unknown;
    try {
      json = JSON.parse(corpo);
    } catch {
      // A mensagem do JSON.parse cita trechos do corpo, por isso não entra no log.
      throw falha(pedido, "resposta_invalida", "HTTP 200, corpo não é JSON");
    }

    const itens = PaginaPortal.safeParse(json);
    if (!itens.success) {
      // Só os caminhos dos campos, que vêm do schema; nunca os valores recebidos.
      const campos = itens.error.issues.map((issue) => issue.path.join(".") || "(raiz)").join(", ");
      throw falha(pedido, "resposta_invalida", `HTTP 200, fora do schema em ${campos}`);
    }

    try {
      return itens.data.map((item) => paraSancao(cnpj, cadastro, item));
    } catch (erro) {
      if (erro instanceof FormatoInesperado) {
        throw falha(pedido, "resposta_invalida", `HTTP 200, ${erro.message}`);
      }
      throw erro;
    }
  }

  return {
    async buscarSancoes(cnpj, cadastro) {
      if (!chave) {
        throw new ChaveApiError({ motivo: "ausente", mensagem: MENSAGENS_CHAVE.ausente });
      }
      const sancoes: Sancao[] = [];
      // As páginas vão uma de cada vez, porque o total não é conhecido.
      for (let pagina = 1; pagina <= LIMITE_PAGINAS; pagina++) {
        const daPagina = await buscarPagina({ cnpj, cadastro, pagina });
        if (daPagina.length === 0) {
          return sancoes;
        }
        sancoes.push(...daPagina);
      }
      throw falha(
        { cnpj, cadastro, pagina: LIMITE_PAGINAS },
        "resposta_invalida",
        `HTTP 200, a página ${LIMITE_PAGINAS} ainda veio com sanções`,
      );
    },
  };
}

/**
 * Uma linha no log com cadastro, CNPJ, página, motivo e detalhe (status ou causa).
 * Nunca a chave, os cabeçalhos ou o corpo da resposta (SANC-12).
 */
function registrar({ cnpj, cadastro, pagina }: PedidoDePagina, motivo: string, detalhe: string): void {
  console.error(
    `${FONTE}: falha ao consultar o ${cadastro} do CNPJ ${cnpj}, página ${pagina} (motivo: ${motivo}; ${detalhe})`,
  );
}

function falha(pedido: PedidoDePagina, motivo: MotivoFalhaFonte, detalhe: string): FonteIndisponivelError {
  registrar(pedido, motivo, detalhe);
  return new FonteIndisponivelError({ acao: ACAO, fonte: FONTE_NA_FRASE, motivo, detalhe });
}

function paraSancao(cnpj: Cnpj, cadastro: Cadastro, item: ItemPortal): Sancao {
  // Hoje o filtro da API é exato. Se ela passar a trazer outro CNPJ (a matriz, uma filial ou
  // tudo), a consulta falha em vez de atribuir a esta empresa sanções de outra.
  const sancionado = texto(item.sancionado?.codigoFormatado);
  if (sancionado !== undefined) {
    const conferido = validarCnpj(sancionado);
    if (!conferido.ok || conferido.cnpj !== cnpj) {
      throw new FormatoInesperado("sancionado.codigoFormatado diferente do CNPJ consultado");
    }
  }

  const orgao = semAusentes({
    nome: texto(item.orgaoSancionador?.nome),
    uf: texto(item.orgaoSancionador?.siglaUf),
    esfera: texto(item.orgaoSancionador?.esfera),
  });
  const fundamentacao = (item.fundamentacao ?? [])
    .map((fundamento) => texto(fundamento.descricao))
    .filter((descricao) => descricao !== undefined);

  return semAusentes({
    cadastro,
    tipo: texto(item.tipoSancao?.descricaoResumida),
    fundamentacaoLegal: fundamentacao.length > 0 ? fundamentacao : undefined,
    valorMulta: multa(item.valorMulta),
    orgaoSancionador: Object.keys(orgao).length > 0 ? orgao : undefined,
    dataInicio: data(item.dataInicioSancao),
    dataFim: data(item.dataFimSancao),
    numeroProcesso: texto(item.numeroProcesso),
  });
}

/**
 * `DD/MM/AAAA` vira `AAAA-MM-DD`. "Sem informação", vazio, null ou ausente viram ausente (SANC-08).
 * Outro formato lança erro em vez de virar "sem data": sem data de fim, uma sanção encerrada
 * apareceria como vigente.
 */
function data(valor: string | null | undefined): string | undefined {
  const limpo = texto(valor);
  if (limpo === undefined || limpo === SEM_INFORMACAO) {
    return undefined;
  }
  const partes = DATA_DA_FONTE.exec(limpo);
  if (!partes) {
    throw new FormatoInesperado("data em formato desconhecido");
  }
  const [, dia, mes, ano] = partes;
  return `${ano}-${mes}-${dia}`;
}

/**
 * `3.586.948,03` vira 3586948.03, em reais. "0,00", vazio, null ou ausente viram ausente: o CNEP
 * põe 0,00 em toda sanção que não é multa, e o CA-06 pede o campo ausente, não zero.
 */
function multa(valor: string | null | undefined): number | undefined {
  const limpo = texto(valor);
  if (limpo === undefined) {
    return undefined;
  }
  if (!MULTA_DA_FONTE.test(limpo)) {
    throw new FormatoInesperado("multa em formato desconhecido");
  }
  const reais = Number(limpo.replaceAll(".", "").replace(",", "."));
  return reais === 0 ? undefined : reais;
}
