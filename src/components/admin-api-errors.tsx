"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Archive, Bell, Check, CircleHelp, RefreshCw, Search, TriangleAlert, X } from "lucide-react";
import { apiFetch } from "@/lib/api";

// Erros da API (GET /api/admin/errors) e arquivamento do log (POST /api/admin/errors/clear, só o dono).

type Level = "fatal" | "error" | "warning" | "notice" | "deprecated" | "info";
type Period = "24h" | "7d" | "all";

interface Occurrence { at: string | null; route: string | null; message: string; details: string[] }
interface Hint { title: string; action: string; migration: string | null }
interface ErrorGroup {
  id: string; level: Level; category: string; code: string | null; message: string; count: number;
  firstAt: string | null; lastAt: string | null; routes: string[]; occurrences: Occurrence[]; hint: Hint | null;
}
interface Report {
  file: { name: string; exists: boolean; writable: boolean; size: number; readBytes: number; truncated: boolean; archives: { name: string; size: number; modifiedAt: string }[] };
  summary: { total: number; last24h: number; lastAt: string | null; matching: number; groups: number };
  groups: ErrorGroup[];
  generatedAt: string;
  canClear?: boolean;
}

const levelLabel: Record<Level, string> = { fatal: "Fatal", error: "Erro", warning: "Aviso", notice: "Nota", deprecated: "Obsoleto", info: "Info" };
const categoryLabel: Record<string, string> = {
  database: "Banco", oauth: "Login Google", email: "E-mail", broadcast: "Comunicados", audit: "Auditoria", internal: "Interno", php: "PHP", other: "Outros",
};
const periods: { id: Period; label: string }[] = [{ id: "24h", label: "24 horas" }, { id: "7d", label: "7 dias" }, { id: "all", label: "Tudo" }];
const SEEN_KEY = "orange-admin-errors-seen";
const REFRESH_MS = 60_000;

async function errorMessage(response: Response) {
  const payload = await response.json().catch(() => null) as { message?: string } | null;
  return payload?.message ?? `Não foi possível concluir (erro ${response.status}).`;
}

function dateLabel(value: string | null) {
  if (!value) return "sem data";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}

function sizeLabel(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
}

function readSeen() {
  try { return window.localStorage.getItem(SEEN_KEY) ?? ""; } catch { return ""; }
}

function writeSeen(value: string) {
  try { window.localStorage.setItem(SEEN_KEY, value); } catch { /* navegador sem armazenamento: o aviso só não fica lembrado */ }
}

export function AdminApiErrors() {
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [period, setPeriod] = useState<Period>("7d");
  const [level, setLevel] = useState<"" | Level>("");
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [seen, setSeen] = useState("");
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const firstLoad = useRef(true);

  useEffect(() => { setSeen(readSeen()); }, []);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    const params = new URLSearchParams({ period });
    if (level) params.set("level", level);
    if (category) params.set("category", category);
    if (appliedSearch) params.set("q", appliedSearch);
    try {
      const response = await apiFetch(`/api/admin/errors?${params.toString()}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await errorMessage(response));
      const data = await response.json() as Report;
      setReport(data);
      if (!quiet) setError("");
      // Primeira visita neste navegador: o que já existe conta como visto, o aviso é só para o que vier depois.
      if (firstLoad.current) {
        firstLoad.current = false;
        if (!readSeen() && data.summary.lastAt) { writeSeen(data.summary.lastAt); setSeen(data.summary.lastAt); }
      }
    } catch (caught) {
      if (!quiet) setError(caught instanceof Error ? caught.message : "Não foi possível ler os erros da API.");
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [period, level, category, appliedSearch]);

  useEffect(() => { void load(); }, [load]);

  // Atualiza sozinho a cada minuto enquanto a tela está aberta e visível.
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(true); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  function markSeen() {
    const lastAt = report?.summary.lastAt ?? "";
    writeSeen(lastAt);
    setSeen(lastAt);
  }

  async function clearLog() {
    setClearing(true);
    setError("");
    setNotice("");
    try {
      const response = await apiFetch("/api/admin/errors/clear", { method: "POST" });
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json() as { message?: string; removed?: string[] };
      setNotice(`${result.message ?? "Log arquivado."}${result.removed?.length ? ` Arquivos antigos removidos: ${result.removed.length}.` : ""}`);
      setConfirmingClear(false);
      writeSeen("");
      setSeen("");
      void load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível arquivar o log.");
      setConfirmingClear(false);
    } finally {
      setClearing(false);
    }
  }

  const newCount = report && seen
    ? report.groups.reduce((total, group) => total + group.occurrences.filter((item) => item.at !== null && item.at > seen).length, 0)
    : 0;
  const hasNew = Boolean(report?.summary.lastAt && seen && report.summary.lastAt > seen);
  const filtered = Boolean(level || category || appliedSearch || period !== "7d");

  return <>
    {(error || notice) && <div className={`notice-bar ${error ? "operation-error" : ""}`} role={error ? "alert" : "status"}>
      {error ? <CircleHelp size={16} /> : <Check size={16} />}<span>{error || notice}</span>
      <button type="button" className="icon-button" aria-label="Fechar aviso" onClick={() => { setError(""); setNotice(""); }}><X size={16} /></button>
    </div>}
    {hasNew && <div className="notice-bar operation-error" role="alert">
      <Bell size={16} />
      <span>Erro novo desde sua última visita{newCount ? ` (${newCount} ${newCount === 1 ? "ocorrência" : "ocorrências"} no filtro atual)` : ""}. Último em {dateLabel(report?.summary.lastAt ?? null)}.</span>
      <button type="button" className="secondary-button compact-button" onClick={markSeen}>Marcar como visto</button>
    </div>}
    {report && report.file.exists && !report.file.writable && <div className="notice-bar operation-error" role="alert"><CircleHelp size={16} /><span>A pasta logs/ está sem permissão de escrita: a API pode não estar guardando os erros. Confira no Gerenciador de Arquivos.</span></div>}

    <section className="support-toolbar">
      <form className="search-field" onSubmit={(event) => { event.preventDefault(); setAppliedSearch(search.trim()); }}>
        <Search size={17} />
        <input aria-label="Buscar nos erros" type="search" placeholder="Buscar por mensagem, rota ou código" value={search} maxLength={120} onChange={(event) => setSearch(event.target.value)} onBlur={() => setAppliedSearch(search.trim())} />
      </form>
      <div className="filter-tabs" role="tablist" aria-label="Período">
        {periods.map((item) => <button key={item.id} type="button" role="tab" aria-selected={period === item.id} className={`filter-tab ${period === item.id ? "filter-tab-active" : ""}`} onClick={() => setPeriod(item.id)}>{item.label}</button>)}
      </div>
      <div className="tool-actions">
        <select aria-label="Gravidade" value={level} onChange={(event) => setLevel(event.target.value as "" | Level)}>
          <option value="">Toda gravidade</option>
          {(Object.keys(levelLabel) as Level[]).map((item) => <option key={item} value={item}>{levelLabel[item]}</option>)}
        </select>
        <select aria-label="Área" value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="">Todas as áreas</option>
          {Object.entries(categoryLabel).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <button className="secondary-button compact-button" type="button" onClick={() => void load()} disabled={loading}><RefreshCw size={15} className={loading ? "customer-refresh-spinning" : ""} /> Atualizar</button>
      </div>
    </section>

    <section className="content-panel full-panel">
      <div className="panel-heading">
        <div><p className="panel-kicker">Log da API</p><h2>Erros recentes</h2></div>
        <span className="history-actions">
          <span className="quiet-count">{report ? `${report.summary.last24h} EM 24H · ${report.summary.total} NO LOG` : "—"}</span>
          {report?.canClear !== false && <button type="button" className="secondary-button compact-button" disabled={!report?.file.exists || !report.file.size || clearing} title={report?.file.size ? undefined : "O log está vazio"} onClick={() => setConfirmingClear(true)}><Archive size={15} /> Limpar log</button>}
        </span>
      </div>

      {loading && !report ? <div className="operation-empty"><RefreshCw size={21} /><strong>Lendo o log</strong><span>Buscando os erros registrados pela API.</span></div>
        : !report ? <div className="operation-empty"><TriangleAlert size={22} /><strong>Não foi possível ler o log</strong><span>{error || "Tente atualizar em instantes."}</span></div>
          : report.groups.length === 0 ? <div className="operation-empty"><Check size={22} /><strong>{filtered ? "Nenhum erro com esses filtros" : "Nenhum erro nos últimos 7 dias"}</strong><span>{!report.file.exists ? "O arquivo de log ainda não existe: a API não registrou nada até agora." : filtered ? "Mude o período, a gravidade ou a busca." : "A API está rodando sem erros registrados."}</span></div>
            : <ul className="recent-list">{report.groups.map((group) => <li key={group.id}>
              <div className="history-row" style={{ alignItems: "flex-start" }}>
                <span className="recent-main">
                  <strong style={{ whiteSpace: "normal" }}>{group.hint?.title ?? group.message}</strong>
                  <small>{levelLabel[group.level]} · {categoryLabel[group.category] ?? group.category}{group.code ? ` · ${group.code}` : ""} · {group.count}× · último {dateLabel(group.lastAt)}{group.routes.length ? ` · ${group.routes.join(", ")}` : ""}</small>
                  {group.hint && <small style={{ whiteSpace: "normal" }}>{group.hint.action}</small>}
                  {group.hint && <small style={{ whiteSpace: "normal", overflowWrap: "anywhere" }}>{group.message}</small>}
                  <details className="chart-table">
                    <summary>Ver {group.occurrences.length} {group.occurrences.length === 1 ? "ocorrência" : "últimas ocorrências"}</summary>
                    <ul className="recent-list">{group.occurrences.map((item, index) => <li key={`${item.at ?? "x"}-${index}`}><div className="history-row"><span className="recent-main">
                      <small>{dateLabel(item.at)}{item.route ? ` · ${item.route}` : ""}</small>
                      <small style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{[item.message, ...item.details].join("\n")}</small>
                    </span></div></li>)}</ul>
                  </details>
                </span>
                <span className={`operation-status ${group.level === "fatal" || group.level === "error" ? "operation-status-open" : ""}`}>{levelLabel[group.level]}</span>
              </div>
            </li>)}</ul>}

      {report && <p className="panel-foot">
        Arquivo {report.file.name} · {sizeLabel(report.file.size)}{report.file.truncated ? ` · mostrando só o final (${sizeLabel(report.file.readBytes)})` : ""}
        {report.file.archives.length ? ` · ${report.file.archives.length} ${report.file.archives.length === 1 ? "arquivo antigo guardado" : "arquivos antigos guardados"}` : ""}
        {" · e-mails, tokens e senhas aparecem ocultos · atualiza sozinho a cada minuto."}
      </p>}
    </section>

    {confirmingClear && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !clearing) setConfirmingClear(false); }}>
      <section className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="errors-clear-title">
        <div className="modal-heading"><div><p className="panel-kicker">Limpar log</p><h2 id="errors-clear-title">Arquivar o log de erros?</h2></div><button type="button" className="icon-button" aria-label="Fechar" onClick={() => setConfirmingClear(false)} disabled={clearing}><X size={19} /></button></div>
        <p className="modal-copy">O arquivo atual ({report ? sizeLabel(report.file.size) : "—"}) é renomeado e guardado na pasta logs/; a lista recomeça vazia. Ficam guardados os 5 arquivos mais recentes. Só o dono da conta pode fazer isso.</p>
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={() => setConfirmingClear(false)} disabled={clearing}>Cancelar</button>
          <button type="button" className="primary-button" onClick={() => void clearLog()} disabled={clearing}><Archive size={16} /> {clearing ? "Arquivando…" : "Arquivar e limpar"}</button>
        </div>
      </section>
    </div>}
  </>;
}
