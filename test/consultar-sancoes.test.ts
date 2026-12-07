import { describe, expect, test } from "bun:test";
import { consultarSancoes, type RelatorioSancoes } from "../src/domain/consultar-sancoes.ts";
import { ChaveApiError, FonteIndisponivelError } from "../src/domain/erros.ts";
import type { ConsultaSancoesPort } from "../src/domain/ports.ts";
import type { Cadastro, Sancao } from "../src/domain/sancao.ts";

/** 06/12/2026 ao meio-dia em Brasília. */
const AGORA = new Date("2026-12-06T12:00:00-03:00");

/** O que a porta falsa faz para cada cadastro: devolve a lista ou lança o erro. */
type Respostas = Record<Cadastro, Sancao[] | Error>;

/** Porta falsa: guarda cada par (CNPJ, cadastro) recebido e responde conforme o cadastro. */
function portaFalsa(respostas: Respostas) {
  const chamadas: Array<[string, Cadastro]> = [];
  const porta: ConsultaSancoesPort = {
    async buscarSancoes(cnpj, cadastro) {
      chamadas.push([cnpj, cadastro]);
      const resposta = respostas[cadastro];
      if (resposta instanceof Error) {
        throw resposta;
      }
      return resposta;
    },
  };
  return { porta, chamadas };
}

/** Consulta e devolve o relatório. Qualquer outro resultado falha o teste. */
async function relatorioDe(
  porta: ConsultaSancoesPort,
  incluirEncerradas = false,
): Promise<RelatorioSancoes> {
  const resultado = await consultarSancoes({ cnpj: "11.222.333/0001-81", incluirEncerradas, agora: AGORA }, porta);
  if (resultado.tipo !== "consultada") {
    throw new Error(`esperava "consultada", veio ${JSON.stringify(resultado)}`);
  }
  return resultado.relatorio;
}

// Cenário do CA-04: fim ontem, fim hoje e sem data de fim.
const encerradaOntem: Sancao = {
  cadastro: "CEIS",
  tipo: "Suspensão",
  dataInicio: "2026-06-05",
  dataFim: "2026-12-05",
};
const terminaHoje: Sancao = {
  cadastro: "CEIS",
  tipo: "Impedimento/proibição de contratar com prazo determinado",
  dataInicio: "2026-06-06",
  dataFim: "2026-12-06",
};
const semFim: Sancao = {
  cadastro: "CNEP",
  tipo: "Multa",
  valorMulta: 1000,
  dataInicio: "2025-01-10",
};

const falhaDaFonte = new FonteIndisponivelError({
  acao: "consultar as sanções",
  fonte: "o Portal da Transparência",
  motivo: "resposta_http",
  detalhe: "HTTP 503",
});

describe("consultarSancoes", () => {
  test("CA-01: CNPJ inválido dá cnpj_invalido e a porta não é chamada", async () => {
    const { porta, chamadas } = portaFalsa({ CEIS: [terminaHoje], CNEP: [semFim] });

    const resultado = await consultarSancoes(
      { cnpj: "11.222.333/0001-82", incluirEncerradas: false, agora: AGORA },
      porta,
    );

    expect(resultado).toEqual({
      tipo: "cnpj_invalido",
      mensagem: "CNPJ inválido: os dígitos verificadores não conferem.",
    });
    expect(chamadas).toHaveLength(0);
  });

  test("CA-04: sem incluirEncerradas, traz só as vigentes e conta a encerrada omitida", async () => {
    const { porta, chamadas } = portaFalsa({ CEIS: [encerradaOntem, terminaHoje], CNEP: [semFim] });

    const relatorio = await relatorioDe(porta);

    expect(relatorio).toEqual({
      cnpj: "11.222.333/0001-81",
      dataConsulta: "2026-12-06",
      vigentes: [terminaHoje, semFim],
      encerradasOmitidas: 1,
    });
    expect(relatorio).not.toHaveProperty("encerradas");
    expect(chamadas).toEqual([
      ["11222333000181", "CEIS"],
      ["11222333000181", "CNEP"],
    ]);
  });

  test("CA-05: com incluirEncerradas, traz a encerrada separada e nada é omitido", async () => {
    const { porta } = portaFalsa({ CEIS: [encerradaOntem, terminaHoje], CNEP: [semFim] });

    const relatorio = await relatorioDe(porta, true);

    expect(relatorio).toEqual({
      cnpj: "11.222.333/0001-81",
      dataConsulta: "2026-12-06",
      vigentes: [terminaHoje, semFim],
      encerradas: [encerradaOntem],
    });
    expect(relatorio).not.toHaveProperty("encerradasOmitidas");
  });

  test("CA-08: duas encerradas e sem incluirEncerradas dá vigentes vazio e 2 omitidas", async () => {
    const outraEncerrada: Sancao = { cadastro: "CNEP", tipo: "Multa", dataFim: "2025-12-31" };
    const { porta } = portaFalsa({ CEIS: [encerradaOntem], CNEP: [outraEncerrada] });

    const relatorio = await relatorioDe(porta);

    expect(relatorio.vigentes).toEqual([]);
    expect(relatorio.encerradasOmitidas).toBe(2);
    expect(relatorio).not.toHaveProperty("encerradas");
  });

  test.each<[string, Respostas]>([
    ["o CEIS responde e o CNEP falha", { CEIS: [terminaHoje], CNEP: falhaDaFonte }],
    ["o CEIS falha e o CNEP responde", { CEIS: falhaDaFonte, CNEP: [semFim] }],
  ])("CA-12: %s dá falha_fonte, sem nenhuma sanção", async (_, respostas) => {
    const { porta } = portaFalsa(respostas);

    const resultado = await consultarSancoes(
      { cnpj: "11.222.333/0001-81", incluirEncerradas: true, agora: AGORA },
      porta,
    );

    expect(resultado).toEqual({ tipo: "falha_fonte", mensagem: falhaDaFonte.message });
  });

  test("porta lança ChaveApiError e o resultado é falha_chave com a mesma mensagem", async () => {
    const erro = new ChaveApiError({ motivo: "ausente", mensagem: "Chave de API ausente (texto de teste)." });
    const { porta } = portaFalsa({ CEIS: erro, CNEP: erro });

    const resultado = await consultarSancoes(
      { cnpj: "11.222.333/0001-81", incluirEncerradas: false, agora: AGORA },
      porta,
    );

    expect(resultado).toEqual({ tipo: "falha_chave", mensagem: erro.message });
  });

  test("porta lança outro erro e a promessa é rejeitada com esse erro", async () => {
    const erro = new Error("falha inesperada");
    const { porta } = portaFalsa({ CEIS: [terminaHoje], CNEP: erro });

    await expect(
      consultarSancoes({ cnpj: "11.222.333/0001-81", incluirEncerradas: false, agora: AGORA }, porta),
    ).rejects.toBe(erro);
  });

  test("sem sanções e sem incluirEncerradas, não há encerradas nem encerradasOmitidas", async () => {
    const { porta } = portaFalsa({ CEIS: [], CNEP: [] });

    const relatorio = await relatorioDe(porta);

    expect(relatorio).toEqual({ cnpj: "11.222.333/0001-81", dataConsulta: "2026-12-06", vigentes: [] });
    expect(relatorio).not.toHaveProperty("encerradas");
    expect(relatorio).not.toHaveProperty("encerradasOmitidas");
  });

  test("sem sanções e com incluirEncerradas, vigentes e encerradas vêm vazias", async () => {
    const { porta } = portaFalsa({ CEIS: [], CNEP: [] });

    const relatorio = await relatorioDe(porta, true);

    expect(relatorio).toEqual({
      cnpj: "11.222.333/0001-81",
      dataConsulta: "2026-12-06",
      vigentes: [],
      encerradas: [],
    });
    expect(relatorio).not.toHaveProperty("encerradasOmitidas");
  });

  test("vigentes saem da data de início mais recente para a mais antiga, sem data no fim e CEIS antes do CNEP no empate", async () => {
    const ceisAntiga: Sancao = { cadastro: "CEIS", numeroProcesso: "ceis-2024", dataInicio: "2024-01-01" };
    const ceisSemInicio: Sancao = { cadastro: "CEIS", numeroProcesso: "ceis-sem-inicio" };
    const ceisRecente: Sancao = { cadastro: "CEIS", numeroProcesso: "ceis-2026", dataInicio: "2026-03-01" };
    const cnepRecente: Sancao = { cadastro: "CNEP", numeroProcesso: "cnep-2026", dataInicio: "2026-03-01" };
    const cnepMeio: Sancao = { cadastro: "CNEP", numeroProcesso: "cnep-2025", dataInicio: "2025-05-05" };
    const { porta } = portaFalsa({
      CEIS: [ceisAntiga, ceisSemInicio, ceisRecente],
      CNEP: [cnepRecente, cnepMeio],
    });

    const relatorio = await relatorioDe(porta);

    expect(relatorio.vigentes).toEqual([ceisRecente, cnepRecente, cnepMeio, ceisAntiga, ceisSemInicio]);
  });

  test("encerradas seguem a mesma ordem das vigentes", async () => {
    const semInicio: Sancao = { cadastro: "CEIS", numeroProcesso: "sem-inicio", dataFim: "2025-01-01" };
    const antiga: Sancao = { cadastro: "CEIS", numeroProcesso: "antiga", dataInicio: "2020-01-01", dataFim: "2021-01-01" };
    const recente: Sancao = { cadastro: "CNEP", numeroProcesso: "recente", dataInicio: "2025-06-01", dataFim: "2026-06-01" };
    const { porta } = portaFalsa({ CEIS: [semInicio, antiga], CNEP: [recente] });

    const relatorio = await relatorioDe(porta, true);

    expect(relatorio.encerradas).toEqual([recente, antiga, semInicio]);
  });
});

describe("ChaveApiError", () => {
  test("é um Error e guarda o motivo e a mensagem recebida", () => {
    const erro = new ChaveApiError({ motivo: "recusada", mensagem: "Chave recusada (texto de teste)." });

    expect(erro).toBeInstanceOf(Error);
    expect(erro.motivo).toBe("recusada");
    expect(erro.message).toBe("Chave recusada (texto de teste).");
  });
});
