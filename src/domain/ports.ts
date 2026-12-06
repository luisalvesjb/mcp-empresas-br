import type { Cnpj } from "./cnpj.ts";
import type { Empresa } from "./empresa.ts";

export interface ConsultaCnpjPort {
  /** null se o CNPJ não existe na base; lança FonteIndisponivelError se a fonte falhar. */
  buscarPorCnpj(cnpj: Cnpj): Promise<Empresa | null>;
}
