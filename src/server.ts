import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { consultarCnpj, type ResultadoConsulta } from "./domain/consultar-cnpj.ts";
import { consultarSancoes, type RelatorioSancoes, type ResultadoSancoes } from "./domain/consultar-sancoes.ts";
import type { ConsultaCnpjPort, ConsultaSancoesPort } from "./domain/ports.ts";

const ERRO_INESPERADO_CNPJ = "Erro inesperado ao consultar o CNPJ. Tente de novo.";
const ERRO_INESPERADO_SANCOES = "Erro inesperado ao consultar as sanções. Tente de novo.";

/** O alcance da consulta e o que uma resposta sem sanções não atesta (TXT-01, TXT-02). */
const ALCANCE_DAS_SANCOES =
  "Esse resultado não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobriu só esses " +
  "dois cadastros e só esse CNPJ, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. Esses " +
  "cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como outros " +
  "cadastros públicos, certidões de regularidade e processos judiciais, não foram consultadas.";

// Sem regex nem tamanho: a validação fica no domínio, com mensagem em português. Um erro
// de schema sairia do zod, em inglês.
const CAMPO_CNPJ = z.string().describe("CNPJ com ou sem máscara. Ex.: 11.222.333/0001-81 ou 12.ABC.345/01DE-35");

/** As duas tools só leem dados públicos de fontes externas (SANC-14). */
const SOMENTE_LEITURA = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

/** `agora` existe para os testes fixarem a data a que "vigente" se refere. */
export function criarServidor({
  consultaCnpj,
  consultaSancoes,
  agora = () => new Date(),
}: {
  consultaCnpj: ConsultaCnpjPort;
  consultaSancoes: ConsultaSancoesPort;
  agora?: () => Date;
}): McpServer {
  const servidor = new McpServer({ name: "mcp-empresas-br", version: "0.1.0" });

  servidor.registerTool(
    "consultar_cnpj",
    {
      title: "Consultar CNPJ",
      description:
        "Consulta os dados cadastrais de uma empresa na Receita Federal pelo CNPJ: razão social, nome fantasia, " +
        "situação cadastral, data de abertura, CNAE principal, natureza jurídica, porte, capital social, município, " +
        "UF e sócios (nome e qualificação). Aceita CNPJ com ou sem máscara, numérico ou alfanumérico. Campos que a " +
        "fonte não informa não aparecem na resposta. Os dados vêm da base pública da Receita (via BrasilAPI) e " +
        "podem estar alguns dias desatualizados. Os dados cadastrais, inclusive a situação cadastral, não atestam " +
        "idoneidade nem regularidade fiscal.",
      inputSchema: { cnpj: CAMPO_CNPJ },
      annotations: SOMENTE_LEITURA,
    },
    async ({ cnpj }) => {
      try {
        return respostaDoCnpj(await consultarCnpj(cnpj, consultaCnpj));
      } catch (erro) {
        // Sem este catch, o SDK mandaria a `message` do erro ao agente.
        console.error("consultar_cnpj: erro inesperado", erro);
        return texto(ERRO_INESPERADO_CNPJ, { erro: true });
      }
    },
  );

  servidor.registerTool(
    "consultar_sancoes",
    {
      title: "Consultar sanções (CEIS e CNEP)",
      description:
        "Consulta as sanções de uma empresa pelo CNPJ em dois cadastros da CGU: o CEIS (Cadastro Nacional de " +
        "Empresas Inidôneas e Suspensas) e o CNEP (Cadastro Nacional de Empresas Punidas, da Lei Anticorrupção). " +
        "Para cada sanção traz cadastro, tipo, fundamentação legal, valor da multa, órgão sancionador (nome, UF e " +
        "esfera), datas de início e fim e número do processo. Por padrão, traz só as sanções vigentes e informa " +
        "quantas encerradas foram omitidas. Use incluirEncerradas para ver também as encerradas. Uma resposta sem " +
        "sanções não atesta idoneidade, regularidade nem ausência de impedimento. A consulta cobre só esses dois " +
        "cadastros e só o CNPJ informado, sem os outros estabelecimentos da empresa, como a matriz ou as filiais. " +
        "Esses cadastros trazem só as sanções que os órgãos sancionadores registram neles. Outras fontes, como " +
        "outros cadastros públicos, certidões de regularidade e processos judiciais, não são consultadas. Campos " +
        "que a fonte não informa não aparecem. Os dados vêm da API do Portal da Transparência e podem estar alguns " +
        "dias desatualizados.",
      inputSchema: {
        cnpj: CAMPO_CNPJ,
        // `.optional()`, e não `.default(false)`, para o parâmetro aparecer como opcional na listagem (CA-13).
        incluirEncerradas: z
          .boolean()
          .optional()
          .describe(
            "Se verdadeiro, traz também as sanções encerradas (com data de fim anterior a hoje), separadas das " +
              "vigentes. Padrão: falso.",
          ),
      },
      annotations: SOMENTE_LEITURA,
    },
    async ({ cnpj, incluirEncerradas }) => {
      try {
        const pedido = { cnpj, incluirEncerradas: incluirEncerradas ?? false, agora: agora() };
        return respostaDasSancoes(await consultarSancoes(pedido, consultaSancoes));
      } catch (erro) {
        // Sem este catch, o SDK mandaria a `message` do erro ao agente.
        console.error("consultar_sancoes: erro inesperado", erro);
        return texto(ERRO_INESPERADO_SANCOES, { erro: true });
      }
    },
  );

  return servidor;
}

function respostaDoCnpj(resultado: ResultadoConsulta): CallToolResult {
  switch (resultado.tipo) {
    case "encontrada":
      // Chaves `undefined` somem no stringify: campo não informado fica ausente (CNPJ-05).
      return texto(JSON.stringify(resultado.empresa, null, 2));
    case "nao_encontrada":
      // Não é erro (CNPJ-06).
      return texto(`Nenhuma empresa encontrada para o CNPJ ${resultado.cnpj}`);
    case "cnpj_invalido":
    case "falha_fonte":
      return texto(resultado.mensagem, { erro: true });
  }
}

function respostaDasSancoes(resultado: ResultadoSancoes): CallToolResult {
  switch (resultado.tipo) {
    case "consultada":
      // Nada encontrado não é erro (SANC-09).
      return texto(textoDoRelatorio(resultado.relatorio));
    case "cnpj_invalido":
    case "falha_chave":
    case "falha_fonte":
      return texto(resultado.mensagem, { erro: true });
  }
}

/**
 * O JSON do relatório, se houver sanção a mostrar. Senão, um texto que diz o que não foi encontrado
 * no CEIS e no CNEP e termina com o alcance da consulta e o que o resultado não atesta, sem afirmar
 * nada sobre a empresa em si (SANC-09, TXT-01, TXT-02).
 */
function textoDoRelatorio(relatorio: RelatorioSancoes): string {
  const { cnpj, vigentes, encerradas, encerradasOmitidas } = relatorio;
  if (vigentes.length > 0 || (encerradas !== undefined && encerradas.length > 0)) {
    return JSON.stringify(relatorio, null, 2);
  }
  if (encerradas !== undefined) {
    return `Nenhuma sanção, vigente ou encerrada, encontrada no CEIS e no CNEP para o CNPJ ${cnpj}. ${ALCANCE_DAS_SANCOES}`;
  }
  // Termina em ". ", e não no CNPJ: o grep do CA-08 (textos-idoneidade) toma uma linha que termina
  // no CNPJ por um texto antigo completo.
  const nadaVigente = `Nenhuma sanção vigente encontrada no CEIS e no CNEP para o CNPJ ${cnpj}. `;
  if (encerradasOmitidas === undefined) {
    return nadaVigente + ALCANCE_DAS_SANCOES;
  }
  // SANC-06: a resposta diz quantas encerradas ficaram de fora.
  const omitidas =
    encerradasOmitidas === 1
      ? "1 sanção encerrada foi omitida"
      : `${encerradasOmitidas} sanções encerradas foram omitidas`;
  return `${nadaVigente}${omitidas}; use incluirEncerradas: true para vê-las. ${ALCANCE_DAS_SANCOES}`;
}

/** Um único conteúdo de texto. `isError` só aparece quando é erro. */
function texto(mensagem: string, opcoes?: { erro: true }): CallToolResult {
  const content: CallToolResult["content"] = [{ type: "text", text: mensagem }];
  return opcoes?.erro ? { content, isError: true } : { content };
}
