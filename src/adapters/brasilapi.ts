import { z } from "zod";
import { formatarCnpj, type Cnpj } from "../domain/cnpj.ts";
import type { Empresa, Socio } from "../domain/empresa.ts";
import type { ConsultaCnpjPort } from "../domain/ports.ts";

/** Tipo próprio em vez de `typeof fetch`: o do Bun tem extras (`preconnect`) que um fake não teria. */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const URL_BASE = "https://brasilapi.com.br/api/cnpj/v1";

/**
 * Só os campos usados, todos nullish. O zod descarta as chaves fora do schema, então
 * `cnpj_cpf_do_socio`, `cpf_representante_legal` e afins somem já aqui (CNPJ-08).
 */
const RespostaBrasilApi = z.object({
  razao_social: z.string().nullish(),
  nome_fantasia: z.string().nullish(),
  descricao_situacao_cadastral: z.string().nullish(),
  data_inicio_atividade: z.string().nullish(),
  cnae_fiscal: z.number().int().nullish(),
  cnae_fiscal_descricao: z.string().nullish(),
  natureza_juridica: z.string().nullish(),
  porte: z.string().nullish(),
  capital_social: z.number().nullish(),
  municipio: z.string().nullish(),
  uf: z.string().nullish(),
  qsa: z
    .array(
      z.object({
        nome_socio: z.string().nullish(),
        qualificacao_socio: z.string().nullish(),
      }),
    )
    .nullish(),
});

type RespostaBrasilApi = z.infer<typeof RespostaBrasilApi>;

export function criarConsultaCnpjBrasilApi(opcoes: { fetch: Fetch }): ConsultaCnpjPort {
  return {
    async buscarPorCnpj(cnpj) {
      const resposta = await opcoes.fetch(`${URL_BASE}/${cnpj}`);
      const dados = RespostaBrasilApi.parse(await resposta.json());
      return paraEmpresa(cnpj, dados);
    },
  };
}

function paraEmpresa(cnpj: Cnpj, dados: RespostaBrasilApi): Empresa {
  const cnae = semAusentes({
    codigo: dados.cnae_fiscal == null ? undefined : String(dados.cnae_fiscal).padStart(7, "0"),
    descricao: texto(dados.cnae_fiscal_descricao),
  });

  return semAusentes({
    cnpj: formatarCnpj(cnpj),
    razaoSocial: texto(dados.razao_social),
    nomeFantasia: texto(dados.nome_fantasia),
    situacaoCadastral: texto(dados.descricao_situacao_cadastral),
    dataAbertura: texto(dados.data_inicio_atividade),
    cnaePrincipal: Object.keys(cnae).length > 0 ? cnae : undefined,
    naturezaJuridica: texto(dados.natureza_juridica),
    porte: texto(dados.porte),
    capitalSocial: dados.capital_social ?? undefined,
    municipio: texto(dados.municipio),
    uf: texto(dados.uf),
    // qsa ausente ou null: a fonte não informou, e `socios` some. qsa []: não há sócios.
    socios: dados.qsa?.flatMap((socio): Socio[] => {
      const nome = texto(socio.nome_socio);
      return nome === undefined ? [] : [semAusentes({ nome, qualificacao: texto(socio.qualificacao_socio) })];
    }),
  });
}

/** null, ausente ou só espaços viram ausente; o resto entra com trim (CNPJ-05). */
function texto(valor: string | null | undefined): string | undefined {
  const limpo = valor?.trim();
  return limpo ? limpo : undefined;
}

/** Remove as chaves com valor `undefined`, para o campo ficar ausente e não `undefined`. */
function semAusentes<T extends object>(objeto: T): T {
  return Object.fromEntries(Object.entries(objeto).filter(([, valor]) => valor !== undefined)) as T;
}
