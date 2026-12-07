import { z } from "zod";
import type { Cnpj } from "../domain/cnpj.ts";
import type { ConsultaSancoesPort } from "../domain/ports.ts";
import type { Cadastro, Sancao } from "../domain/sancao.ts";
import { semAusentes, texto, type Fetch } from "./comum.ts";

const URL_BASE = "https://api.portaldatransparencia.gov.br/api-de-dados";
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
});

type ItemPortal = z.infer<typeof ItemPortal>;

const PaginaPortal = z.array(ItemPortal);

/**
 * Busca as sanções do CNPJ no CEIS ou no CNEP, página por página, até a primeira página vazia.
 * Não para numa página com menos de 15 itens: se o portal diminuir o tamanho da página, nenhuma
 * sanção se perde.
 */
export function criarConsultaSancoesPortal(opcoes: { fetch: Fetch; chave: string | undefined }): ConsultaSancoesPort {
  const chave = (opcoes.chave ?? "").trim();

  /** Os itens de uma página. A chave vai só no cabeçalho, nunca na URL (SANC-12). */
  async function buscarPagina(cnpj: Cnpj, cadastro: Cadastro, pagina: number): Promise<ItemPortal[]> {
    const url = `${URL_BASE}/${cadastro.toLowerCase()}?codigoSancionado=${cnpj}&pagina=${pagina}`;
    const resposta = await opcoes.fetch(url, { headers: { "chave-api-dados": chave } });
    return PaginaPortal.parse(await resposta.json());
  }

  return {
    async buscarSancoes(cnpj, cadastro) {
      const sancoes: Sancao[] = [];
      // As páginas vão uma de cada vez, porque o total não é conhecido.
      for (let pagina = 1; pagina <= LIMITE_PAGINAS; pagina++) {
        const itens = await buscarPagina(cnpj, cadastro, pagina);
        if (itens.length === 0) {
          return sancoes;
        }
        sancoes.push(...itens.map((item) => paraSancao(cadastro, item)));
      }
      throw new Error(`a página ${LIMITE_PAGINAS} do ${cadastro} ainda veio com sanções`);
    },
  };
}

function paraSancao(cadastro: Cadastro, item: ItemPortal): Sancao {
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
    throw new Error("data em formato desconhecido");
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
    throw new Error("multa em formato desconhecido");
  }
  const reais = Number(limpo.replaceAll(".", "").replace(",", "."));
  return reais === 0 ? undefined : reais;
}
