"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ChevronLeft, ChevronRight, CircleHelp, RefreshCw, ScrollText, Search, X } from "lucide-react";
import { apiFetch } from "@/lib/api";

interface Entry {
  id: string; action: string; actorId: string | null; actorEmail: string | null; actorName: string | null;
  targetType: string | null; targetId: string | null; details: Record<string, unknown> | null; ip: string | null; createdAt: string;
}

interface Listing {
  entries: Entry[]; total: number; page: number; perPage: number;
  actions: string[]; actors: { id: string; email: string | null; name: string | null }[]; targetTypes?: string[];
}

interface Filters { action: string; actor: string; targetType: string; targetId: string; from: string; to: string }

const emptyFilters: Filters = { action: "", actor: "", targetType: "", targetId: "", from: "", to: "" };

const actionLabels: Record<string, string> = {
  "staff.create": "Criou conta da equipe",
  "staff.update": "Editou conta da equipe",
  "staff.access": "Mudou nível ou permissões",
  "staff.block": "Bloqueou conta da equipe",
  "staff.unblock": "Desbloqueou conta da equipe",
  "staff.delete": "Excluiu conta da equipe",
  "customer.create": "Criou cliente",
  "customer.update": "Editou cliente",
  "customer.block": "Bloqueou cliente",
  "customer.unblock": "Desbloqueou cliente",
  "customer.delete": "Excluiu cliente",
  "customers.export": "Exportou clientes",
  "plan.create": "Criou plano",
  "plan.update": "Editou plano",
  "plan.delete": "Excluiu plano",
  "ticket.reply": "Respondeu chamado",
  "ticket.status": "Mudou status do chamado",
  "broadcast.create": "Criou comunicado",
  "broadcast.test": "Enviou teste de comunicado",
  "broadcast.send_batch": "Enviou lote de comunicado",
  "broadcast.cancel": "Cancelou comunicado",
  "emails.resend_verification": "Reenviou confirmação de e-mail",
  "logs.clear": "Limpou log de erros",
  "pickup.create": "Criou ponto de retirada",
  "pickup.update": "Editou ponto de retirada",
  "pickup.deactivate": "Desativou ponto de retirada",
  "pickup.delete": "Excluiu ponto de retirada",
  "machine.create": "Criou máquina",
  "machine.update": "Editou máquina",
  "machine.restock": "Reabasteceu máquina",
  "machine.delete": "Excluiu máquina",
  "coupon.create": "Criou cupom",
  "coupon.update": "Editou cupom",
  "coupon.deactivate": "Desativou cupom",
  "coupon.welcome_batch": "Gerou cupons de boas-vindas",
  "order.update": "Editou pedido",
  "order.deliver": "Marcou pedido como entregue",
  "order.payment_status": "Mudou pagamento do pedido",
  "order.payment_webhook": "Pagamento atualizado pelo gateway",
};

const groupLabels: Record<string, string> = {
  staff: "Equipe", customer: "Clientes", customers: "Clientes (exportação)", plan: "Planos", ticket: "Atendimento",
  broadcast: "Comunicados", emails: "E-mails", logs: "Erros da API", pickup: "Retirada", machine: "Máquinas",
  coupon: "Cupons", order: "Pedidos",
};

const targetLabels: Record<string, string> = {
  user: "Conta", plan: "Plano", ticket: "Chamado", broadcast: "Comunicado", log: "Log de erros", export: "Exportação",
  pickup_point: "Ponto de retirada", machine: "Máquina", coupon: "Cupom", coupon_batch: "Lote de cupons", order: "Pedido",
};

async function errorMessage(response: Response) {
  const payload = await response.json().catch(() => null) as { message?: string } | null;
  return payload?.message ?? `Não foi possível carregar (erro ${response.status}).`;
}

function dateLabel(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium" }).format(new Date(value));
}

function valueText(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "sim" : "não";
  if (Array.isArray(value)) return value.map(valueText).join(", ") || "nenhuma";
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if ("de" in record && "para" in record) return `${valueText(record.de)} → ${valueText(record.para)}`;
    return Object.entries(record).map(([key, item]) => `${key}: ${valueText(item)}`).join(", ");
  }
  return String(value);
}

function detailsText(details: Entry["details"]) {
  if (!details) return "";
  return Object.entries(details).map(([key, value]) => `${key}: ${valueText(value)}`).join(" · ");
}

export function AdminAudit() {
  const [draft, setDraft] = useState<Filters>(emptyFilters);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [page, setPage] = useState(1);
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams({ page: String(page), perPage: "25", tzOffset: String(new Date().getTimezoneOffset()) });
      for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
      const response = await apiFetch(`/api/admin/audit?${query.toString()}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await errorMessage(response));
      setListing(await response.json() as Listing);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível carregar o registro de ações.");
    } finally {
      setLoading(false);
    }
  }, [filters, page]);

  useEffect(() => { void load(); }, [load]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft.from && draft.to && draft.from > draft.to) {
      setError("A data inicial precisa ser antes da final.");
      return;
    }
    setPage(1);
    setFilters(draft);
  }

  function filterByTarget(entry: Entry) {
    if (!entry.targetType) return;
    const next = { ...filters, targetType: entry.targetType, targetId: entry.targetId ?? "" };
    setDraft(next);
    setFilters(next);
    setPage(1);
  }

  function clear() {
    setDraft(emptyFilters);
    setFilters(emptyFilters);
    setPage(1);
  }

  const groups = Array.from(new Set((listing?.actions ?? []).map((action) => action.split(".")[0])));
  const pages = listing ? Math.max(1, Math.ceil(listing.total / listing.perPage)) : 1;
  const filtered = Object.values(filters).some(Boolean);
  const entries = listing?.entries ?? [];

  return <>
    <form className="customer-tools" onSubmit={apply} aria-label="Filtrar registro de ações">
      <div className="tool-actions" style={{ flexWrap: "wrap" }}>
        <label className="operation-status-select"><span>Ação</span>
          <select value={draft.action} onChange={(event) => setDraft({ ...draft, action: event.target.value })}>
            <option value="">Todas</option>
            {groups.map((group) => <optgroup key={group} label={groupLabels[group] ?? group}>
              <option value={`${group}.*`}>Tudo de {groupLabels[group] ?? group}</option>
              {listing?.actions.filter((action) => action.split(".")[0] === group).map((action) => <option key={action} value={action}>{actionLabels[action] ?? action}</option>)}
            </optgroup>)}
          </select>
        </label>
        <label className="operation-status-select"><span>Pessoa</span>
          <select value={draft.actor} onChange={(event) => setDraft({ ...draft, actor: event.target.value })}>
            <option value="">Todas</option>
            {listing?.actors.map((actor) => <option key={actor.id} value={actor.id}>{actor.name ? `${actor.name} (${actor.email ?? "sem e-mail"})` : actor.email ?? actor.id}</option>)}
          </select>
        </label>
        <label className="operation-status-select"><span>Alvo</span>
          <select value={draft.targetType} onChange={(event) => setDraft({ ...draft, targetType: event.target.value, targetId: event.target.value ? draft.targetId : "" })}>
            <option value="">Todos</option>
            {(listing?.targetTypes ?? []).map((type) => <option key={type} value={type}>{targetLabels[type] ?? type}</option>)}
          </select>
        </label>
        <label className="operation-status-select"><span>ID do alvo</span>
          <input type="text" value={draft.targetId} maxLength={191} placeholder="opcional" autoComplete="off" spellCheck={false}
            onChange={(event) => setDraft({ ...draft, targetId: event.target.value.trim() })} />
        </label>
        <label className="operation-status-select"><span>De</span>
          <input type="date" value={draft.from} max={draft.to || undefined} onChange={(event) => setDraft({ ...draft, from: event.target.value })} />
        </label>
        <label className="operation-status-select"><span>Até</span>
          <input type="date" value={draft.to} min={draft.from || undefined} onChange={(event) => setDraft({ ...draft, to: event.target.value })} />
        </label>
      </div>
      <div className="tool-actions">
        {filtered && <button className="secondary-button" type="button" onClick={clear} disabled={loading}><X size={15} /> Limpar</button>}
        <button className="primary-button" type="submit" disabled={loading}><Search size={15} /> Filtrar</button>
        <button className="secondary-button" type="button" onClick={() => void load()} disabled={loading} aria-label="Atualizar">
          <RefreshCw size={15} className={loading ? "customer-refresh-spinning" : ""} />
        </button>
      </div>
    </form>

    {error && <div className="notice-bar operation-error" role="alert">
      <CircleHelp size={16} /><span>{error}</span>
      <button type="button" className="icon-button" aria-label="Fechar aviso" onClick={() => setError("")}><X size={16} /></button>
    </div>}

    <section className="content-panel full-panel customer-panel">
      <div className="panel-heading">
        <div><p className="panel-kicker">AUDITORIA</p><h2>Ações da equipe</h2></div>
        <span className="quiet-count">{String(listing?.total ?? 0).padStart(2, "0")} {listing?.total === 1 ? "REGISTRO" : "REGISTROS"}</span>
      </div>
      <div className="customer-table-head"><span>AÇÃO</span><span>QUANDO</span><span>PESSOA</span><span>IP</span></div>
      {loading && !listing ? <div className="operation-empty customer-empty"><RefreshCw size={21} /><strong>Carregando registro</strong><span>Buscando as ações feitas no painel.</span></div>
        : !listing ? <div className="operation-empty customer-empty"><ScrollText size={23} /><strong>Não foi possível abrir o registro</strong><span>{error || "Tente atualizar."}</span></div>
          : entries.length === 0 ? <div className="operation-empty customer-empty"><ScrollText size={23} /><strong>{filtered ? "Nada com esses filtros" : "Nenhuma ação registrada"}</strong><span>{filtered ? "Mude a ação, a pessoa, o alvo ou o período." : "Tudo o que a equipe alterar no painel aparece aqui."}</span></div>
            : <div className="customer-list" aria-busy={loading}>{entries.map((entry) => {
              const details = detailsText(entry.details);
              return <article className="customer-row" key={entry.id}>
                <div className="customer-identity"><span>
                  <strong>{actionLabels[entry.action] ?? entry.action}</strong>
                  {details && <small title={details}>{details}</small>}
                  <span className="customer-tags"><em>{entry.action}</em>{entry.targetType && <button type="button" onClick={() => filterByTarget(entry)} disabled={loading}
                    title={entry.targetId ? `Ver tudo sobre ${entry.targetId}` : "Ver tudo desse tipo"}
                    style={{ all: "unset", cursor: "pointer" }}><em>{targetLabels[entry.targetType] ?? entry.targetType}</em></button>}</span>
                </span></div>
                <time dateTime={entry.createdAt} style={{ paddingLeft: 0 }}>{dateLabel(entry.createdAt)}</time>
                <span>{entry.actorName || entry.actorEmail || "Sistema"}{entry.actorName && entry.actorEmail && <><br /><small>{entry.actorEmail}</small></>}</span>
                <span>{entry.ip ?? "—"}</span>
              </article>;
            })}</div>}
      {listing && listing.total > listing.perPage && <div className="panel-heading" style={{ marginTop: 16 }}>
        <span className="panel-foot" style={{ margin: 0 }}>Página {listing.page} de {pages}</span>
        <div className="history-actions">
          <button type="button" className="icon-button" aria-label="Página anterior" disabled={loading || page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={17} /></button>
          <button type="button" className="icon-button" aria-label="Próxima página" disabled={loading || page >= pages} onClick={() => setPage(page + 1)}><ChevronRight size={17} /></button>
        </div>
      </div>}
    </section>
  </>;
}
