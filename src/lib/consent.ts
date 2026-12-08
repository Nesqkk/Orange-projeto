// Consentimento para medição (Meta Pixel e GA4).
//
// O site é estático, então não existe cookie de servidor para guardar a escolha:
// ela fica no localStorage e vale 12 meses (prazo usual de revalidação do aviso).
// Enquanto não houver "granted", <Analytics /> não carrega nenhum script externo
// e nenhum evento é enviado — é isso que torna o aviso um pedido de permissão de
// verdade, e não um avisinho decorativo.
//
// A medição de origem do lead (src/lib/lead-source.ts) é de primeira parte, fica
// só no aparelho e viaja apenas junto do cadastro que a pessoa escolhe fazer:
// não passa por aqui, e está descrita na página /cookies.

export type ConsentChoice = "granted" | "denied";

const STORAGE_KEY = "orange-consent";
const MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

/** Evento de janela disparado quando a escolha muda, para a interface reagir na hora. */
export const CONSENT_EVENT = "orange:consent";

type Stored = { choice: ConsentChoice; at: number };

function read(): Stored | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Stored> | null;
    if (!parsed || typeof parsed.at !== "number") return null;
    if (parsed.choice !== "granted" && parsed.choice !== "denied") return null;
    // Escolha vencida: pergunta de novo.
    if (Date.now() - parsed.at > MAX_AGE_MS) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return { choice: parsed.choice, at: parsed.at };
  } catch {
    // Armazenamento bloqueado (aba anônima, bloqueio do navegador): sem escolha guardada.
    return null;
  }
}

/** "granted", "denied", ou null quando a pessoa ainda não respondeu. */
export function consentChoice(): ConsentChoice | null {
  return read()?.choice ?? null;
}

/** Verdadeiro só quando houve aceite explícito. É o que libera a medição. */
export function consentGranted(): boolean {
  return consentChoice() === "granted";
}

export function setConsent(choice: ConsentChoice): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ choice, at: Date.now() } satisfies Stored));
  } catch {
    // Sem armazenamento, a escolha vale só para esta visita.
  }
  window.dispatchEvent(new CustomEvent<ConsentChoice>(CONSENT_EVENT, { detail: choice }));
}

/** Apaga a escolha para o aviso aparecer de novo (usado pelo link "rever" na página /cookies). */
export function resetConsent(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nada a fazer.
  }
  window.dispatchEvent(new CustomEvent<ConsentChoice | null>(CONSENT_EVENT, { detail: null }));
}

/**
 * Remove os cookies de medição deste domínio depois de uma recusa ou mudança de ideia.
 * Não alcança os cookies de terceira parte da Meta (outro domínio) — só os que o
 * GA4 e o Pixel gravam em bebaorange.com (_ga, _ga_XXX, _gid, _fbp, _gcl_au).
 */
export function clearMeasurementCookies(): void {
  if (typeof document === "undefined") return;
  const names = document.cookie
    .split(";")
    .map((entry) => entry.split("=")[0]?.trim() ?? "")
    .filter((name) => /^(_ga|_gid|_gat|_fbp|_fbc|_gcl_au)/.test(name));

  const host = window.location.hostname;
  // Apaga no host exato e no domínio pai (.bebaorange.com), que é onde o GA grava.
  const domains = [undefined, host, `.${host}`, `.${host.split(".").slice(-2).join(".")}`];
  for (const name of names) {
    for (const domain of domains) {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domain ? `; domain=${domain}` : ""}`;
    }
  }
}
