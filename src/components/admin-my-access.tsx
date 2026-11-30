"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, CircleHelp, KeyRound, Lock, RefreshCw, ShieldAlert, ShieldCheck, UserRound } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { AdminMfaSettings } from "@/components/admin-mfa-settings";

type Access = {
  level: "OWNER" | "MANAGER" | "STAFF";
  isOwner: boolean;
  permissions: { key: string; label: string; group: string; allowed: boolean }[];
  pending: ("password" | "mfa")[];
  mfaEnabled: boolean;
  mfaRequired: boolean;
  createdBy: { name: string | null; email: string } | null;
  createdAt: string | null;
  lastLoginAt: string | null;
};

const levelLabel = { OWNER: "Dono", MANAGER: "Gerente", STAFF: "Funcionário" };

function date(value: string | null) {
  return value ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";
}

/**
 * "Meu acesso": cada pessoa da equipe vê o próprio nível, o que pode e o que NÃO pode fazer,
 * quem criou a conta e o que falta de segurança (senha provisória, verificação em duas etapas).
 * Enquanto houver pendência, o painel abre só esta tela.
 */
export function AdminMyAccess({ onSecurityDone }: { onSecurityDone?: () => void }) {
  const [access, setAccess] = useState<Access | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await apiFetch("/api/auth/admin/access", { cache: "no-store" });
      if (!response.ok) throw new Error("Não foi possível carregar seu acesso.");
      const data = await response.json() as Access;
      setAccess(data);
      return data;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível carregar seu acesso.");
      return null;
    }
  }, []);
  useEffect(() => {
    void load();
    // O dono pode mudar o nível e as permissões a qualquer momento: a tela acompanha sem recarregar.
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 30000);
    const wake = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", wake); window.removeEventListener("focus", wake); };
  }, [load]);

  const groups = useMemo(() => {
    const map = new Map<string, Access["permissions"]>();
    for (const item of access?.permissions ?? []) map.set(item.group, [...(map.get(item.group) ?? []), item]);
    return Array.from(map.entries());
  }, [access]);

  async function refreshAfterStep() {
    const data = await load();
    if (data && data.pending.length === 0) onSecurityDone?.();
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (next !== repeat) { setError("A confirmação não é igual à nova senha."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await apiFetch("/api/auth/password/change", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { message?: string } | null;
        throw new Error(body?.message ?? "Não foi possível trocar a senha.");
      }
      setCurrent(""); setNext(""); setRepeat("");
      setNotice("Senha trocada. As outras sessões abertas desta conta foram encerradas.");
      await refreshAfterStep();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível trocar a senha."); }
    finally { setBusy(false); }
  }

  if (!access) return error ? <div className="notice-bar operation-error" role="alert"><CircleHelp size={16} /><span>{error}</span></div>
    : <div className="content-panel operation-empty"><RefreshCw size={21} /><strong>Carregando seu acesso</strong></div>;

  const allowedCount = access.permissions.filter((item) => item.allowed).length;
  const mustChange = access.pending.includes("password");
  const mustMfa = access.pending.includes("mfa");

  return <>
    {(error || notice) && <div className={`notice-bar ${error ? "operation-error" : ""}`} role={error ? "alert" : "status"}>{error ? <CircleHelp size={16} /> : <Check size={16} />}<span>{error || notice}</span></div>}

    {access.pending.length > 0 && <section className="content-panel access-pending" aria-labelledby="access-pending-title">
      <div className="panel-heading"><div><p className="panel-kicker">ANTES DE COMEÇAR</p><h2 id="access-pending-title"><ShieldAlert size={18} aria-hidden="true" /> Termine a segurança da sua conta</h2></div></div>
      <p className="section-intro">O dono da conta pediu {mustChange && mustMfa ? "duas coisas" : "uma coisa"} antes de você usar o painel. Até lá, as outras áreas ficam fechadas.</p>
      <ol className="access-steps">
        <li className={mustChange ? "" : "access-step-done"}><KeyRound size={15} aria-hidden="true" /> Trocar a senha provisória{mustChange ? "" : " · feito"}</li>
        {access.mfaRequired && <li className={mustMfa ? "" : "access-step-done"}><ShieldCheck size={15} aria-hidden="true" /> Ativar a verificação em duas etapas{mustMfa ? "" : " · feito"}</li>}
      </ol>
    </section>}

    {mustChange && <section className="content-panel">
      <div className="panel-heading"><div><p className="panel-kicker">PASSO 1</p><h2>Crie sua senha</h2></div></div>
      <p className="section-intro">A senha que você recebeu é provisória. Escolha uma só sua: 12 caracteres ou mais, sem seu nome ou e-mail, misturando letras maiúsculas, minúsculas, números ou símbolos.</p>
      <form className="modal-form access-password" onSubmit={changePassword}>
        <label htmlFor="access-current">Senha provisória</label><input id="access-current" type="password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} required />
        <label htmlFor="access-new">Nova senha</label><input id="access-new" type="password" autoComplete="new-password" minLength={12} maxLength={128} value={next} onChange={(event) => setNext(event.target.value)} required />
        <label htmlFor="access-repeat">Repita a nova senha</label><input id="access-repeat" type="password" autoComplete="new-password" minLength={12} maxLength={128} value={repeat} onChange={(event) => setRepeat(event.target.value)} required />
        <div className="modal-actions"><button type="submit" className="primary-button" disabled={busy}>{busy ? "Salvando…" : "Salvar nova senha"}</button></div>
      </form>
    </section>}

    {!mustChange && mustMfa && <section>
      <p className="section-intro"><strong>Passo 2:</strong> instale um app autenticador (Google Authenticator, Microsoft Authenticator, 1Password…) e ative abaixo.</p>
      <AdminMfaSettings initiallyEnabled={access.mfaEnabled} onChange={(enabled) => { if (enabled) void refreshAfterStep(); }} />
    </section>}

    <div className="overview-grid-even access-grid">
      <section className="content-panel">
        <div className="panel-heading"><div><p className="panel-kicker">SUA CONTA</p><h2><UserRound size={18} aria-hidden="true" /> {levelLabel[access.level]}</h2></div></div>
        <dl className="access-facts">
          <div><dt>Acesso</dt><dd>{access.isOwner ? "Total: todas as áreas e a gestão da equipe" : `${allowedCount} de ${access.permissions.length} áreas liberadas`}</dd></div>
          <div><dt>Conta criada por</dt><dd>{access.createdBy ? access.createdBy.name || access.createdBy.email : "Instalação do sistema"}{access.createdAt ? ` em ${date(access.createdAt)}` : ""}</dd></div>
          <div><dt>Verificação em duas etapas</dt><dd>{access.mfaEnabled ? "Ativa" : access.mfaRequired ? "Obrigatória, ainda não ativada" : "Desligada (recomendado ativar em Segurança)"}</dd></div>
          <div><dt>Entrou nesta sessão</dt><dd>{date(access.lastLoginAt)}</dd></div>
        </dl>
        {!access.isOwner && <p className="field-hint">Precisa de algo bloqueado? Peça ao dono da conta para liberar na tela Equipe. Cada alteração fica registrada na auditoria.</p>}
      </section>

      <section className="content-panel">
        <div className="panel-heading"><div><p className="panel-kicker">O QUE VOCÊ PODE FAZER</p><h2>Permissões</h2></div></div>
        {access.pending.length > 0 && <p className="field-hint">Estas são as permissões da sua conta. Elas valem assim que você terminar os passos de segurança.</p>}
        <div className="access-groups">{groups.map(([group, items]) => <div key={group} className="access-group">
          <h3>{group}</h3>
          <ul>{items.map((item) => <li key={item.key} className={item.allowed ? "access-allowed" : "access-denied"}>
            {item.allowed ? <Check size={14} aria-hidden="true" /> : <Lock size={14} aria-hidden="true" />}
            <span>{item.label}</span><span className="sr-only">{item.allowed ? "(liberado)" : "(bloqueado)"}</span>
          </li>)}</ul>
        </div>)}</div>
      </section>
    </div>
  </>;
}
