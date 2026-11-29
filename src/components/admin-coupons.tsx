"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Ban, Check, ChevronLeft, ChevronRight, CircleHelp, Gift, Plus, RefreshCw, Search, TicketPercent, X } from "lucide-react";
import { apiFetch } from "@/lib/api";

type CouponState = "ACTIVE" | "INACTIVE" | "SCHEDULED" | "EXPIRED" | "EXHAUSTED";
type StatusFilter = "all" | "active" | "expired" | "inactive";
type KindFilter = "all" | "manual" | "welcome";

interface Coupon {
  id: string; code: string; description: string | null; percentOff: number;
  validFrom: string | null; validUntil: string | null; validFromDate: string | null; validUntilDate: string | null;
  maxUses: number | null; usedCount: number; active: boolean; state: CouponState;
  batch: string | null; userId: string | null; userEmail: string | null; userName: string | null;
  createdByEmail: string | null; createdAt: string;
}

interface Welcome { confirmedCustomers: number; alreadyHave: number; eligible: number; percentOff: number; maxPerCall: number }

interface Listing {
  coupons: Coupon[]; total: number; page: number; perPage: number;
  summary: { total: number; active: number; batch: number; uses: number };
  welcome: Welcome;
}

interface Use {
  id: string; name: string | null; email: string | null; orderId: string | null; orderCode: string | null;
  orderTotalCents: number | null; amountOffCents: number; createdAt: string;
}

interface Draft { code: string; percentOff: string; description: string; validFrom: string; validUntil: string; maxUses: string; active: boolean }

const statusFilters: { id: StatusFilter; label: string }[] = [
  { id: "all", label: "Todos" }, { id: "active", label: "Valendo" }, { id: "expired", label: "Expirados" }, { id: "inactive", label: "Desativados" },
];

const stateLabel: Record<CouponState, string> = {
  ACTIVE: "Valendo", INACTIVE: "Desativado", SCHEDULED: "Agendado", EXPIRED: "Expirado", EXHAUSTED: "Esgotado",
};

const emptyDraft: Draft = { code: "", percentOff: "10", description: "", validFrom: "", validUntil: "", maxUses: "", active: true };

async function errorMessage(response: Response) {
  const payload = await response.json().catch(() => null) as { message?: string } | null;
  return payload?.message ?? `Não foi possível concluir (erro ${response.status}).`;
}

function shortDate(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(new Date(value));
}

function dateTime(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}

function money(cents: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}

function validityLabel(coupon: Coupon) {
  if (coupon.validUntil && coupon.validFrom) return `${shortDate(coupon.validFrom)} a ${shortDate(coupon.validUntil)}`;
  if (coupon.validUntil) return `até ${shortDate(coupon.validUntil)}`;
  if (coupon.validFrom) return `a partir de ${shortDate(coupon.validFrom)}`;
  return "Sem prazo";
}

function draftFrom(coupon: Coupon): Draft {
  return {
    code: coupon.code, percentOff: String(coupon.percentOff), description: coupon.description ?? "",
    validFrom: coupon.validFromDate ?? "", validUntil: coupon.validUntilDate ?? "",
    maxUses: coupon.maxUses === null ? "" : String(coupon.maxUses), active: coupon.active,
  };
}

export function AdminCoupons() {
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [kind, setKind] = useState<KindFilter>("all");
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [editing, setEditing] = useState<Coupon | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [confirmOff, setConfirmOff] = useState(false);
  const [uses, setUses] = useState<Use[] | null>(null);
  const [usesError, setUsesError] = useState("");

  const [validDays, setValidDays] = useState("60");
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [generating, setGenerating] = useState(false);

  // Busca espera a pessoa parar de digitar.
  useEffect(() => {
    const timer = window.setTimeout(() => { setQuery(search.trim()); setPage(1); }, 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ status, kind, page: String(page) });
      if (query) params.set("q", query);
      const response = await apiFetch(`/api/admin/coupons?${params.toString()}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await errorMessage(response));
      setListing(await response.json() as Listing);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível carregar os cupons.");
    } finally {
      setLoading(false);
    }
  }, [status, kind, page, query]);

  useEffect(() => { void load(); }, [load]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => ({ ...current, [key]: value }));

  async function loadUses(coupon: Coupon) {
    setUses(null); setUsesError("");
    try {
      const response = await apiFetch(`/api/admin/coupons/${coupon.id}/uses`, { cache: "no-store" });
      if (!response.ok) throw new Error(await errorMessage(response));
      setUses((await response.json() as { uses: Use[] }).uses);
    } catch (caught) {
      setUsesError(caught instanceof Error ? caught.message : "Não foi possível carregar os usos.");
    }
  }

  function openNew() {
    setEditing("new"); setDraft(emptyDraft); setFormError(""); setConfirmOff(false); setUses(null); setUsesError("");
  }

  function openCoupon(coupon: Coupon) {
    setEditing(coupon); setDraft(draftFrom(coupon)); setFormError(""); setConfirmOff(false);
    void loadUses(coupon);
  }

  function closeEditor() {
    if (saving) return;
    setEditing(null);
  }

  function replaceCoupon(updated: Coupon) {
    setListing((current) => current && { ...current, coupons: current.coupons.map((item) => item.id === updated.id ? updated : item) });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    setSaving(true); setFormError(""); setError(""); setNotice("");
    const body = {
      code: draft.code.trim(), percentOff: Number(draft.percentOff), description: draft.description.trim(),
      validFrom: draft.validFrom || null, validUntil: draft.validUntil || null,
      maxUses: draft.maxUses.trim() === "" ? null : Number(draft.maxUses), active: draft.active,
    };
    try {
      const response = await apiFetch(editing === "new" ? "/api/admin/coupons" : `/api/admin/coupons/${editing.id}`, {
        method: editing === "new" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json() as { coupon: Coupon; message: string };
      setNotice(result.message);
      setEditing(null);
      if (editing === "new") void load(); else replaceCoupon(result.coupon);
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Não foi possível salvar o cupom.");
    } finally {
      setSaving(false);
    }
  }

  async function deactivate(coupon: Coupon) {
    setSaving(true); setFormError(""); setError(""); setNotice("");
    try {
      const response = await apiFetch(`/api/admin/coupons/${coupon.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json() as { coupon: Coupon; message: string };
      replaceCoupon(result.coupon);
      setNotice(result.message);
      setEditing(null);
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Não foi possível desativar o cupom.");
      setConfirmOff(false);
    } finally {
      setSaving(false);
    }
  }

  async function generateWelcome(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setGenerating(true); setError(""); setNotice("");
    try {
      const response = await apiFetch("/api/admin/coupons/welcome-batch", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ validDays: Number(validDays) }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json() as { message: string };
      setNotice(result.message);
      setConfirmBatch(false);
      void load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível gerar os cupons.");
      setConfirmBatch(false);
    } finally {
      setGenerating(false);
    }
  }

  const welcome = listing?.welcome;
  const coupons = listing?.coupons ?? [];
  const pages = listing ? Math.max(1, Math.ceil(listing.total / listing.perPage)) : 1;
  const current = editing && editing !== "new" ? editing : null;
  const isBatch = !!current?.batch;
  const days = Number(validDays);
  const daysOk = Number.isInteger(days) && days >= 1 && days <= 365;
  const batchCount = welcome ? Math.min(welcome.eligible, welcome.maxPerCall) : 0;

  return <>
    {(error || notice) && <div className={`notice-bar ${error ? "operation-error" : ""}`} role={error ? "alert" : "status"}>
      {error ? <CircleHelp size={16} /> : <Check size={16} />}<span>{error || notice}</span>
      <button type="button" className="icon-button" aria-label="Fechar aviso" onClick={() => { setError(""); setNotice(""); }}><X size={16} /></button>
    </div>}

    <section className="content-panel">
      <div className="panel-heading">
        <div><p className="panel-kicker">LOTE DE BOAS-VINDAS</p><h2>Cupom de {welcome?.percentOff ?? 10}% para cada cliente confirmado</h2></div>
        <span className="quiet-count">{welcome ? `${welcome.alreadyHave} DE ${welcome.confirmedCustomers} JÁ TÊM` : "…"}</span>
      </div>
      {!welcome ? <p className="panel-empty">{loading ? "Carregando…" : "Não foi possível ver quantos clientes faltam."}</p> : <>
        <p className="modal-copy">
          {welcome.eligible === 0
            ? welcome.confirmedCustomers === 0 ? "Ainda não há clientes com e-mail confirmado." : "Todos os clientes confirmados já têm o cupom de boas-vindas."
            : `${welcome.eligible} ${welcome.eligible === 1 ? "cliente confirmado ainda não tem" : "clientes confirmados ainda não têm"} o cupom. Cada um recebe um código único, de uso único, que só vale na conta dele. Quem já tem não ganha outro.`}
        </p>
        <form className="form-row" onSubmit={(event) => { event.preventDefault(); setConfirmBatch(true); }}>
          <div className="field">
            <label htmlFor="welcome-days">Validade (dias a partir de hoje)</label>
            <input id="welcome-days" type="number" min={1} max={365} value={validDays} onChange={(event) => setValidDays(event.target.value)} />
            {!daysOk && <small className="field-hint">Use de 1 a 365 dias.</small>}
          </div>
          <div className="field">
            <label>&nbsp;</label>
            <button type="submit" className="primary-button" disabled={generating || welcome.eligible === 0 || !daysOk}>
              <Gift size={16} /> {generating ? "Gerando…" : welcome.eligible === 0 ? "Nada para gerar" : `Gerar ${batchCount} ${batchCount === 1 ? "cupom" : "cupons"}`}
            </button>
          </div>
        </form>
        <p className="form-footnote">Os códigos não são enviados por e-mail automaticamente: eles aparecem na lista abaixo (filtro “Boas-vindas”).{welcome.eligible > welcome.maxPerCall ? ` São gerados até ${welcome.maxPerCall} por clique.` : ""}</p>
      </>}
    </section>

    <section className="customer-tools">
      <label className="search-field">
        <Search size={17} />
        <input aria-label="Buscar cupom por código, descrição ou e-mail" type="search" placeholder="Buscar por código, descrição ou e-mail" value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      <div className="filter-tabs" role="tablist" aria-label="Filtrar por situação">
        {statusFilters.map((item) => <button key={item.id} type="button" role="tab" aria-selected={status === item.id} className={`filter-tab ${status === item.id ? "filter-tab-active" : ""}`} onClick={() => { setStatus(item.id); setPage(1); }}>{item.label}</button>)}
      </div>
      <div className="tool-actions">
        <select aria-label="Tipo de cupom" value={kind} onChange={(event) => { setKind(event.target.value as KindFilter); setPage(1); }}>
          <option value="all">Todos os tipos</option><option value="manual">Criados à mão</option><option value="welcome">Boas-vindas</option>
        </select>
        <button className="secondary-button" type="button" onClick={() => void load()} disabled={loading}><RefreshCw size={15} className={loading ? "customer-refresh-spinning" : ""} /> Atualizar</button>
        <button className="primary-button" type="button" onClick={openNew}><Plus size={16} /> Novo cupom</button>
      </div>
    </section>

    <section className="content-panel full-panel customer-panel">
      <div className="panel-heading">
        <div><p className="panel-kicker">MARKETING</p><h2>Cupons</h2></div>
        <span className="quiet-count">{listing ? `${listing.summary.active} VALENDO · ${listing.summary.uses} USOS` : "…"}</span>
      </div>
      <div className="customer-table-head"><span>CUPOM</span><span>VALIDADE</span><span>USOS</span><span>AÇÕES</span></div>
      {loading && !listing ? <div className="operation-empty customer-empty"><RefreshCw size={21} /><strong>Carregando cupons</strong><span>Buscando os cupons salvos.</span></div>
        : !listing ? <div className="operation-empty customer-empty"><TicketPercent size={23} /><strong>Não foi possível abrir os cupons</strong><span>{error || "Confira a conexão com o servidor e tente atualizar."}</span></div>
          : coupons.length === 0 ? <div className="operation-empty customer-empty"><TicketPercent size={23} /><strong>{listing.summary.total ? "Nenhum cupom com esse filtro" : "Nenhum cupom criado"}</strong><span>{listing.summary.total ? "Troque o filtro ou a busca." : "Crie um cupom à mão ou gere o lote de boas-vindas."}</span></div>
            : <div className="customer-list">{coupons.map((coupon) => <article className="customer-row" key={coupon.id}>
              <div className="customer-identity"><span className="customer-avatar"><TicketPercent size={17} /></span><span>
                <strong>{coupon.code} · {coupon.percentOff}%</strong>
                <small>{coupon.userEmail ? `Pessoal: ${coupon.userEmail}` : coupon.description || "Sem descrição"}</small>
                <span className="customer-tags"><em className={coupon.state === "ACTIVE" ? "tag-ok" : coupon.state === "SCHEDULED" ? "tag-warn" : ""}>{stateLabel[coupon.state]}</em>{coupon.batch && <em>Boas-vindas</em>}</span>
              </span></div>
              <time dateTime={coupon.validUntil ?? undefined}>{validityLabel(coupon)}</time>
              <span className="customer-ticket-count">{coupon.usedCount}{coupon.maxUses !== null ? ` de ${coupon.maxUses}` : ""} {coupon.usedCount === 1 && coupon.maxUses === null ? "uso" : "usos"}</span>
              <button type="button" className="customer-edit-button" onClick={() => openCoupon(coupon)}>Abrir</button>
            </article>)}</div>}
      {listing && pages > 1 && <div className="panel-foot history-actions">
        <button type="button" className="secondary-button compact-button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={15} /> Anterior</button>
        <span>Página {listing.page} de {pages} · {listing.total} cupons</span>
        <button type="button" className="secondary-button compact-button" disabled={page >= pages || loading} onClick={() => setPage((value) => value + 1)}>Próxima <ChevronRight size={15} /></button>
      </div>}
    </section>

    {editing && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeEditor(); }}>
      <section className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="coupon-modal-title">
        <div className="modal-heading">
          <div><p className="panel-kicker">{current ? stateLabel[current.state].toUpperCase() : "NOVO CUPOM"}</p><h2 id="coupon-modal-title">{current ? current.code : "Criar cupom"}</h2></div>
          <button className="icon-button" type="button" aria-label="Fechar" onClick={closeEditor} disabled={saving}><X size={19} /></button>
        </div>
        <form className="modal-form" onSubmit={save}>
          <div className="form-row">
            <div className="field"><label htmlFor="coupon-code">Código</label><input id="coupon-code" value={draft.code} onChange={(event) => set("code", event.target.value.toUpperCase())} maxLength={40} placeholder={current ? "" : "Em branco = gerar"} required={!!current} disabled={!!current && current.usedCount > 0} /></div>
            <div className="field"><label htmlFor="coupon-percent">Desconto (%)</label><input id="coupon-percent" type="number" min={1} max={100} value={draft.percentOff} onChange={(event) => set("percentOff", event.target.value)} required /></div>
          </div>
          {current && current.usedCount > 0 && <small className="field-hint">O código não muda depois do primeiro uso.</small>}
          <div className="field"><label htmlFor="coupon-description">Descrição (só a equipe vê)</label><input id="coupon-description" value={draft.description} onChange={(event) => set("description", event.target.value)} maxLength={160} placeholder="Ex.: Parceria academia Asa Sul" /></div>
          <div className="form-row">
            <div className="field"><label htmlFor="coupon-from">Vale a partir de</label><input id="coupon-from" type="date" value={draft.validFrom} onChange={(event) => set("validFrom", event.target.value)} /></div>
            <div className="field"><label htmlFor="coupon-until">Vale até (inclusive)</label><input id="coupon-until" type="date" value={draft.validUntil} min={draft.validFrom || undefined} onChange={(event) => set("validUntil", event.target.value)} /></div>
          </div>
          <div className="field"><label htmlFor="coupon-max">Limite de usos</label><input id="coupon-max" type="number" min={1} value={draft.maxUses} onChange={(event) => set("maxUses", event.target.value)} placeholder="Em branco = sem limite" disabled={isBatch} /><small className="field-hint">{isBatch ? `Cupom pessoal de ${current?.userEmail ?? "um cliente"}: vale um uso.` : "Conta um uso por pedido pago."}</small></div>
          <label className="form-footnote"><input type="checkbox" checked={draft.active} onChange={(event) => set("active", event.target.checked)} /> Cupom ativo</label>

          {current && <div className="field">
            <label>Usos ({current.usedCount})</label>
            {usesError ? <p className="customer-form-error" role="alert">{usesError}</p>
              : !uses ? <p className="panel-empty">Carregando usos…</p>
                : uses.length === 0 ? <p className="panel-empty">Ninguém usou este cupom ainda.</p>
                  : <ul className="recent-list">{uses.map((use) => <li key={use.id}><div className="history-row"><span className="recent-main">
                    <strong>{use.name || use.email || "Cliente sem conta"}</strong>
                    <small>{dateTime(use.createdAt)}{use.orderCode ? ` · pedido ${use.orderCode}` : use.orderId ? " · pedido" : ""}{use.amountOffCents ? ` · ${money(use.amountOffCents)} de desconto` : ""}</small>
                  </span></div></li>)}</ul>}
          </div>}

          {current && <p className="form-footnote">Criado em {dateTime(current.createdAt)}{current.createdByEmail ? ` por ${current.createdByEmail}` : ""}.</p>}
          {formError && <p className="customer-form-error" role="alert">{formError}</p>}
          <div className="modal-actions">
            {current?.active && <button type="button" className="secondary-button plan-remove" onClick={() => { if (confirmOff) void deactivate(current); else setConfirmOff(true); }} disabled={saving}><Ban size={15} /> {confirmOff ? "Confirmar desativação" : "Desativar"}</button>}
            <button className="secondary-button" type="button" onClick={closeEditor} disabled={saving}>Cancelar</button>
            <button className="primary-button" type="submit" disabled={saving}>{saving ? "Salvando…" : <><Check size={16} /> {current ? "Salvar" : "Criar cupom"}</>}</button>
          </div>
        </form>
      </section>
    </div>}

    {confirmBatch && welcome && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !generating) setConfirmBatch(false); }}>
      <section className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="welcome-confirm-title">
        <div className="modal-heading"><div><p className="panel-kicker">CONFIRMAR LOTE</p><h2 id="welcome-confirm-title">Gerar {batchCount} {batchCount === 1 ? "cupom" : "cupons"} de {welcome.percentOff}%?</h2></div><button type="button" className="icon-button" aria-label="Fechar" onClick={() => setConfirmBatch(false)} disabled={generating}><X size={19} /></button></div>
        <form className="modal-form" onSubmit={generateWelcome}>
          <p className="modal-copy">Cada cliente confirmado sem cupom ganha um código próprio, válido por {daysOk ? days : "?"} {days === 1 ? "dia" : "dias"} e de uso único. Dá para desativar depois, um por um.</p>
          <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setConfirmBatch(false)} disabled={generating}>Voltar</button><button type="submit" className="primary-button" disabled={generating || !daysOk}><Gift size={16} /> {generating ? "Gerando…" : "Gerar agora"}</button></div>
        </form>
      </section>
    </div>}
  </>;
}
