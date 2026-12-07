import type { Cnpj } from "./cnpj.ts";
import type { Empresa } from "./empresa.ts";
import type { Cadastro, Sancao } from "./sancao.ts";

export interface ConsultaCnpjPort {
  /** null se o CNPJ não existe na base; lança FonteIndisponivelError se a fonte falhar. */
  buscarPorCnpj(cnpj: Cnpj): Promise<Empresa | null>;
}

export interface ConsultaSancoesPort {
  /** Todas as sanções do CNPJ no cadastro, de todas as páginas. Lança ChaveApiError ou FonteIndisponivelError. */
  buscarSancoes(cnpj: Cnpj, cadastro: Cadastro): Promise<Sancao[]>;
}
