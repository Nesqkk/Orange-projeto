"use client";

import { useEffect, useState } from "react";
import { Bot, CircleHelp, Clock3, Hourglass, MessageSquareText, RefreshCw } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { readError, statusLabels, type TicketStatus } from "@/lib/support";

type Stats = {
  days: number;
  status: Record<TicketStatus, number>;
  created: number;
  firstResponse: { answered: number; medianMinutes: number | null; averageMinutes: number | null };
  bot: { talked: number; solved: number };
  waiting: { total: number; oldest: string | null };
  agents: { id: string; name: string | null; email: string; replies: number; tickets: number; openAssigned: number }[];
  intents: { id: string; title: string; hits: number; active: boolean }[];
};

function duration(minutes: number | null) {
  if (minutes === null) return "—";
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = minutes / 60;
  if (hours < 24) return `${hours < 10 ? hours.toFixed(1).replace(".", ",") : Math.round(hours)} h`;
  return `${Math.round(hours / 24)} d`;
}

function since(value: string | null) {
  return value ? duration((Date.now() - new Date(value).getTime()) / 60000) : "—";
}

export function SupportStats() {
  const [days, setDays] = useState(30);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load(period = days) {
    setLoading(true); setError("");
    try {
      const response = await apiFetch(`/api/admin/support/stats?days=${period}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await readError(response, "Não foi possível carregar o desempenho."));
      setStats(await response.json() as Stats);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível carregar o desempenho."); }
    finally { setLoading(false); }
  }

  useEffect(() => { void load(days); }, [days]); // eslint-disable-line react-hooks/exhaustive-deps

  const maxHits = Math.max(1, ...(stats?.intents.map((intent) => intent.hits) ?? [1]));
  const botShare = stats && stats.bot.talked ? Math.round((stats.bot.solved / stats.bot.talked) * 100) : null;

  return <>
    <section className="support-toolbar">
      <div className="segmented" role="group" aria-label="Período">
        {[7, 30, 90].map((value) => <button key={value} type="button" className={days === value ? "segmented-active" : ""} aria-pressed={days === value} onClick={() => setDays(value)}>{value} dias</button>)}
      </div>
      <button type="button" className="secondary-button" onClick={() => void load()} disabled={loading}><RefreshCw size={15} className={loading ? "customer-refresh-spinning" : ""} /> Atualizar</button>
    </section>
    {error && <div className="notice-bar operation-error" role="alert"><CircleHelp size={16} /><span>{error}</span></div>}
    {stats && <>
      <div className="metric-grid">
        <div className="metric-card metric-static"><span className="metric-top"><span className="metric-icon"><Hourglass size={19} /></span></span><span className="metric-label">Esperando a equipe agora</span><strong className="metric-value">{String(stats.waiting.total).padStart(2, "0")}</strong><span className="metric-note">{stats.waiting.total ? `Mais antigo há ${since(stats.waiting.oldest)}` : "Ninguém esperando"}</span></div>
        <div className="metric-card metric-static"><span className="metric-top"><span className="metric-icon"><MessageSquareText size={19} /></span></span><span className="metric-label">Conversas novas</span><strong className="metric-value">{String(stats.created).padStart(2, "0")}</strong><span className="metric-note">Nos últimos {stats.days} dias</span></div>
        <div className="metric-card metric-static"><span className="metric-top"><span className="metric-icon"><Clock3 size={19} /></span></span><span className="metric-label">1ª resposta da equipe</span><strong className="metric-value">{duration(stats.firstResponse.medianMinutes)}</strong><span className="metric-note">{stats.firstResponse.answered ? `Mediana de ${stats.firstResponse.answered} · média ${duration(stats.firstResponse.averageMinutes)}` : "Sem respostas no período"}</span></div>
        <div className="metric-card metric-static"><span className="metric-top"><span className="metric-icon"><Bot size={19} /></span></span><span className="metric-label">Resolvidas pelo bot</span><strong className="metric-value">{botShare === null ? "—" : `${botShare}%`}</strong><span className="metric-note">{stats.bot.talked ? `${stats.bot.solved} de ${stats.bot.talked} conversas com o bot` : "O bot não conversou no período"}</span></div>
      </div>

      <div className="overview-grid-even support-stats-grid">
        <section className="content-panel">
          <div className="panel-heading"><div><p className="panel-kicker">Equipe · {stats.days} dias</p><h2>Quem atendeu</h2></div></div>
          {stats.agents.length === 0 ? <p className="panel-empty">Ninguém da equipe tem a permissão de atender chamados.</p>
            : <table className="support-table"><thead><tr><th scope="col">Pessoa</th><th scope="col">Respostas</th><th scope="col">Conversas</th><th scope="col">Com ela agora</th></tr></thead>
              <tbody>{stats.agents.map((agent) => <tr key={agent.id}><td>{agent.name || agent.email}</td><td>{agent.replies}</td><td>{agent.tickets}</td><td>{agent.openAssigned}</td></tr>)}</tbody></table>}
        </section>
        <section className="content-panel">
          <div className="panel-heading"><div><p className="panel-kicker">Bot · desde o início</p><h2>Respostas mais usadas</h2></div></div>
          {stats.intents.length === 0 ? <p className="panel-empty">Nenhuma resposta cadastrada no bot.</p>
            : <div className="breakdown">{[...stats.intents].sort((a, b) => b.hits - a.hits).map((intent) => <div key={intent.id} className="breakdown-row">
              <span className="breakdown-label">{intent.title}{intent.active ? "" : " (pausada)"}</span>
              <span className="breakdown-track"><span style={{ width: `${(intent.hits / maxHits) * 100}%` }} /></span>
              <span className="breakdown-value">{intent.hits}</span>
            </div>)}</div>}
          <p className="field-hint support-stats-status">Agora na fila: {(Object.keys(statusLabels) as TicketStatus[]).map((key) => `${statusLabels[key].toLowerCase()} ${stats.status[key]}`).join(" · ")}</p>
        </section>
      </div>
    </>}
  </>;
}
