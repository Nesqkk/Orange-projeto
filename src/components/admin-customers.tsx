"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, CircleHelp, Pencil, RefreshCw, Search, UserRound, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { AdminExportButton, type ExportStatus } from "@/components/admin-export-button";
import { Lock, LockOpen, Plus, Trash2 } from "lucide-react";

type Customer = {
  id: string;
  name: string | null;
  email: string;
  createdAt: string;
  emailVerified?: boolean;
  mfaEnabled?: boolean;
  google?: boolean;
  disabledAt?: string | null;
  lastTicketAt?: string | null;
  _count: { tickets: number };
};

type Filter = "ALL" | "VERIFIED" | "PENDING" | "GOOGLE";
const filters: { id: Filter; label: string; test: (customer: Customer) => boolean }[] = [
  { id: "ALL", label: "Todos", test: () => true },
  { id: "VERIFIED", label: "Confirmados", test: (customer) => customer.emailVerified === true },
  { id: "PENDING", label: "Pendentes", test: (customer) => customer.emailVerified === false },
  { id: "GOOGLE", label: "Com Google", test: (customer) => customer.google === true },
];

// O CSV agora sai da API (todos os clientes do filtro, com auditoria): ver admin-export-button.tsx.
const exportStatus: Record<Filter, ExportStatus> = { ALL: "", VERIFIED: "confirmed", PENDING: "unconfirmed", GOOGLE: "google" };

async function responseError(response: Response) {
  const body = await response.text().catch(() => "");
  let payload: { message?: string | string[] } | null = null;
  try { payload = body ? JSON.parse(body) as { message?: string | string[] } : null; } catch {}
  if (Array.isArray(payload?.message)) return payload.message[0];
  return payload?.message ?? `Não foi possível concluir a operação (erro ${response.status}).`;
}

async function responseJson<T>(response: Response): Promise<T> {
  const body = await response.text();
  if (!body.trim()) throw new Error("O servidor retornou uma resposta vazia. Tente novamente.");
  try { return JSON.parse(body) as T; }
  catch { throw new Error("O servidor retornou dados inválidos. Tente novamente."); }
}

function dateLabel(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium" }).format(new Date(value));
}

export function AdminCustomers() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");
  const [editing, setEditing] = useState<Customer | "new" | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verified, setVerified] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [canManage, setCanManage] = useState(false);
  const [removing, setRemoving] = useState<Customer | null>(null);
  const [busyId, setBusyId] = useState("");

  // Quem não tem "customers.manage" vê a lista sem os botões (a API checa de novo em cada ação).
  useEffect(() => {
    let active = true;
    apiFetch("/api/auth/me", { cache: "no-store" })
      .then((response) => response.ok ? response.json() as Promise<{ permissions?: string[] }> : null)
      .then((me) => { if (active) setCanManage(me?.permissions?.includes("customers.manage") === true); })
      .catch(() => { if (active) setCanManage(false); });
    return () => { active = false; };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch("/api/admin/customers", { cache: "no-store" });
      if (!response.ok) throw new Error(await responseError(response));
      setCustomers(await responseJson<Customer[]>(response));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível carregar os clientes.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const visibleCustomers = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pt-BR");
    const test = filters.find((item) => item.id === filter)?.test ?? (() => true);
    return customers.filter((customer) => test(customer)
      && (!term || `${customer.name ?? ""} ${customer.email}`.toLocaleLowerCase("pt-BR").includes(term)));
  }, [customers, search, filter]);

  function openEditor(customer: Customer | "new") {
    setEditing(customer);
    setName(customer === "new" ? "" : customer.name ?? "");
    setEmail(customer === "new" ? "" : customer.email);
    setPassword("");
    setVerified(customer === "new" ? true : customer.emailVerified === true);
    setFormError("");
  }

  async function saveCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const creating = editing === "new";
    setSaving(true);
    setFormError("");
    setNotice("");
    try {
      const payload: Record<string, unknown> = { name: name.trim(), email: email.trim(), emailVerified: verified };
      if (creating) payload.password = password;
      const response = await apiFetch(creating ? "/api/admin/customers" : `/api/admin/customers/${editing.id}`, {
        method: creating ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const saved = await responseJson<Customer>(response);
      setCustomers((current) => creating ? [saved, ...current] : current.map((customer) => customer.id === saved.id ? saved : customer));
      setEditing(null);
      setNotice(creating ? `Cliente ${saved.email} criado. Passe a senha inicial por um canal seguro.` : "Cadastro do cliente atualizado.");
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Não foi possível salvar o cliente.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleBlock(customer: Customer) {
    setBusyId(customer.id);
    setError("");
    setNotice("");
    try {
      const response = await apiFetch(`/api/admin/customers/${customer.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ disabled: !customer.disabledAt }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const updated = await responseJson<Customer>(response);
      setCustomers((current) => current.map((item) => item.id === updated.id ? updated : item));
      setNotice(updated.disabledAt ? `${updated.email} foi bloqueado e saiu da conta.` : `${updated.email} pode entrar de novo.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível mudar o bloqueio.");
    } finally {
      setBusyId("");
    }
  }

  async function confirmRemove() {
    if (!removing) return;
    setBusyId(removing.id);
    setFormError("");
    try {
      const response = await apiFetch(`/api/admin/customers/${removing.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error(await responseError(response));
      setCustomers((current) => current.filter((item) => item.id !== removing.id));
      setNotice(`Cliente ${removing.email} excluído.`);
      setRemoving(null);
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Não foi possível excluir o cliente.");
    } finally {
      setBusyId("");
    }
  }

  return <>
    <section className="customer-tools">
      <label className="search-field">
        <Search size={17} />
        <input aria-label="Buscar cliente por nome ou e-mail" type="search" placeholder="Buscar cliente por nome ou e-mail" value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      <div className="filter-tabs" role="tablist" aria-label="Filtrar clientes">
        {filters.map((item) => <button key={item.id} type="button" role="tab" aria-selected={filter === item.id} className={`filter-tab ${filter === item.id ? "filter-tab-active" : ""}`} onClick={() => setFilter(item.id)}>{item.label}<span>{customers.filter(item.test).length}</span></button>)}
      </div>
      <div className="tool-actions">
        <AdminExportButton search={search} status={exportStatus[filter]} />
        <button className="secondary-button" type="button" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} className={loading ? "customer-refresh-spinning" : ""} /> Atualizar
        </button>
      </div>
    </section>

    {(error || notice) && <div className={`notice-bar ${error ? "operation-error" : ""}`} role={error ? "alert" : "status"}>
      {error ? <CircleHelp size={16} /> : <Check size={16} />}<span>{error || notice}</span>
      <button type="button" className="icon-button" aria-label="Fechar aviso" onClick={() => { setError(""); setNotice(""); }}><X size={16} /></button>
    </div>}

    <section className="content-panel full-panel customer-panel">
      <div className="panel-heading">
        <div><p className="panel-kicker">RELACIONAMENTO</p><h2>Clientes cadastrados</h2></div>
        <div className="history-actions">
          <span className="quiet-count">{String(customers.length).padStart(2, "0")} CLIENTES</span>
          {canManage && <button type="button" className="customer-edit-button" onClick={() => openEditor("new")} disabled={loading}><Plus size={14} /> Novo cliente</button>}
        </div>
      </div>
      <div className="customer-table-head"><span>CLIENTE</span><span>CADASTRO</span><span>ATENDIMENTOS</span><span>AÇÕES</span></div>
      {loading ? <div className="operation-empty customer-empty"><RefreshCw size={21} /><strong>Carregando clientes</strong><span>Buscando os cadastros salvos no sistema.</span></div>
        : error && customers.length === 0 ? <div className="operation-empty customer-empty"><UserRound size={23} /><strong>Não foi possível abrir os clientes</strong><span>Confira a conexão com o servidor e tente atualizar.</span></div>
          : visibleCustomers.length === 0 ? <div className="operation-empty customer-empty"><UserRound size={23} /><strong>{customers.length ? "Nenhum cliente encontrado" : "Nenhum cliente cadastrado"}</strong><span>{customers.length ? "Tente buscar por outro nome ou e-mail." : "Os clientes que criarem uma conta aparecerão aqui."}</span></div>
            : <div className="customer-list">{visibleCustomers.map((customer) => <article className="customer-row" key={customer.id}>
              <div className="customer-identity"><span className="customer-avatar"><UserRound size={17} /></span><span><strong>{customer.name || "Sem nome"}</strong><small>{customer.email}</small><span className="customer-tags">{customer.emailVerified !== undefined && <em className={customer.emailVerified ? "tag-ok" : "tag-warn"}>{customer.emailVerified ? "Confirmado" : "Pendente"}</em>}{customer.google && <em>Google</em>}{customer.mfaEnabled && <em>2 etapas</em>}{customer.disabledAt && <em className="tag-warn">Bloqueado</em>}</span></span></div>
              <time dateTime={customer.createdAt}>{dateLabel(customer.createdAt)}</time>
              <span className="customer-ticket-count">{customer._count.tickets} {customer._count.tickets === 1 ? "solicitação" : "solicitações"}</span>
              {canManage ? <div className="history-actions">
                <button type="button" className="customer-edit-button" onClick={() => openEditor(customer)} disabled={busyId === customer.id}><Pencil size={14} /> Editar</button>
                <button type="button" className="customer-edit-button" onClick={() => void toggleBlock(customer)} disabled={busyId === customer.id}>
                  {customer.disabledAt ? <><LockOpen size={14} /> Desbloquear</> : <><Lock size={14} /> Bloquear</>}
                </button>
                <button type="button" className="customer-edit-button plan-remove" onClick={() => { setRemoving(customer); setFormError(""); }} disabled={busyId === customer.id} aria-label={`Excluir ${customer.email}`}><Trash2 size={14} /></button>
              </div> : <span />}
            </article>)}</div>}
    </section>

    {editing && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setEditing(null); }}>
      <section className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="customer-modal-title">
        <div className="modal-heading"><div><p className="panel-kicker">CADASTRO DE CLIENTE</p><h2 id="customer-modal-title">{editing === "new" ? "Novo cliente" : "Editar cliente"}</h2></div><button className="icon-button" type="button" aria-label="Fechar" onClick={() => setEditing(null)} disabled={saving}><X size={19} /></button></div>
        <form className="modal-form" onSubmit={saveCustomer}>
          <label htmlFor="customer-name">Nome do cliente</label>
          <input id="customer-name" autoComplete="off" maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="Nome" />
          <label htmlFor="customer-email">E-mail de acesso</label>
          <input id="customer-email" type="email" autoComplete="off" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
          {editing !== "new" && email.trim().toLowerCase() !== editing.email && <p className="field-hint">Trocar o e-mail encerra as sessões abertas do cliente.</p>}
          {editing === "new" && <>
            <label htmlFor="customer-password">Senha inicial</label>
            <input id="customer-password" type="text" autoComplete="new-password" required minLength={12} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Mínimo de 12 caracteres" />
          </>}
          <label className={`choice-chip ${verified ? "choice-active" : ""}`}>
            <input type="checkbox" checked={verified} onChange={(event) => setVerified(event.target.checked)} />
            <strong>E-mail confirmado</strong><small>Sem isso o cliente não consegue entrar até clicar no link de confirmação.</small>
          </label>
          {formError && <p className="customer-form-error" role="alert">{formError}</p>}
          <div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setEditing(null)} disabled={saving}>Cancelar</button><button className="primary-button" type="submit" disabled={saving}>{saving ? "Salvando…" : <><Check size={16} /> {editing === "new" ? "Criar cliente" : "Salvar cliente"}</>}</button></div>
        </form>
      </section>
    </div>}

    {removing && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busyId) setRemoving(null); }}>
      <section className="modal-dialog" role="alertdialog" aria-modal="true" aria-labelledby="customer-remove-title">
        <div className="modal-heading"><div><p className="panel-kicker">EXCLUIR CLIENTE</p><h2 id="customer-remove-title">Excluir {removing.name || removing.email}?</h2></div><button className="icon-button" type="button" aria-label="Fechar" onClick={() => setRemoving(null)} disabled={!!busyId}><X size={19} /></button></div>
        <p className="modal-copy">{removing._count.tickets === 0
          ? <>A conta <strong>{removing.email}</strong> será apagada para sempre.</>
          : <>A conta <strong>{removing.email}</strong> e {removing._count.tickets === 1 ? "a solicitação de atendimento dela" : `as ${removing._count.tickets} solicitações de atendimento dela`} serão apagadas para sempre.</>} Para só impedir o acesso, use Bloquear.</p>
        {formError && <p className="customer-form-error" role="alert">{formError}</p>}
        <div className="modal-actions">
          <button className="secondary-button" type="button" onClick={() => setRemoving(null)} disabled={!!busyId}>Cancelar</button>
          <button className="danger-button" type="button" onClick={() => void confirmRemove()} disabled={!!busyId}>{busyId ? "Excluindo…" : <><Trash2 size={16} /> Excluir cliente</>}</button>
        </div>
      </section>
    </div>}
  </>;
}
