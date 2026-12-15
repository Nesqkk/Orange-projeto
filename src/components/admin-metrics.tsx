"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CircleHelp, MailCheck, MailX, RefreshCw, UserPlus, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { analyticsEnabled } from "@/lib/analytics";

// Métricas de cadastro e origem dos leads (GET /api/admin/metrics?days=N, permissão metrics.view).

interface Totals {
  signups: number; verified: number; verifiedPercent: number; google: number; email: number;
  googlePercent: number; withSource: number; unsubscribed: number; unsubscribedTotal: number;
}
interface SourceRow { source: string | null; total: number; verified: number; share: number }
interface CampaignRow { source: string | null; campaign: string; total: number; verified: number }
interface ReferrerRow { referrer: string; total: number }
interface MetricsData {
  days: number; from: string; to: string; migrationPending: boolean; totals: Totals;
  daily: { day: string; total: number }[]; sources: SourceRow[]; campaigns: CampaignRow[]; referrers: ReferrerRow[];
}

const periods = [
  { days: 7, label: "7 dias" },
  { days: 30, label: "30 dias" },
  { days: 90, label: "90 dias" },
  { days: 365, label: "12 meses" },
];

const numberFormat = new Intl.NumberFormat("pt-BR");
const percentFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

async function errorMessage(response: Response) {
  const payload = await response.json().catch(() => null) as { message?: string } | null;
  return payload?.message ?? `Não foi possível carregar as métricas (erro ${response.status}).`;
}

function dayLabel(day: string, style: "short" | "long" = "short") {
  const date = new Date(`${day}T12:00:00Z`);
  return new Intl.DateTimeFormat("pt-BR", style === "short" ? { day: "2-digit", month: "short", timeZone: "UTC" } : { weekday: "long", day: "2-digit", month: "long", timeZone: "UTC" }).format(date);
}

function plural(total: number) {
  return `${numberFormat.format(total)} ${total === 1 ? "cadastro" : "cadastros"}`;
}

function percent(part: number, total: number) {
  return total ? `${percentFormat.format((part / total) * 100)}%` : "0%";
}

export function AdminMetrics() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<MetricsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);

  const load = useCallback(async (period: number) => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch(`/api/admin/metrics?days=${period}`, { cache: "no-store", signal: current.signal });
      if (!response.ok) throw new Error(await errorMessage(response));
      setData(await response.json() as MetricsData);
    } catch (caught) {
      if (current.signal.aborted) return;
      setError(caught instanceof Error && caught.message !== "Failed to fetch"
        ? caught.message
        : "Não foi possível conectar ao servidor. Tente atualizar em instantes.");
    } finally {
      if (!current.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(days);
    return () => controller.current?.abort();
  }, [days, load]);

  const totals = data?.totals;
  const showingOld = data !== null && data.days !== days;

  return <>
    <section className="customer-tools">
      <div className="filter-tabs" role="group" aria-label="Período das métricas">
        {periods.map((item) => <button key={item.days} type="button" aria-pressed={days === item.days} className={`filter-tab ${days === item.days ? "filter-tab-active" : ""}`} onClick={() => setDays(item.days)} disabled={loading && days === item.days}>{item.label}</button>)}
      </div>
      <div className="tool-actions">
        <button className="secondary-button" type="button" onClick={() => void load(days)} disabled={loading}>
          <RefreshCw size={15} className={loading ? "customer-refresh-spinning" : ""} /> {loading ? "Atualizando…" : "Atualizar"}
        </button>
      </div>
    </section>

    {error && <div className="notice-bar operation-error" role="alert">
      <CircleHelp size={16} /><span>{error}</span>
      <button type="button" className="icon-button" aria-label="Fechar aviso" onClick={() => setError("")}><X size={16} /></button>
    </div>}
    {/* Os números desta tela vêm do nosso banco e não dependem de GA4 nem de Pixel. Mas
        funil (de onde a pessoa veio, onde desistiu) depende, e sem ID no build nada é
        coletado — em silêncio. Este aviso existe para o silêncio não passar por "zero". */}
    {!analyticsEnabled && <div className="notice-bar" role="status">
      <CircleHelp size={16} /><span>
        A medição externa está <strong>desligada</strong>: o build saiu sem NEXT_PUBLIC_GA_ID e sem
        NEXT_PUBLIC_META_PIXEL_ID, então nenhum script de análise é carregado e nada de funil é coletado.
        Os números desta tela são do nosso banco e seguem valendo. Para ligar, veja a seção de medição no README.
      </span>
    </div>}
    {data?.migrationPending && <div className="notice-bar" role="status">
      <CircleHelp size={16} /><span>A origem dos cadastros (UTM e site) ainda não é gravada: rode a migration <strong>2026-11-28-04-utm.sql</strong> no phpMyAdmin, depois de um backup. Os outros números já valem.</span>
    </div>}

    {!data ? (
      <section className="content-panel full-panel">
        {loading
          ? <div className="operation-empty"><RefreshCw size={21} className="customer-refresh-spinning" /><strong>Carregando métricas</strong><span>Contando os cadastros do período.</span></div>
          : <div className="operation-empty"><CircleHelp size={22} /><strong>Não foi possível abrir as métricas</strong><span>{error || "Tente atualizar em instantes."}</span></div>}
      </section>
    ) : totals && <div aria-busy={loading} style={showingOld ? { opacity: .6 } : undefined}>
      <section className="metric-grid" aria-label="Resumo do período">
        <Stat icon={<UserPlus size={18} />} label="Cadastros" value={numberFormat.format(totals.signups)} note={`${dayLabel(data.from)} a ${dayLabel(data.to)}`} featured />
        <Stat icon={<MailCheck size={18} />} label="Confirmaram o e-mail" value={`${percentFormat.format(totals.verifiedPercent)}%`} note={`${numberFormat.format(totals.verified)} de ${numberFormat.format(totals.signups)}`} />
        <Stat icon={<GoogleMark />} label="Google x e-mail" value={`${numberFormat.format(totals.google)} · ${numberFormat.format(totals.email)}`} note={`${percentFormat.format(totals.googlePercent)}% entraram com Google`} />
        <Stat icon={<MailX size={18} />} label="Descadastrados" value={numberFormat.format(totals.unsubscribed)} note={`${numberFormat.format(totals.unsubscribedTotal)} no total, desde o início`} />
      </section>

      <DailyChart daily={data.daily} total={totals.signups} />

      <section className="overview-grid overview-grid-even" style={{ marginTop: 14 }}>
        <div className="content-panel">
          <div className="panel-heading">
            <div><p className="panel-kicker">Origem</p><h2>Cadastros por utm_source</h2></div>
            {!data.migrationPending && <span className="quiet-count">{percent(totals.withSource, totals.signups)} COM UTM</span>}
          </div>
          {data.migrationPending ? <p className="panel-empty">Disponível depois da migration.</p>
            : data.sources.length === 0 ? <p className="panel-empty">Nenhum cadastro no período.</p>
              : <DataTable caption="Cadastros por origem (utm_source)" head={["Origem", "Cadastros", "% do total", "Confirmaram"]} rows={data.sources.map((row) => [
                row.source ?? <em key="none">Sem UTM</em>, numberFormat.format(row.total), `${percentFormat.format(row.share)}%`, percent(row.verified, row.total),
              ])} />}
        </div>
        <div className="content-panel">
          <div className="panel-heading">
            <div><p className="panel-kicker">Campanhas</p><h2>Ranking por utm_campaign</h2></div>
          </div>
          {data.migrationPending ? <p className="panel-empty">Disponível depois da migration.</p>
            : data.campaigns.length === 0 ? <p className="panel-empty">Nenhum cadastro com utm_campaign no período. Use links como <code>?utm_source=instagram&amp;utm_campaign=lancamento</code>.</p>
              : <DataTable caption="Cadastros por campanha (utm_campaign)" head={["Campanha", "Origem", "Cadastros", "Confirmaram"]} rows={data.campaigns.map((row) => [
                row.campaign, row.source ?? "—", numberFormat.format(row.total), percent(row.verified, row.total),
              ])} />}
          {!data.migrationPending && data.referrers.length > 0 && <>
            <p className="panel-kicker" style={{ marginTop: 26 }}>Sem UTM, vindos de outro site</p>
            <DataTable caption="Cadastros sem UTM por site de origem" head={["Site", "Cadastros"]} rows={data.referrers.map((row) => [row.referrer, numberFormat.format(row.total)])} />
          </>}
        </div>
      </section>
    </div>}
  </>;
}

function Stat({ icon, label, value, note, featured }: { icon: ReactNode; label: string; value: string; note: string; featured?: boolean }) {
  return <article className={`metric-card ${featured ? "metric-featured" : ""}`} style={{ cursor: "default" }}>
    <span className="metric-top"><span className="metric-icon">{icon}</span></span>
    <span className="metric-label">{label}</span>
    <strong className="metric-value">{value}</strong>
    <span className="metric-note">{note}</span>
  </article>;
}

function GoogleMark() {
  return <svg viewBox="0 0 48 48" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M43.6 20.5H24v8h11.3C33.7 33.1 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" /></svg>;
}

function DataTable({ caption, head, rows }: { caption: string; head: string[]; rows: ReactNode[][] }) {
  return <div className="chart-table" style={{ overflowX: "auto" }}>
    <table>
      <caption style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>{caption}</caption>
      <thead><tr>{head.map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{rows.map((cells, index) => <tr key={index}>{cells.map((cell, cellIndex) => cellIndex === 0
        ? <th scope="row" key={cellIndex} style={{ fontWeight: 400, color: "var(--admin-text)", overflowWrap: "anywhere" }}>{cell}</th>
        : <td key={cellIndex} style={{ whiteSpace: "nowrap" }}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

// Uma barra por dia; acima de 60 dias, uma por semana (senão as barras somem no celular).
function DailyChart({ daily, total }: { daily: MetricsData["daily"]; total: number }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const weekly = daily.length > 60;
  const buckets = weekly
    ? Array.from({ length: Math.ceil(daily.length / 7) }, (_, index) => {
      const slice = daily.slice(index * 7, index * 7 + 7);
      return { day: slice[0].day, end: slice[slice.length - 1].day, total: slice.reduce((sum, item) => sum + item.total, 0) };
    })
    : daily.map((item) => ({ day: item.day, end: item.day, total: item.total }));
  const max = Math.max(1, ...buckets.map((item) => item.total));
  const top = max <= 4 ? max : Math.ceil(max / 4) * 4;
  const active = hovered === null ? null : buckets[hovered] ?? null;
  const label = (item: { day: string; end: string }) => weekly ? `Semana de ${dayLabel(item.day)} a ${dayLabel(item.end)}` : dayLabel(item.day, "long");
  const middle = buckets[Math.floor(buckets.length / 2)];

  return <section className="content-panel chart-panel">
    <div className="panel-heading">
      <div><p className="panel-kicker">Crescimento</p><h2>{weekly ? "Cadastros por semana" : "Cadastros por dia"}</h2></div>
      <div className="chart-headline"><strong>{numberFormat.format(total)}</strong><span>no período</span></div>
    </div>
    {total === 0 ? <p className="panel-empty">Nenhum cadastro no período escolhido.</p> : <>
      <div className="bar-chart" onMouseLeave={() => setHovered(null)}>
        <div className="bar-grid" aria-hidden="true">{[top, top / 2, 0].map((value) => <span key={value}><i>{Number.isInteger(value) ? value : value.toFixed(1)}</i></span>)}</div>
        <div className="bar-columns">
          {buckets.map((item, index) => (
            <button
              type="button"
              key={item.day}
              className={`bar-column ${hovered === index ? "bar-column-active" : ""}`}
              aria-label={`${label(item)}: ${plural(item.total)}`}
              onMouseEnter={() => setHovered(index)}
              onFocus={() => setHovered(index)}
              onBlur={() => setHovered(null)}
            >
              <span className="bar" style={{ height: item.total ? `${(item.total / top) * 100}%` : "0" }} />
            </button>
          ))}
        </div>
        {active && hovered !== null && <div className="bar-tooltip" style={{ left: `${Math.min(88, Math.max(12, ((hovered + .5) / buckets.length) * 100))}%` }} role="status">
          <span>{label(active)}</span><strong>{plural(active.total)}</strong>
        </div>}
      </div>
      <div className="bar-axis" aria-hidden="true"><span>{dayLabel(buckets[0].day)}</span>{middle && <span>{dayLabel(middle.day)}</span>}<span>{dayLabel(buckets[buckets.length - 1].end)}</span></div>
      <details className="chart-table">
        <summary>Ver os números em tabela</summary>
        <table><thead><tr><th scope="col">{weekly ? "Semana" : "Dia"}</th><th scope="col">Cadastros</th></tr></thead><tbody>{[...buckets].reverse().map((item) => <tr key={item.day}><td>{weekly ? `${dayLabel(item.day)} a ${dayLabel(item.end)}` : dayLabel(item.day)}</td><td>{item.total}</td></tr>)}</tbody></table>
      </details>
    </>}
  </section>;
}
