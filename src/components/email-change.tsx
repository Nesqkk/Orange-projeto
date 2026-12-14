"use client";

import { useEffect, useState } from "react";
import { AuthFrame } from "@/components/auth-frame";
import styles from "@/app/login/login.module.css";
import { apiFetch } from "@/lib/api";

/**
 * Tela do link que chega no endereço NOVO (backend: orange_email_change_confirm).
 *
 * Separada de email-verification.tsx porque a mensagem final é outra: ali a conta passa
 * a valer, aqui ela troca de endereço e TODOS os aparelhos saem — inclusive este. Por
 * isso o texto manda entrar de novo em vez de oferecer "continuar".
 */
export function EmailChange({ token }: { token: string }) {
  const [message, setMessage] = useState("Confirmando seu novo e-mail…");
  const [pronto, setPronto] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!token) { setMessage("Este link está incompleto. Peça a troca de novo na sua conta."); setError(true); return; }
    let active = true;
    apiFetch("/api/auth/email/change/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    }).then(async (response) => {
      const payload = await response.json().catch(() => null) as { message?: string | string[]; email?: string } | null;
      if (!response.ok) throw new Error(Array.isArray(payload?.message) ? payload.message[0] : payload?.message || "Não foi possível confirmar este link.");
      if (!active) return;
      setPronto(true);
      setMessage(payload?.email
        ? `Pronto: sua conta agora entra com ${payload.email}.`
        : "Pronto: o e-mail da sua conta foi trocado.");
    }).catch((reason: unknown) => {
      if (active) { setMessage(reason instanceof Error ? reason.message : "Não foi possível confirmar este link."); setError(true); }
    });
    return () => { active = false; };
  }, [token]);

  return <AuthFrame mode="login" showModeSwitch={false}>
    <div className={styles.header}><span className={styles.tag}>CONTA ORANGE</span><h1>Novo e-mail</h1><p>{message}</p></div>
    {error
      ? <p className={styles.error} role="alert">O link vale por 24 horas e só pode ser usado uma vez. Peça a troca de novo em Minha conta.</p>
      : pronto
        ? <p className={styles.message} role="status">Por segurança, todos os aparelhos saíram da conta. Entre de novo com o e-mail novo e a mesma senha.</p>
        : null}
    <div className={styles.footer}><p><a className={styles.inlineLink} href="/login">Ir para o login</a></p></div>
  </AuthFrame>;
}
