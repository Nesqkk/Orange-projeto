// Origem do lead: guarda utm_source, utm_medium, utm_campaign e o site que trouxe a pessoa,
// para mandar junto no cadastro por e-mail e no login com Google (a API grava em users).
//
// captureLeadSource() lê a URL da chegada. Uma campanha nova (URL com utm_*) substitui a anterior;
// sem UTM, só o site de origem é guardado, e só se ainda não houver nada. Vale por 30 dias.
// Tudo em localStorage dentro de try/catch: em aba anônima ou com bloqueio, o cadastro segue sem origem.

export type LeadSource = { utmSource?: string; utmMedium?: string; utmCampaign?: string; referrer?: string };

const STORAGE_KEY = "orange:lead-source";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
// Mesmos limites das colunas (backend-php/src/metrics.php).
const LIMITS = { utmSource: 100, utmMedium: 100, utmCampaign: 150, referrer: 255 } as const;
const PARAMS = { utmSource: "utm_source", utmMedium: "utm_medium", utmCampaign: "utm_campaign" } as const;

type Stored = LeadSource & { at: number };

function clean(value: string | null | undefined, max: number): string | undefined {
  // Sem caracteres de controle; corta no limite em vez de travar o cadastro.
  const text = Array.from((value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim()).slice(0, max).join("").trim();
  return text || undefined;
}

function externalReferrer(): string | undefined {
  try {
    if (!document.referrer) return undefined;
    const host = new URL(document.referrer).hostname.toLowerCase().replace(/^www\./, "");
    const own = window.location.hostname.toLowerCase().replace(/^www\./, "");
    if (!host || host === own || host === "bebaorange.com" || host.endsWith(".bebaorange.com")) return undefined;
    return clean(host, LIMITS.referrer);
  } catch {
    return undefined;
  }
}

function readStored(): Stored | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Stored> | null;
    if (!parsed || typeof parsed.at !== "number" || Date.now() - parsed.at > MAX_AGE_MS) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    const source: Stored = { at: parsed.at };
    for (const key of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
      const value = typeof parsed[key] === "string" ? clean(parsed[key], LIMITS[key]) : undefined;
      if (value) source[key] = value;
    }
    return source;
  } catch {
    return null;
  }
}

function writeStored(source: Stored) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(source));
  } catch {
    // Armazenamento bloqueado: segue sem origem.
  }
}

/** Lê os UTM e o site de origem da página atual e guarda. Pode ser chamada em qualquer página. */
export function captureLeadSource(): void {
  if (typeof window === "undefined") return;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(window.location.search);
  } catch {
    return;
  }
  const fromUrl: LeadSource = {};
  for (const key of Object.keys(PARAMS) as (keyof typeof PARAMS)[]) {
    const value = clean(params.get(PARAMS[key]), LIMITS[key]);
    if (value) fromUrl[key] = value;
  }
  const referrer = externalReferrer();
  if (fromUrl.utmSource || fromUrl.utmMedium || fromUrl.utmCampaign) {
    writeStored({ ...fromUrl, ...(referrer ? { referrer } : {}), at: Date.now() });
    return;
  }
  if (referrer && !readStored()) writeStored({ referrer, at: Date.now() });
}

/** Origem guardada (já capturando a página atual), ou undefined se não houver nada. */
export function getLeadSource(): LeadSource | undefined {
  captureLeadSource();
  const stored = readStored();
  if (!stored) return undefined;
  const source: LeadSource = {};
  for (const key of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    if (stored[key]) source[key] = stored[key];
  }
  return Object.keys(source).length ? source : undefined;
}

/** Mesma origem como query string para o link do login com Google ("" quando não há). */
export function leadSourceQuery(): string {
  const source = getLeadSource();
  if (!source) return "";
  const query = new URLSearchParams();
  if (source.utmSource) query.set("utm_source", source.utmSource);
  if (source.utmMedium) query.set("utm_medium", source.utmMedium);
  if (source.utmCampaign) query.set("utm_campaign", source.utmCampaign);
  if (source.referrer) query.set("ref", source.referrer);
  return query.toString();
}
