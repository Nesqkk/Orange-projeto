"use client";

import { useEffect, useState, type FormEvent } from "react";
import { BadgeCheck, Check, Circle, KeyRound, MailWarning, ShieldCheck, UserRound } from "lucide-react";
import styles from "@/app/central-de-operacoes/portal.module.css";
import { apiFetch } from "@/lib/api";
import { readError, sendJson } from "@/lib/support";
import { formatarData, mascararTelefone, telefoneDigitos, type Identidade } from "@/lib/conta";
import { planoEscolhidoSalvo, type Plano } from "@/lib/planos";

type MfaSetup = { secret: string; otpauthUrl: string };

/**
 * "Minha conta": o que a própria pessoa pode mudar sem falar com a equipe.
 *
 * - nome e WhatsApp em `PATCH /api/auth/me` (rota nova, em backend-php/src/auth.php);
 * - senha em `POST /api/auth/password/change` (a API derruba as outras sessões);
 * - MFA em `/api/auth/mfa/*`;
 * - reenvio da confirmação de e-mail em `POST /api/auth/email/resend`.
 *
 * O e-mail não é editável aqui de propósito: trocar o endereço exige reconfirmar o novo,
 * e isso é um fluxo com envio de link — não um campo de formulário.
 */
export function CustomerAccount({ identity, onIdentity }: { identity: Identidade; onIdentity: (next: Identidade) => void }) {
  const [nome, setNome] = useState(identity.name ?? "");
  const [telefone, setTelefone] = useState(identity.whatsappLabel ?? "");
  const [perfilBusy, setPerfilBusy] = useState(false);
  const [perfilAviso, setPerfilAviso] = useState("");
  const [perfilErro, setPerfilErro] = useState("");

  const [senhaAtual, setSenhaAtual] = useState("");
  const [senhaNova, setSenhaNova] = useState("");
  const [senhaConfirma, setSenhaConfirma] = useState("");
  const [senhaVisivel, setSenhaVisivel] = useState(false);
  const [senhaBusy, setSenhaBusy] = useState(false);
  const [senhaAviso, setSenhaAviso] = useState("");
  const [senhaErro, setSenhaErro] = useState("");

  const [mfaEnabled, setMfaEnabled] = useState(identity.mfaEnabled);
  const [mfaSetup, setMfaSetup] = useState<MfaSetup | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaAviso, setMfaAviso] = useState("");
  const [mfaErro, setMfaErro] = useState("");

  const [reenviando, setReenviando] = useState(false);
  const [reenvioAviso, setReenvioAviso] = useState("");

  // O plano escolhido na home fica no aparelho (ver src/lib/planos.ts). Lido num efeito
  // para o HTML do export estático e o da tela baterem na hidratação.
  const [plano, setPlano] = useState<Plano | undefined>(undefined);
  useEffect(() => { setPlano(planoEscolhidoSalvo()); }, []);

  const nomeLimpo = nome.trim();
  const telefoneLimpo = telefoneDigitos(telefone);
  const perfilMudou = nomeLimpo !== (identity.name ?? "").trim() || telefoneLimpo !== telefoneDigitos(identity.whatsapp);
  const novaSenhaTamanho = Array.from(senhaNova).length;

  async function salvarPerfil(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPerfilBusy(true); setPerfilErro(""); setPerfilAviso("");
    try {
      // Manda só o que mudou: a rota recusa campo que ela não conhece e aceita
      // whatsapp: null para apagar o número guardado.
      const body: { name?: string; whatsapp?: string | null } = {};
      if (nomeLimpo !== (identity.name ?? "").trim()) body.name = nomeLimpo;
      if (telefoneLimpo !== telefoneDigitos(identity.whatsapp)) body.whatsapp = telefoneLimpo === "" ? null : telefoneLimpo;
      const atualizado = await sendJson<Identidade>("/api/auth/me", "PATCH", body);
      onIdentity(atualizado);
      setNome(atualizado.name ?? "");
      setTelefone(atualizado.whatsappLabel ?? "");
      setPerfilAviso("Tudo salvo.");
    } catch (caught) {
      setPerfilErro(caught instanceof Error ? caught.message : "Não foi possível salvar seus dados.");
    } finally {
      setPerfilBusy(false);
    }
  }

  async function trocarSenha(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSenhaErro(""); setSenhaAviso("");
    if (senhaNova !== senhaConfirma) { setSenhaErro("As senhas novas não coincidem."); return; }
    setSenhaBusy(true);
    try {
      await sendJson<Identidade>("/api/auth/password/change", "POST", {
        currentPassword: senhaAtual, newPassword: senhaNova,
      });
      setSenhaAtual(""); setSenhaNova(""); setSenhaConfirma("");
      setSenhaAviso("Senha trocada. Os outros aparelhos conectados foram desconectados.");
    } catch (caught) {
      setSenhaErro(caught instanceof Error ? caught.message : "Não foi possível trocar a senha.");
    } finally {
      setSenhaBusy(false);
    }
  }

  async function iniciarMfa() {
    setMfaBusy(true); setMfaErro(""); setMfaAviso(""); setBackupCodes([]);
    try {
      const response = await apiFetch("/api/auth/mfa/setup", { method: "POST" });
      if (!response.ok) throw new Error(await readError(response));
      setMfaSetup(await response.json() as MfaSetup);
    } catch (caught) {
      setMfaErro(caught instanceof Error ? caught.message : "Não foi possível iniciar o MFA.");
    } finally {
      setMfaBusy(false);
    }
  }

  async function confirmarMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMfaBusy(true); setMfaErro("");
    try {
      const result = await sendJson<{ enabled: boolean; backupCodes: string[] }>("/api/auth/mfa/enable", "POST", { code: mfaCode });
      setMfaEnabled(result.enabled); setBackupCodes(result.backupCodes); setMfaSetup(null); setMfaCode("");
      onIdentity({ ...identity, mfaEnabled: result.enabled });
      setMfaAviso("MFA ativado. Guarde os códigos de recuperação num lugar seguro.");
    } catch (caught) {
      setMfaErro(caught instanceof Error ? caught.message : "Não foi possível ativar o MFA.");
    } finally {
      setMfaBusy(false);
    }
  }

  async function desativarMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMfaBusy(true); setMfaErro("");
    try {
      await sendJson("/api/auth/mfa/disable", "POST", { code: mfaCode });
      setMfaEnabled(false); setBackupCodes([]); setMfaCode("");
      onIdentity({ ...identity, mfaEnabled: false });
      setMfaAviso("MFA desativado.");
    } catch (caught) {
      setMfaErro(caught instanceof Error ? caught.message : "Não foi possível desativar o MFA.");
    } finally {
      setMfaBusy(false);
    }
  }

  async function reenviarConfirmacao() {
    setReenviando(true); setReenvioAviso("");
    try {
      const response = await apiFetch("/api/auth/email/resend", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: identity.email }),
      });
      const payload = await response.json().catch(() => null) as { message?: string } | null;
      setReenvioAviso(typeof payload?.message === "string" ? payload.message
        : response.ok ? "Enviamos um novo link de confirmação." : "Não foi possível reenviar agora. Tente de novo em alguns minutos.");
    } catch {
      setReenvioAviso("Não foi possível conectar ao servidor. Tente de novo em instantes.");
    } finally {
      setReenviando(false);
    }
  }

  // Passos que deixam a conta completa. O e-mail entra só quando a API diz que falta
  // confirmar (quem entrou com o Google já chega confirmado).
  const passos = [
    { label: "E-mail confirmado", pronto: identity.emailVerified !== false },
    { label: "WhatsApp cadastrado", pronto: telefoneDigitos(identity.whatsapp) !== "" },
    { label: "Duas etapas ativas", pronto: mfaEnabled },
  ];
  const prontos = passos.filter((passo) => passo.pronto).length;

  return (
    <div className={styles.accountStack}>
      <section className={styles.setupCard} aria-labelledby="conta-setup">
        <div>
          <h2 id="conta-setup">Sua conta do seu jeito</h2>
          <p>{prontos} de {passos.length} {prontos === 1 ? "passo pronto" : "passos prontos"}.</p>
        </div>
        <ul className={styles.setupList}>
          {passos.map((passo) => (
            <li key={passo.label} data-pronto={passo.pronto ? "sim" : "nao"}>
              {passo.pronto ? <Check size={14} aria-hidden="true" /> : <Circle size={14} aria-hidden="true" />}
              <span>{passo.label}</span>
              <span className={styles.srOnly}>{passo.pronto ? " (pronto)" : " (falta fazer)"}</span>
            </li>
          ))}
        </ul>
        {plano && <p className={styles.setupPlano}>
          Plano que você escolheu: <strong>{plano.name}</strong> · {plano.amount} {plano.detail}
          {" "}<a href="/#planos">trocar</a>
        </p>}
      </section>

      {identity.emailVerified === false && <div className={styles.accountAlert} role="status">
        <MailWarning size={18} aria-hidden="true" />
        <div>
          <strong>Confirme seu e-mail</strong>
          <p>Enviamos um link para {identity.email}. Confirmar o endereço garante que você receba os avisos dos seus pedidos.</p>
          {reenvioAviso && <p className={styles.notice}>{reenvioAviso}</p>}
        </div>
        <button type="button" className={styles.secondaryButton} onClick={reenviarConfirmacao} disabled={reenviando}>
          {reenviando ? "Enviando…" : "Reenviar link"}
        </button>
      </div>}

      <section className={styles.panel} aria-labelledby="conta-dados">
        <div className={styles.panelHeader}>
          <div className={styles.sectionTitle}>
            <UserRound size={17} aria-hidden="true" />
            <div><h2 id="conta-dados">Seus dados</h2><p>É assim que a equipe Orange te chama e te encontra.</p></div>
          </div>
        </div>
        <div className={styles.detail}>
          <form className={styles.accountForm} onSubmit={salvarPerfil}>
            <div className={styles.fieldRow}>
              <div className={styles.field}>
                <label className={styles.formLabel} htmlFor="conta-nome">Nome</label>
                <input className={styles.formInput} id="conta-nome" name="name" type="text" autoComplete="name"
                  minLength={2} maxLength={120} placeholder="Seu nome"
                  value={nome} onChange={(event) => { setNome(event.target.value); setPerfilAviso(""); setPerfilErro(""); }} />
              </div>
              <div className={styles.field}>
                <label className={styles.formLabel} htmlFor="conta-whatsapp">WhatsApp</label>
                <input className={styles.formInput} id="conta-whatsapp" type="tel" inputMode="tel" autoComplete="tel-national"
                  placeholder="(61) 99999-9999"
                  value={telefone} onChange={(event) => { setTelefone(mascararTelefone(event.target.value)); setPerfilAviso(""); setPerfilErro(""); }} />
                <small className={styles.ticketDate}>Só usamos para falar sobre seus pedidos e atendimentos. Deixe em branco para apagar.</small>
              </div>
            </div>
            <div className={styles.formFoot}>
              <span className={styles.ticketDate}>E-mail da conta: <strong>{identity.email}</strong>{identity.createdAt ? ` · cliente desde ${formatarData(identity.createdAt)}` : ""}</span>
              <button className={styles.primaryButton} type="submit" disabled={perfilBusy || !perfilMudou}>
                {perfilBusy ? "Salvando…" : "Salvar alterações"}
              </button>
            </div>
            {perfilErro && <p className={styles.error} role="alert">{perfilErro}</p>}
            {perfilAviso && <p className={styles.notice} role="status">{perfilAviso}</p>}
          </form>
        </div>
      </section>

      <div className={styles.accountGrid}>
        <section className={styles.panel} aria-labelledby="conta-senha">
          <div className={styles.panelHeader}>
            <div className={styles.sectionTitle}>
              <KeyRound size={17} aria-hidden="true" />
              <div><h2 id="conta-senha">Trocar a senha</h2><p>Ao salvar, os outros aparelhos conectados saem da conta.</p></div>
            </div>
          </div>
          <div className={styles.detail}>
            <form className={styles.accountForm} onSubmit={trocarSenha}>
              <label className={styles.formLabel} htmlFor="senha-atual">Senha atual</label>
              <input className={styles.formInput} id="senha-atual" type={senhaVisivel ? "text" : "password"} autoComplete="current-password"
                required value={senhaAtual} onChange={(event) => { setSenhaAtual(event.target.value); setSenhaErro(""); }} />
              <label className={styles.formLabel} htmlFor="senha-nova">Nova senha</label>
              <input className={styles.formInput} id="senha-nova" type={senhaVisivel ? "text" : "password"} autoComplete="new-password"
                minLength={12} maxLength={128} required placeholder="Mínimo de 12 caracteres"
                value={senhaNova} onChange={(event) => { setSenhaNova(event.target.value); setSenhaErro(""); }} />
              <label className={styles.formLabel} htmlFor="senha-confirma">Repita a nova senha</label>
              <input className={styles.formInput} id="senha-confirma" type={senhaVisivel ? "text" : "password"} autoComplete="new-password"
                minLength={12} maxLength={128} required
                value={senhaConfirma} onChange={(event) => { setSenhaConfirma(event.target.value); setSenhaErro(""); }} />
              <div className={styles.formFoot}>
                <button type="button" className={styles.textButton} aria-pressed={senhaVisivel} onClick={() => setSenhaVisivel((valor) => !valor)}>
                  {senhaVisivel ? "Ocultar senhas" : "Mostrar senhas"}
                </button>
                <button className={styles.primaryButton} type="submit"
                  disabled={senhaBusy || novaSenhaTamanho < 12 || senhaAtual === ""}>
                  {senhaBusy ? "Salvando…" : "Salvar nova senha"}
                </button>
              </div>
              {senhaNova !== "" && novaSenhaTamanho < 12 && <p className={styles.ticketDate}>{novaSenhaTamanho}/12 caracteres mínimos.</p>}
              {senhaErro && <p className={styles.error} role="alert">{senhaErro}</p>}
              {senhaAviso && <p className={styles.notice} role="status">{senhaAviso}</p>}
            </form>
          </div>
        </section>

        <section className={styles.panel} aria-labelledby="conta-mfa">
          <div className={styles.panelHeader}>
            <div className={styles.sectionTitle}>
              {mfaEnabled ? <BadgeCheck size={17} aria-hidden="true" /> : <ShieldCheck size={17} aria-hidden="true" />}
              <div>
                <h2 id="conta-mfa">Duas etapas (MFA)</h2>
                <p>Uma confirmação extra do app autenticador ao entrar.</p>
              </div>
            </div>
            <span className={styles.status} data-status={mfaEnabled ? "RESOLVED" : "OPEN"}>{mfaEnabled ? "Ativo" : "Opcional"}</span>
          </div>
          <div className={styles.detail}>
            {mfaSetup && <>
              <p className={styles.ticketDate}>Cadastre esta chave no seu app autenticador:</p>
              <div className={styles.secretBox}>{mfaSetup.secret}</div>
              <p><a href={mfaSetup.otpauthUrl} className={styles.notice}>Abrir no app autenticador</a></p>
              <form className={styles.securityActions} onSubmit={confirmarMfa}>
                <input className={styles.formInput} aria-label="Código do app autenticador" inputMode="numeric" autoComplete="one-time-code"
                  placeholder="Código de 6 dígitos" value={mfaCode} onChange={(event) => setMfaCode(event.target.value)}
                  minLength={6} maxLength={6} required />
                <button className={styles.primaryButton} type="submit" disabled={mfaBusy}>{mfaBusy ? "Verificando…" : "Ativar"}</button>
                <button type="button" className={styles.textButton} onClick={() => { setMfaSetup(null); setMfaCode(""); }}>Cancelar</button>
              </form>
            </>}
            {!mfaSetup && (mfaEnabled
              ? <form className={styles.securityActions} onSubmit={desativarMfa}>
                <input className={styles.formInput} aria-label="Código para desativar o MFA" placeholder="Código atual ou de recuperação"
                  value={mfaCode} onChange={(event) => setMfaCode(event.target.value)} minLength={6} maxLength={32} required />
                <button className={styles.secondaryButton} type="submit" disabled={mfaBusy}>{mfaBusy ? "Aguarde…" : "Desativar"}</button>
              </form>
              : <div className={styles.securityActions}>
                <button className={styles.secondaryButton} type="button" onClick={iniciarMfa} disabled={mfaBusy}>
                  {mfaBusy ? "Preparando…" : "Configurar MFA"}
                </button>
              </div>)}
            {backupCodes.length > 0 && <>
              <p className={styles.ticketDate}>Salve agora. Cada código serve uma vez e não aparece de novo.</p>
              <div className={styles.backupCodes}>{backupCodes.map((code) => <code key={code}>{code}</code>)}</div>
            </>}
            {mfaErro && <p className={styles.error} role="alert">{mfaErro}</p>}
            {mfaAviso && <p className={styles.notice} role="status">{mfaAviso}</p>}
          </div>
        </section>
      </div>

      <section className={`${styles.panel} ${styles.securityPanel}`} aria-labelledby="conta-privacidade">
        <div className={styles.securityTop}><h2 id="conta-privacidade">Privacidade e dados</h2></div>
        <p>
          Você pode pedir a qualquer momento a cópia, a correção ou a exclusão dos seus dados — é um direito seu pela LGPD.
          Abra um chamado no atendimento ou escreva para <a className={styles.notice} href="mailto:oi@orange.com.br">oi@orange.com.br</a>.
        </p>
        <div className={styles.securityActions}>
          <a className={styles.secondaryButton} href="/privacidade">Política de privacidade</a>
          <a className={styles.secondaryButton} href="/cookies">Preferências de cookies</a>
          <a className={styles.secondaryButton} href="/termos">Termos de uso</a>
        </div>
      </section>
    </div>
  );
}
