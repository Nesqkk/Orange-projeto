"use client";

import { useRef, useState, type FormEvent } from "react";
import { ShieldCheck, X } from "lucide-react";
import { apiFetch } from "@/lib/api";

type Pending = { resolve: (ok: boolean) => void };

/**
 * Ações sensíveis (mexer na equipe) pedem a senha de novo. Quando a API responde
 * 403 com reason "reauth", abre este diálogo, confirma a senha (e o código do app, se a conta usa MFA)
 * e repete o pedido original. A confirmação vale 10 minutos nesta sessão.
 */
export function useReauth(mfaEnabled = false) {
  const [open, setOpen] = useState(false);
  const [needsCode, setNeedsCode] = useState(mfaEnabled);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<Pending | null>(null);

  function ask() {
    setPassword(""); setCode(""); setError(""); setOpen(true);
    return new Promise<boolean>((resolve) => { pending.current = { resolve }; });
  }

  function close(ok: boolean) {
    setOpen(false);
    pending.current?.resolve(ok);
    pending.current = null;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const response = await apiFetch("/api/auth/elevate", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(needsCode ? { password, code } : { password }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { message?: string; reason?: string } | null;
        if (body?.reason === "reauth_mfa") setNeedsCode(true);
        throw new Error(body?.message ?? "Não foi possível confirmar.");
      }
      close(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível confirmar.");
    } finally { setBusy(false); }
  }

  /** fetch que, se a API pedir confirmação, abre o diálogo e tenta de novo uma vez. */
  async function request(path: string, init: RequestInit) {
    const response = await apiFetch(path, init);
    if (response.status !== 403) return response;
    const body = await response.clone().json().catch(() => null) as { reason?: string } | null;
    if (body?.reason !== "reauth") return response;
    const confirmed = await ask();
    return confirmed ? apiFetch(path, init) : response;
  }

  const dialog = open ? <div className="modal-backdrop" style={{ zIndex: 120 }} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) close(false); }}>
    <section className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="reauth-title" style={{ width: "min(440px, 100%)" }}>
      <div className="modal-heading"><div><p className="panel-kicker">CONFIRMAÇÃO DE SEGURANÇA</p><h2 id="reauth-title">Confirme que é você</h2></div><button className="icon-button" type="button" aria-label="Fechar" onClick={() => close(false)} disabled={busy}><X size={19} /></button></div>
      <p className="modal-copy">Mexer em contas da equipe pede sua senha de novo. Depois de confirmar, você fica liberado por 10 minutos.</p>
      <form className="modal-form" onSubmit={submit}>
        <label htmlFor="reauth-password">Sua senha</label>
        <input id="reauth-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required autoFocus />
        {needsCode && <><label htmlFor="reauth-code">Código do app autenticador</label><input id="reauth-code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value)} minLength={6} maxLength={8} required /></>}
        {error && <p className="customer-form-error" role="alert">{error}</p>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => close(false)} disabled={busy}>Cancelar</button><button type="submit" className="primary-button" disabled={busy}><ShieldCheck size={16} /> {busy ? "Confirmando…" : "Confirmar"}</button></div>
      </form>
    </section>
  </div> : null;

  return { request, dialog, setNeedsCode };
}
