"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, CircleHelp, KeyRound, Lock, LockOpen, Pencil, Plus, RefreshCw, ShieldCheck, Trash2, UserCog, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useReauth } from "@/components/admin-reauth";

type Level = "OWNER" | "MANAGER" | "STAFF";

interface StaffMember {
  id: string; email: string; name: string | null; level: Level; permissions: string[]; customPermissions: boolean;
  mfaEnabled: boolean; disabledAt: string | null; createdAt: string; isSelf: boolean;
  pending: ("password" | "mfa")[]; mustChangePassword: boolean; mfaRequired: boolean; lastLoginAt: string | null;
}

interface Catalog {
  levels: Level[];
  permissions: { key: string; label: string; group: string }[];
  defaults: Partial<Record<Level, string[]>>;
}

interface Listing { staff: StaffMember[]; canManage: boolean; catalog: Catalog }

interface Form { name: string; email: string; password: string; level: Level; permissions: string[]; mfaRequired: boolean }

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

/** Senha provisória forte: 18 caracteres com minúscula, maiúscula, número e símbolo. */
function randomPassword() {
  const sets = ["abcdefghjkmnpqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789", "-_!#%+="];
  const all = sets.join("");
  const pick = (chars: string) => { const value = new Uint32Array(1); crypto.getRandomValues(value); return chars[value[0] % chars.length]; };
  const chars = [...sets.map(pick), ...Array.from({ length: 14 }, () => pick(all))];
  for (let index = chars.length - 1; index > 0; index--) {
    const value = new Uint32Array(1); crypto.getRandomValues(value);
    const swap = value[0] % (index + 1);
    [chars[index], chars[swap]] = [chars[swap], chars[index]];
  }
  return chars.join("");
}

/** Mesmo critério da API (orange_password_weakness), para avisar antes de enviar. */
function passwordProblem(password: string, email: string, name: string) {
  if (!password) return "";
  if (password.length < 12) return "Use pelo menos 12 caracteres.";
  const lower = password.toLowerCase();
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  if (local.length >= 4 && lower.includes(local)) return "Não use o e-mail na senha.";
  if (name.toLowerCase().split(/\s+/).some((part) => part.length >= 4 && lower.includes(part))) return "Não use o nome da pessoa na senha.";
  if (["123456", "senha", "password", "qwerty", "orange", "abcdef", "111111", "admin", "brasil"].some((item) => lower.replace(/[^a-z0-9]/g, "").includes(item))) return "Evite sequências comuns (123456, senha, orange…).";
  if (new Set(password).size < 6) return "Use mais variedade de caracteres.";
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter((pattern) => pattern.test(password)).length;
  if (classes < 3) return "Misture minúscula, maiúscula, número e símbolo (pelo menos 3).";
  return "";
}

/** Por que as permissões ainda não valem para a pessoa (vazio = valem). */
function waitingReason(member: Pick<StaffMember, "pending">) {
  const steps = [member.pending.includes("password") && "trocar a senha provisória", member.pending.includes("mfa") && "ativar a verificação em duas etapas"].filter(Boolean);
  return steps.length ? steps.join(" e ") : "";
}

function lastSeen(value: string | null) {
  if (!value) return "nunca entrou";
  return `último acesso ${new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value))}`;
}

export function AdminTeam({ adminEmail, mfaEnabled = false }: { adminEmail: string; adminLevel?: string; mfaEnabled?: boolean }) {
  const reauth = useReauth(mfaEnabled);
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<StaffMember | "new" | null>(null);
  const [form, setForm] = useState<Form>({ name: "", email: "", password: "", level: "STAFF", permissions: [], mfaRequired: true });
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
    setForm({ name: "", email: "", password: randomPassword(), level: "STAFF", permissions: defaultsFor("STAFF"), mfaRequired: true });
    setFormError("");
  }

  function openEdit(member: StaffMember) {
    setEditing(member);
    setForm({ name: member.name ?? "", email: member.email, password: "", level: member.level, permissions: member.level === "OWNER" ? [] : member.permissions, mfaRequired: member.mfaRequired });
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
    if (creating) { payload.email = form.email.trim(); payload.password = form.password; payload.mfaRequired = form.mfaRequired; }
    else {
      if (form.password) payload.password = form.password;
      if (form.mfaRequired !== editing.mfaRequired) payload.mfaRequired = form.mfaRequired;
    }
    const problem = passwordProblem(form.password, creating ? form.email : editing.email, form.name);
    if (problem) { setFormError(problem); return; }
    setSaving(true);
    setFormError("");
    try {
      const response = await reauth.request(creating ? "/api/admin/staff" : `/api/admin/staff/${editing.id}`, {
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
        ? `Conta criada para ${member.email}. Passe a senha provisória por um canal seguro: no primeiro acesso a pessoa cria a dela${member.mfaRequired ? " e ativa a verificação em duas etapas" : ""}.`
        : form.password && !editing.isSelf ? `Acesso de ${member.name || member.email} atualizado. A nova senha é provisória e as sessões dela foram encerradas.` : waitingReason(member) ? `Acesso de ${member.name || member.email} salvo. Ele passa a valer quando a pessoa ${waitingReason(member)} (ela vê isso em "Meu acesso" ao entrar).` : `Acesso de ${member.name || member.email} atualizado. Se ela estiver com o painel aberto, o menu atualiza sozinho em até 1 minuto.`);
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
      const response = await reauth.request(`/api/admin/staff/${member.id}`, {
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
      const response = await reauth.request(`/api/admin/staff/${removing.id}`, { method: "DELETE" });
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
                  {member.mfaEnabled && <em className="tag-ok">2 etapas ativa</em>}
                  {member.pending.includes("password") && <em className="tag-warn">Senha provisória</em>}
                  {member.pending.includes("mfa") && <em className="tag-warn">Falta ativar 2 etapas</em>}
                  {member.mfaRequired && !member.pending.includes("mfa") && !member.mfaEnabled && <em>Exige 2 etapas</em>}
                  {member.customPermissions && member.level !== "OWNER" && <em>Acesso personalizado</em>}
                </span>
              </span></div>
              <span title={member.level === "OWNER" ? "Acesso total" : member.permissions.map((key) => labelOf.get(key) ?? key).join(", ")}>
                {levelInfo[member.level].label}<br /><small>{member.level === "OWNER" ? "acesso total" : `${member.permissions.length} ${member.permissions.length === 1 ? "permissão" : "permissões"}${member.pending.length ? " · em espera" : ""}`}</small>
              </span>
              <time dateTime={member.createdAt}>{dateLabel(member.createdAt)}<br /><small>{lastSeen(member.lastLoginAt)}</small></time>
              {canManage ? <div className="history-actions">
                <button type="button" className="customer-edit-button" onClick={() => openEdit(member)} disabled={busyId === member.id}><Pencil size={14} /> Editar</button>
                {!member.isSelf && <button type="button" className="customer-edit-button" onClick={() => void toggleBlock(member)} disabled={busyId === member.id}>
                  {member.disabledAt ? <><LockOpen size={14} /> Desbloquear</> : <><Lock size={14} /> Bloquear</>}
                </button>}
                {!member.isSelf && <button type="button" className="customer-edit-button plan-remove" onClick={() => { setRemoving(member); setFormError(""); }} disabled={busyId === member.id} aria-label={`Excluir ${member.email}`}><Trash2 size={14} /></button>}
              </div> : <span />}
            </article>)}</div>}
      {listing && <p className="panel-foot">Dono vê e altera tudo. Gerente e funcionário só acessam o que estiver marcado na conta deles e veem essa lista em "Meu acesso". A senha que o dono cria é provisória: até a pessoa trocar (e ativar as 2 etapas, se exigido) a conta não abre nenhuma área. Criar, alterar e excluir pedem sua senha de novo.</p>}
    </section>

    {editing && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setEditing(null); }}>
      <section className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="team-modal-title" style={{ width: "min(720px, 100%)" }}>
        <div className="modal-heading"><div><p className="panel-kicker">EQUIPE</p><h2 id="team-modal-title">{editing === "new" ? "Nova conta da equipe" : "Editar acesso"}</h2></div><button className="icon-button" type="button" aria-label="Fechar" onClick={() => setEditing(null)} disabled={saving}><X size={19} /></button></div>
        <form className="modal-form" onSubmit={save}>
          <div className="form-row">
            <div><label htmlFor="team-name">Nome</label><input id="team-name" required minLength={2} maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></div>
            <div><label htmlFor="team-email">E-mail de acesso</label><input id="team-email" type="email" required maxLength={254} value={form.email} disabled={editing !== "new"} onChange={(event) => setForm({ ...form, email: event.target.value })} /></div>
          </div>
          <label htmlFor="team-password">{editing === "new" ? "Senha provisória" : "Nova senha provisória (deixe vazio para manter)"}</label>
          <input id="team-password" type="text" autoComplete="new-password" spellCheck={false} autoCapitalize="off" minLength={12} maxLength={128} required={editing === "new"} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} />
          <p className="field-hint"><KeyRound size={11} aria-hidden="true" /> {passwordProblem(form.password, editing === "new" ? form.email : editing.email, form.name) || "Senha forte."} A pessoa troca no primeiro acesso. <button type="button" className="text-action" onClick={() => setForm({ ...form, password: randomPassword() })}>Gerar outra</button>{editing !== "new" && " Trocar a senha encerra as sessões abertas dessa pessoa."}</p>
          <label className="support-switch"><input type="checkbox" checked={form.mfaRequired} onChange={(event) => setForm({ ...form, mfaRequired: event.target.checked })} /><span><strong><ShieldCheck size={12} aria-hidden="true" /> Exigir verificação em duas etapas</strong><small>A conta só abre o painel depois de ativar um app autenticador. Recomendado para toda a equipe.</small></span></label>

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
          {editing !== "new" && waitingReason(editing) && <p className="team-waiting" role="note"><strong>Permissões em espera.</strong> Você pode marcar e salvar à vontade, mas elas só passam a valer quando {editing.name || "a pessoa"} {waitingReason(editing)}. Enquanto isso, a conta só abre a tela "Meu acesso".</p>}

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
    {/* Por último e numa camada acima: a confirmação de senha abre por cima da janela de criar/editar. */}
    {reauth.dialog}
  </>;
}
