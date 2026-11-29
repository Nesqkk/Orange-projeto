// Para onde mandar o cliente depois de entrar ou criar a conta (ex.: voltar para o checkout do Kit Founders).
// Fica no localStorage por 1 hora: sobrevive à ida ao Google (login social) e ao clique no link de confirmação
// do e-mail, que costuma abrir em outra aba. Só aceita caminhos do próprio site ("/..."), nunca outro domínio.

const CHAVE = "orange:depois-do-login";
const VALIDADE_MS = 60 * 60 * 1000;

function caminhoSeguro(valor: unknown): string | null {
  return typeof valor === "string" && /^\/(?![/\\])[\w\-./?=&%#]*$/.test(valor) ? valor : null;
}

export function lembrarDepoisDoLogin(caminho: string): void {
  const seguro = caminhoSeguro(caminho);
  if (!seguro) return;
  try { window.localStorage.setItem(CHAVE, JSON.stringify({ caminho: seguro, em: Date.now() })); } catch { /* aba anônima */ }
}

/** Devolve o caminho guardado (e apaga), ou null. */
export function pegarDepoisDoLogin(): string | null {
  try {
    const bruto = window.localStorage.getItem(CHAVE);
    if (!bruto) return null;
    window.localStorage.removeItem(CHAVE);
    const salvo = JSON.parse(bruto) as { caminho?: unknown; em?: unknown };
    if (typeof salvo.em !== "number" || Date.now() - salvo.em > VALIDADE_MS) return null;
    return caminhoSeguro(salvo.caminho);
  } catch {
    return null;
  }
}
