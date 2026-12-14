"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, CircleHelp, Lock, LockOpen, Pencil, Plus, RefreshCw, Trash2, UserCog, X } from "lucide-react";
import { apiFetch } from "@/lib/api";

type Level = "OWNER" | "MANAGER" | "STAFF";

interface StaffMember {
  id: string; email: string; name: string | null; level: Level; permissions: string[]; customPermissions: boolean;
  mfaEnabled: boolean; disabledAt: string | null; createdAt: string; isSelf: boolean;
}

interface Catalog {
  levels: Level[];
  permissions: { key: string; label: string; group: string }[];
  defaults: Partial<Record<Level, string[]>>;
}

interface Listing { staff: StaffMember[]; canManage: boolean; catalog: Catalog }

interface Form { name: string; email: string; password: string; level: Level; permissions: string[] }

const levelInfo: Record<Level, { label: string; hint: string }> = {
  OWNER: { label: "Dono", hint: "Acesso total e gerencia a equipe" },
  MANAGER: { label: "Gerente", hint: "O que estiver marcado abaixo" },
  STAFF: { label: "Funcionário", hint: "O que estiver marcado abaixo" },
};

async function errorMessage(response: Response) {
  const payload = await response.json().catch(() => null) as { message?: string } | null;
  return payload?.message ?? `Não foi possível concluir (erro ${response.status}).`;
}

function dateLabel(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium" }).format(new Date(value));
}

function sameSet(a: string[], b: string[]) {
  return a.length === b.length && a.every((item) => b.includes(item));
}

function randomPassword() {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint32Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => alphabet[value % alphabet.length]).join("");
}

export function AdminTeam({ adminEmail }: { adminEmail: string; adminLevel?: string }) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<StaffMember | "new" | null>(null);
  const [form, setForm] = useState<Form>({ name: "", email: "", password: "", level: "STAFF", permissions: [] });
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<StaffMember | null>(null);
  const [busyId, setBusyId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await apiFetch("/api/admin/staff", { cache: "no-store" });
      if (!response.ok) throw new Error(await errorMessage(response));
      setListing(await response.json() as Listing);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível carregar a equipe.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!editing && !removing) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (removing && !busyId) setRemoving(null);
      else if (editing && !saving) setEditing(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, removing, saving, busyId]);

  const canManage = listing?.canManage === true;
  const catalog = listing?.catalog;
  const groups = useMemo(() => {
    const map = new Map<string, Catalog["permissions"]>();
    for (const item of catalog?.permissions ?? []) map.set(item.group, [...(map.get(item.group) ?? []), item]);
    return Array.from(map.entries());
  }, [catalog]);
  const labelOf = useMemo(() => new Map((catalog?.permissions ?? []).map((item) => [item.key, item.label])), [catalog]);

  function defaultsFor(level: Level) {
    return level === "OWNER" ? [] : catalog?.defaults[level] ?? [];
  }

  function openCreate() {
    setEditing("new");
    setForm({ name: "", email: "", password: randomPassword(), level: "STAFF", permissions: defaultsFor("STAFF") });
    setFormError("");
  }

  function openEdit(member: StaffMember) {
    setEditing(member);
    setForm({ name: member.name ?? "", email: member.email, password: "", level: member.level, permissions: member.level === "OWNER" ? [] : member.permissions });
    setFormError("");
  }

  function changeLevel(level: Level) {
    setForm((current) => ({ ...current, level, permissions: defaultsFor(level) }));
  }

  function togglePermission(key: string) {
    setForm((current) => ({
      ...current,
      permissions: current.permissions.includes(key) ? current.permissions.filter((item) => item !== key) : [...current.permissions, key],
    }));
  }

  function replaceMember(member: StaffMember) {
    setListing((current) => current && { ...current, staff: current.staff.map((item) => item.id === member.id ? member : item) });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const creating = editing === "new";
    const payload: Record<string, unknown> = { name: form.name.trim(), level: form.level };
    // Lista igual ao padrão do nível vai como "padrão" (null): a conta acompanha mudanças futuras do padrão.
    const usesDefault = sameSet(form.permissions, defaultsFor(form.level))
      && (creating || editing.level !== form.level || !editing.customPermissions);
    if (form.level !== "OWNER") payload.permissions = usesDefault ? null : form.permissions;
    if (creating) { payload.email = form.email.trim(); payload.password = form.password; }
    else if (form.password) payload.password = form.password;
    setSaving(true);
    setFormError("");
    try {
      const response = await apiFetch(creating ? "/api/admin/staff" : `/api/admin/staff/${editing.id}`, {
        method: creating ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      const member = await response.json() as StaffMember;
      if (creating) setListing((current) => current && { ...current, staff: [...current.staff, member] });
      else replaceMember(member);
      setEditing(null);
      setNotice(creating
        ? `Conta criada para ${member.email}. Passe a senha inicial por um canal seguro.`
        : `Acesso de ${member.name || member.email} atualizado.`);
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Não foi possível salvar a conta.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleBlock(member: StaffMember) {
    setBusyId(member.id);
    setError("");
    setNotice("");
    try {
      const response = await apiFetch(`/api/admin/staff/${member.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ disabled: !member.disabledAt }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      const updated = await response.json() as StaffMember;
      replaceMember(updated);
      setNotice(updated.disabledAt ? `${updated.email} foi bloqueada e saiu do painel.` : `${updated.email} pode entrar de novo.`);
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
      const response = await apiFetch(`/api/admin/staff/${removing.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error(await errorMessage(response));
      setListing((current) => current && { ...current, staff: current.staff.filter((item) => item.id !== removing.id) });
      setNotice(`Conta de ${removing.email} excluída.`);
      setRemoving(null);
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Não foi possível excluir a conta.");
    } finally {
      setBusyId("");
    }
  }

  const staff = listing?.staff ?? [];

  return <>
    <section className="customer-tools">
      <p className="section-intro">{canManage
        ? "Crie contas para a equipe e escolha o que cada pessoa pode fazer no painel."
        : `Você está vendo a equipe como ${adminEmail}. Só o dono da conta pode criar ou alterar acessos.`}</p>
      <div className="tool-actions">
        {canManage && <button className="primary-button" type="button" onClick={openCreate} disabled={loading}><Plus size={16} /> Nova conta</button>}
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
        <div><p className="panel-kicker">ACESSOS</p><h2>Equipe do painel</h2></div>
        <span className="quiet-count">{String(staff.length).padStart(2, "0")} {staff.length === 1 ? "CONTA" : "CONTAS"}</span>
      </div>
      <div className="customer-table-head"><span>PESSOA</span><span>NÍVEL</span><span>DESDE</span><span>{canManage ? "AÇÕES" : ""}</span></div>
      {loading && !listing ? <div className="operation-empty customer-empty"><RefreshCw size={21} /><strong>Carregando equipe</strong><span>Buscando as contas com acesso ao painel.</span></div>
        : !listing ? <div className="operation-empty customer-empty"><UserCog size={23} /><strong>Não foi possível abrir a equipe</strong><span>{error || "Tente atualizar."}</span></div>
          : staff.length === 0 ? <div className="operation-empty customer-empty"><UserCog size={23} /><strong>Nenhuma conta da equipe</strong><span>Crie a primeira conta pelo botão Nova conta.</span></div>
            : <div className="customer-list">{staff.map((member) => <article className="customer-row" key={member.id}>
              <div className="customer-identity"><span className="customer-avatar"><UserCog size={17} /></span><span>
                <strong>{member.name || "Sem nome"}</strong><small>{member.email}</small>
                <span className="customer-tags">
                  {member.isSelf && <em className="tag-ok">Você</em>}
                  {member.disabledAt && <em className="tag-warn">Bloqueada</em>}
                  {member.mfaEnabled && <em>2 etapas</em>}
                  {member.customPermissions && member.level !== "OWNER" && <em>Acesso personalizado</em>}
                </span>
              </span></div>
              <span title={member.level === "OWNER" ? "Acesso total" : member.permissions.map((key) => labelOf.get(key) ?? key).join(", ")}>
                {levelInfo[member.level].label}<br /><small>{member.level === "OWNER" ? "acesso total" : `${member.permissions.length} ${member.permissions.length === 1 ? "permissão" : "permissões"}`}</small>
              </span>
              <time dateTime={member.createdAt}>{dateLabel(member.createdAt)}</time>
              {canManage ? <div className="history-actions">
                <button type="button" className="customer-edit-button" onClick={() => openEdit(member)} disabled={busyId === member.id}><Pencil size={14} /> Editar</button>
                {!member.isSelf && <button type="button" className="customer-edit-button" onClick={() => void toggleBlock(member)} disabled={busyId === member.id}>
                  {member.disabledAt ? <><LockOpen size={14} /> Desbloquear</> : <><Lock size={14} /> Bloquear</>}
                </button>}
                {!member.isSelf && <button type="button" className="customer-edit-button plan-remove" onClick={() => { setRemoving(member); setFormError(""); }} disabled={busyId === member.id} aria-label={`Excluir ${member.email}`}><Trash2 size={14} /></button>}
              </div> : <span />}
            </article>)}</div>}
      {listing && <p className="panel-foot">Dono vê e altera tudo. Gerente e funcionário só acessam o que estiver marcado na conta deles. Bloquear tira a pessoa do painel na hora.</p>}
    </section>

    {editing && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setEditing(null); }}>
      <section className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="team-modal-title" style={{ width: "min(720px, 100%)" }}>
        <div className="modal-heading"><div><p className="panel-kicker">EQUIPE</p><h2 id="team-modal-title">{editing === "new" ? "Nova conta da equipe" : "Editar acesso"}</h2></div><button className="icon-button" type="button" aria-label="Fechar" onClick={() => setEditing(null)} disabled={saving}><X size={19} /></button></div>
        <form className="modal-form" onSubmit={save}>
          <div className="form-row">
            <div><label htmlFor="team-name">Nome</label><input id="team-name" required minLength={2} maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></div>
            <div><label htmlFor="team-email">E-mail de acesso</label><input id="team-email" type="email" required maxLength={254} value={form.email} disabled={editing !== "new"} onChange={(event) => setForm({ ...form, email: event.target.value })} /></div>
          </div>
          <label htmlFor="team-password">{editing === "new" ? "Senha inicial" : "Nova senha (deixe vazio para manter)"}</label>
          <input id="team-password" type="text" autoComplete="new-password" spellCheck={false} autoCapitalize="off" minLength={12} maxLength={128} required={editing === "new"} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} />
          <p className="field-hint">Mínimo de 12 caracteres. <button type="button" className="text-action" onClick={() => setForm({ ...form, password: randomPassword() })}>Gerar outra</button>{editing !== "new" && " Trocar a senha encerra as sessões abertas dessa pessoa."}</p>

          <fieldset className="choice-group">
            <legend>Nível</legend>
            <div className="choice-chips" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
              {(catalog?.levels ?? (["OWNER", "MANAGER", "STAFF"] as Level[])).map((level) => <label key={level} className={`choice-chip ${form.level === level ? "choice-active" : ""}`}>
                <input type="radio" name="team-level" value={level} checked={form.level === level} onChange={() => changeLevel(level)} />
                <strong>{levelInfo[level].label}</strong><small>{levelInfo[level].hint}</small>
              </label>)}
            </div>
          </fieldset>

          {form.level === "OWNER"
            ? <p className="field-hint">Dono tem acesso a todas as áreas, inclusive esta tela de equipe.</p>
            : groups.map(([group, items]) => <fieldset className="choice-group" key={group}>
              <legend>{group}</legend>
              <div className="choice-chips" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
                {items.map((item) => <label key={item.key} className={`choice-chip ${form.permissions.includes(item.key) ? "choice-active" : ""}`}>
                  <input type="checkbox" checked={form.permissions.includes(item.key)} onChange={() => togglePermission(item.key)} />
                  <strong>{item.label}</strong><small>{item.key}</small>
                </label>)}
              </div>
            </fieldset>)}
          {form.level !== "OWNER" && <p className="field-hint">{form.permissions.length} marcadas. Ao trocar o nível, as caixas voltam para o padrão dele.</p>}

          {formError && <p className="customer-form-error" role="alert">{formError}</p>}
          <div className="modal-actions">
            <button className="secondary-button" type="button" onClick={() => setEditing(null)} disabled={saving}>Cancelar</button>
            <button className="primary-button" type="submit" disabled={saving}>{saving ? "Salvando…" : <><Check size={16} /> {editing === "new" ? "Criar conta" : "Salvar acesso"}</>}</button>
          </div>
        </form>
      </section>
    </div>}

    {removing && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busyId) setRemoving(null); }}>
      <section className="modal-dialog" role="alertdialog" aria-modal="true" aria-labelledby="team-remove-title">
        <div className="modal-heading"><div><p className="panel-kicker">EXCLUIR CONTA</p><h2 id="team-remove-title">Excluir {removing.name || removing.email}?</h2></div><button className="icon-button" type="button" aria-label="Fechar" onClick={() => setRemoving(null)} disabled={!!busyId}><X size={19} /></button></div>
        <p className="modal-copy">A conta <strong>{removing.email}</strong> perde o acesso e não pode ser recuperada. Se a pessoa só vai ficar um tempo fora, prefira bloquear.</p>
        {formError && <p className="customer-form-error" role="alert">{formError}</p>}
        <div className="modal-actions">
          <button className="secondary-button" type="button" onClick={() => setRemoving(null)} disabled={!!busyId}>Cancelar</button>
          <button className="danger-button" type="button" onClick={() => void confirmRemove()} disabled={!!busyId}>{busyId ? "Excluindo…" : <><Trash2 size={16} /> Excluir conta</>}</button>
        </div>
      </section>
    </div>}
  </>;
}
