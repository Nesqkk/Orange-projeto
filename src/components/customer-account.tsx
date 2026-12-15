"use client";

import { useEffect, useState, type FormEvent, type MouseEvent } from "react";
import { AtSign, BadgeCheck, Check, ChevronDown, Circle, FileDown, KeyRound, MailWarning, MonitorSmartphone, ShieldCheck, Trash2, TriangleAlert, UserRound } from "lucide-react";
import styles from "@/app/central-de-operacoes/portal.module.css";
import { apiFetch } from "@/lib/api";
import { readError, sendJson } from "@/lib/support";
import { formatarData, mascararTelefone, telefoneDigitos, type Identidade } from "@/lib/conta";
import { planoEscolhidoSalvo, type Plano } from "@/lib/planos";

type MfaSetup = { secret: string; otpauthUrl: string };

/** Um aparelho com a conta aberta, como `GET /api/auth/sessions` devolve. */
type Sessao = {
  atual: boolean;
  aparelho: string;
  ip: string | null;
  entrouEm: string | null;
  ultimoUsoEm: string | null;
  expiraEm: string | null;
};

/**
 * "Minha conta": o que a própria pessoa pode mudar sem falar com a equipe.
 *
 * - nome e WhatsApp em `PATCH /api/auth/me` (rota nova, em backend-php/src/auth.php);
 * - senha em `POST /api/auth/password/change` (a API derruba as outras sessões);
 * - MFA em `/api/auth/mfa/*`;
 * - reenvio da confirmação de e-mail em `POST /api/auth/email/resend`;
 * - troca do e-mail de entrada, exportação dos dados e aparelhos conectados em
 *   `/api/auth/email/change*`, `/api/auth/account/export` e `/api/auth/sessions*`
 *   (backend-php/src/account.php).
 *
 * A troca do e-mail não é um campo deste formulário: o endereço novo só vale depois de
 * confirmar o link que chega NELE, então é um fluxo próprio, com senha e aviso ao
 * endereço antigo. O mesmo vale para o export, que pede a senha de novo: o arquivo
 * reúne endereço, telefone, pedidos e conversas num lugar só.
 */
export function CustomerAccount({ identity, onIdentity }: { identity: Identidade; onIdentity: (next: Identidade) => void }) {
  const [nome, setNome] = useState(identity.name ?? "");
  const [telefone, setTelefone] = useState(identity.whatsappLabel ?? "");
  const [novidadesWhats, setNovidadesWhats] = useState(identity.whatsappNews === true);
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

  // Exclusão da conta pedida pela própria pessoa (API em backend-php/src/account.php).
  // A conta não é apagada na hora: fica um prazo de carência em que ela continua
  // funcionando e dá para cancelar. É isso que estes campos acompanham.
  const [exclusaoEm, setExclusaoEm] = useState(identity.deletionScheduledAt ?? null);
  const [exclusaoDias, setExclusaoDias] = useState(identity.deletionDaysLeft ?? 0);
  const [exclusaoAberta, setExclusaoAberta] = useState(false);
  const [exclusaoSenha, setExclusaoSenha] = useState("");
  const [exclusaoCodigo, setExclusaoCodigo] = useState("");
  const [exclusaoPalavra, setExclusaoPalavra] = useState("");
  const [exclusaoBusy, setExclusaoBusy] = useState(false);
  const [exclusaoErro, setExclusaoErro] = useState("");
  const [exclusaoAviso, setExclusaoAviso] = useState("");

  // Troca do e-mail de entrada. `emailPendente` vem da API (users.pendingEmail): enquanto
  // tiver valor, a conta continua inteira no endereço atual e o novo só espera confirmação.
  const [emailPendente, setEmailPendente] = useState(identity.pendingEmail ?? null);
  const [emailAberto, setEmailAberto] = useState(false);
  const [emailNovo, setEmailNovo] = useState("");
  const [emailSenha, setEmailSenha] = useState("");
  const [emailCodigo, setEmailCodigo] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailErro, setEmailErro] = useState("");
  const [emailAviso, setEmailAviso] = useState("");

  // Exportar meus dados: pede a senha pelo mesmo motivo da exclusão.
  const [exportAberto, setExportAberto] = useState(false);
  const [exportSenha, setExportSenha] = useState("");
  const [exportCodigo, setExportCodigo] = useState("");
  const [exportBusy, setExportBusy] = useState(false);
  const [exportErro, setExportErro] = useState("");
  const [exportAviso, setExportAviso] = useState("");

  // Aparelhos conectados. Só carrega quando a pessoa abre: é uma consulta a mais, e a
  // maioria das visitas a esta tela é para outra coisa.
  const [sessoes, setSessoes] = useState<Sessao[] | null>(null);
  const [sessoesBusy, setSessoesBusy] = useState(false);
  const [sessoesErro, setSessoesErro] = useState("");
  const [sessoesAviso, setSessoesAviso] = useState("");

  // O plano escolhido na home fica no aparelho (ver src/lib/planos.ts). Lido num efeito
  // para o HTML do export estático e o da tela baterem na hidratação.
  const [plano, setPlano] = useState<Plano | undefined>(undefined);
  useEffect(() => { setPlano(planoEscolhidoSalvo()); }, []);

  const nomeLimpo = nome.trim();
  const telefoneLimpo = telefoneDigitos(telefone);
  const perfilMudou = nomeLimpo !== (identity.name ?? "").trim()
    || telefoneLimpo !== telefoneDigitos(identity.whatsapp)
    || novidadesWhats !== (identity.whatsappNews === true);
  const novaSenhaTamanho = Array.from(senhaNova).length;

  async function salvarPerfil(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPerfilBusy(true); setPerfilErro(""); setPerfilAviso("");
    try {
      // Manda só o que mudou: a rota recusa campo que ela não conhece e aceita
      // whatsapp: null para apagar o número guardado.
      const body: { name?: string; whatsapp?: string | null; whatsappNews?: boolean } = {};
      if (nomeLimpo !== (identity.name ?? "").trim()) body.name = nomeLimpo;
      if (telefoneLimpo !== telefoneDigitos(identity.whatsapp)) body.whatsapp = telefoneLimpo === "" ? null : telefoneLimpo;
      if (novidadesWhats !== (identity.whatsappNews === true)) body.whatsappNews = novidadesWhats;
      const atualizado = await sendJson<Identidade>("/api/auth/me", "PATCH", body);
      onIdentity(atualizado);
      setNome(atualizado.name ?? "");
      setTelefone(atualizado.whatsappLabel ?? "");
      setNovidadesWhats(atualizado.whatsappNews === true);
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
      setMfaErro(caught instanceof Error ? caught.message : "Não foi possível iniciar a verificação em duas etapas.");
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
      setMfaAviso("Duas etapas ativadas. Guarde os códigos de recuperação num lugar seguro.");
    } catch (caught) {
      setMfaErro(caught instanceof Error ? caught.message : "Não foi possível ativar a verificação em duas etapas.");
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
      setMfaAviso("Duas etapas desativadas.");
    } catch (caught) {
      setMfaErro(caught instanceof Error ? caught.message : "Não foi possível desativar a verificação em duas etapas.");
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

  async function pedirExclusao(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setExclusaoBusy(true); setExclusaoErro(""); setExclusaoAviso("");
    try {
      const atualizado = await sendJson<Identidade>("/api/auth/account/delete", "POST", {
        password: exclusaoSenha,
        // A API só pede o código quando a conta tem MFA; mandar vazio seria recusado.
        ...(mfaEnabled ? { code: exclusaoCodigo } : {}),
        confirm: exclusaoPalavra.trim().toUpperCase(),
      });
      onIdentity(atualizado);
      setExclusaoEm(atualizado.deletionScheduledAt ?? null);
      setExclusaoDias(atualizado.deletionDaysLeft ?? 0);
      setExclusaoAberta(false);
      setExclusaoSenha(""); setExclusaoCodigo(""); setExclusaoPalavra("");
      setExclusaoAviso("Pedido registrado. Enviamos um e-mail com a data e o jeito de cancelar.");
    } catch (caught) {
      setExclusaoErro(caught instanceof Error ? caught.message : "Não foi possível registrar o pedido.");
    } finally {
      setExclusaoBusy(false);
    }
  }

  async function cancelarExclusao() {
    setExclusaoBusy(true); setExclusaoErro(""); setExclusaoAviso("");
    try {
      const atualizado = await sendJson<Identidade>("/api/auth/account/delete/cancel", "POST", {});
      onIdentity(atualizado);
      setExclusaoEm(null);
      setExclusaoDias(0);
      setExclusaoAviso("Exclusão cancelada. Nada foi apagado.");
    } catch (caught) {
      setExclusaoErro(caught instanceof Error ? caught.message : "Não foi possível cancelar agora.");
    } finally {
      setExclusaoBusy(false);
    }
  }

  async function pedirTrocaDeEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setEmailBusy(true); setEmailErro(""); setEmailAviso("");
    try {
      const atualizado = await sendJson<Identidade>("/api/auth/email/change", "POST", {
        password: emailSenha,
        code: emailCodigo === "" ? undefined : emailCodigo,
        email: emailNovo.trim(),
      });
      onIdentity(atualizado);
      setEmailPendente(atualizado.pendingEmail ?? emailNovo.trim());
      setEmailAberto(false); setEmailNovo(""); setEmailSenha(""); setEmailCodigo("");
      setEmailAviso("Enviamos um link para o endereço novo. A troca só vale depois que você confirmar por lá.");
    } catch (caught) {
      setEmailErro(caught instanceof Error ? caught.message : "Não foi possível pedir a troca agora.");
    } finally {
      setEmailBusy(false);
    }
  }

  async function cancelarTrocaDeEmail() {
    setEmailBusy(true); setEmailErro(""); setEmailAviso("");
    try {
      const atualizado = await sendJson<Identidade>("/api/auth/email/change/cancel", "POST", {});
      onIdentity(atualizado);
      setEmailPendente(null);
      setEmailAviso("Troca cancelada. Sua conta continua no e-mail de sempre.");
    } catch (caught) {
      setEmailErro(caught instanceof Error ? caught.message : "Não foi possível cancelar agora.");
    } finally {
      setEmailBusy(false);
    }
  }

  async function exportarDados(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setExportBusy(true); setExportErro(""); setExportAviso("");
    try {
      const dados = await sendJson<Record<string, unknown>>("/api/auth/account/export", "POST", {
        password: exportSenha,
        code: exportCodigo === "" ? undefined : exportCodigo,
      });
      // O arquivo salvo no aparelho é o ponto: é a "cópia dos dados" que a LGPD garante,
      // e num formato que outro serviço consegue ler (portabilidade).
      const url = URL.createObjectURL(new Blob([JSON.stringify(dados, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `orange-meus-dados-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      setExportAberto(false); setExportSenha(""); setExportCodigo("");
      setExportAviso("Arquivo gerado. Procure na pasta de downloads do seu aparelho.");
    } catch (caught) {
      setExportErro(caught instanceof Error ? caught.message : "Não foi possível gerar o arquivo agora.");
    } finally {
      setExportBusy(false);
    }
  }

  async function carregarSessoes() {
    setSessoesBusy(true); setSessoesErro(""); setSessoesAviso("");
    try {
      const response = await apiFetch("/api/auth/sessions");
      if (!response.ok) throw new Error(await readError(response));
      const payload = await response.json() as { sessions: Sessao[] };
      setSessoes(payload.sessions);
    } catch (caught) {
      setSessoesErro(caught instanceof Error ? caught.message : "Não foi possível ver os aparelhos agora.");
    } finally {
      setSessoesBusy(false);
    }
  }

  async function sairDosOutros() {
    setSessoesBusy(true); setSessoesErro(""); setSessoesAviso("");
    try {
      const result = await sendJson<{ encerradas: number }>("/api/auth/sessions/revoke-others", "POST", {});
      setSessoesAviso(result.encerradas === 0
        ? "Não havia outro aparelho conectado."
        : `Pronto: ${result.encerradas} ${result.encerradas === 1 ? "aparelho saiu" : "aparelhos saíram"} da conta.`);
      await carregarSessoes();
    } catch (caught) {
      setSessoesErro(caught instanceof Error ? caught.message : "Não foi possível desconectar agora.");
    } finally {
      setSessoesBusy(false);
    }
  }

  // Passos que deixam a conta completa. O e-mail entra só quando a API diz que falta
  // confirmar (quem entrou com o Google já chega confirmado).
  const passos = [
    { label: "E-mail confirmado", falta: "Confirmar e-mail", pronto: identity.emailVerified !== false, alvo: "#conta-email" },
    { label: "WhatsApp cadastrado", falta: "Cadastrar WhatsApp", pronto: telefoneDigitos(identity.whatsapp) !== "", alvo: "#conta-dados" },
    { label: "Duas etapas ativas", falta: "Ativar duas etapas", pronto: mfaEnabled, alvo: "#conta-mfa" },
  ];
  const prontos = passos.filter((passo) => passo.pronto).length;

  // Os blocos vêm fechados: o atalho precisa abrir o certo antes de rolar até ele.
  function abrirBloco(event: MouseEvent<HTMLAnchorElement>, alvo: string) {
    const titulo = document.querySelector<HTMLElement>(alvo);
    if (!titulo) return;
    event.preventDefault();
    const bloco = titulo.closest("details");
    if (bloco) { bloco.open = true; bloco.querySelector("summary")?.focus({ preventScroll: true }); }
    titulo.scrollIntoView({ block: "start" });
  }

  return (
    <div className={styles.accountStack}>
      {(prontos < passos.length || plano) && <section className={styles.setupCard} aria-labelledby="conta-setup">
        <div>
          <h2 id="conta-setup">{prontos < passos.length ? "Complete sua conta" : "Sua conta está completa"}</h2>
          <p>{prontos} de {passos.length} prontos.{prontos < passos.length ? " Toque no que falta para resolver." : ""}</p>
        </div>
        <ul className={styles.setupList}>
          {passos.map((passo) => (
            <li key={passo.label} data-pronto={passo.pronto ? "sim" : "nao"}>
              {passo.pronto ? <Check size={14} aria-hidden="true" /> : <Circle size={14} aria-hidden="true" />}
              {/* O passo que falta leva direto ao painel que resolve ele: a tela é comprida,
                  e saber o que falta sem saber onde mexer não ajuda ninguém. */}
              {passo.pronto ? <span>{passo.label}</span> : <a href={passo.alvo} onClick={(event) => abrirBloco(event, passo.alvo)}>{passo.falta}</a>}
              <span className={styles.srOnly}>{passo.pronto ? " (pronto)" : " (falta fazer)"}</span>
            </li>
          ))}
        </ul>
        {plano && <p className={styles.setupPlano}>
          Plano que você escolheu: <strong>{plano.name}</strong> · {plano.amount} {plano.detail}
          {" "}<a href="/#planos">trocar</a>
        </p>}
      </section>}

      {/* Aviso de exclusão marcada. Fica no topo, acima de tudo, porque é a informação
          mais importante da tela enquanto o prazo corre — e traz o cancelar junto. */}
      {exclusaoEm && <div className={`${styles.accountAlert} ${styles.deleteAlert}`} role="alert">
        <TriangleAlert size={18} aria-hidden="true" />
        <div>
          <strong>
            {exclusaoDias > 0
              ? `Sua conta será apagada em ${exclusaoDias} ${exclusaoDias === 1 ? "dia" : "dias"}`
              : "Sua conta será apagada hoje"}
          </strong>
          <p>
            Marcada para {formatarData(exclusaoEm)}. Até lá nada muda: você continua entrando normalmente.
            Depois dessa data a conta e seus atendimentos somem, e não há como recuperar.
          </p>
          {exclusaoErro && <p className={styles.error} role="alert">{exclusaoErro}</p>}
          {exclusaoAviso && <p className={styles.notice} role="status">{exclusaoAviso}</p>}
        </div>
        <button type="button" className={styles.primaryButton} onClick={cancelarExclusao} disabled={exclusaoBusy}>
          {exclusaoBusy ? "Aguarde…" : "Cancelar exclusão"}
        </button>
      </div>}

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

      {/* Três grupos com título. Só "Seus dados" vem aberto, porque é o que mais se edita; o
          resto são linhas que dizem o que fazem e abrem ao toque, para a tela caber num olhar. */}
      <section className={styles.accountGroup} aria-labelledby="grupo-dados">
        <div className={styles.groupHead}>
          <h2 id="grupo-dados">Seus dados</h2>
        </div>

        <section className={styles.panel} aria-labelledby="conta-dados">
          <div className={styles.panelHeader}>
            <div className={styles.sectionTitle}>
              <UserRound size={17} aria-hidden="true" />
              <div><h3 id="conta-dados">Nome e WhatsApp</h3><p>É assim que a equipe Orange te chama e te encontra.</p></div>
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
                  <small className={styles.ticketDate}>Usamos para falar sobre seus pedidos e atendimentos. Deixe em branco para apagar.</small>
                </div>
              </div>
              {/* Aceite separado do número de propósito: o número é pedido para pedidos e
                  atendimento, e é só isso que a linha acima promete. Novidade é outra coisa,
                  então é outra escolha — desligada até a pessoa ligar. */}
              <label className={styles.newsField}>
                <input type="checkbox" checked={novidadesWhats} disabled={telefoneLimpo === ""}
                  onChange={(event) => { setNovidadesWhats(event.target.checked); setPerfilAviso(""); setPerfilErro(""); }} />
                <span>
                  Quero receber as novidades do site no WhatsApp.
                  <small>
                    {telefoneLimpo === ""
                      ? "Cadastre um WhatsApp acima para poder escolher isto."
                      : "Só as mudanças importantes, nunca promoção. Você pode desmarcar quando quiser, ou responder SAIR na conversa."}
                  </small>
                </span>
              </label>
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

      </section>

      <section className={styles.accountGroup} aria-labelledby="grupo-acesso">
        <div className={styles.groupHead}>
          <h2 id="grupo-acesso">Entrada e segurança</h2>
        </div>

        <div className={styles.accountGrid}>
          <details className={`${styles.panel} ${styles.fold}`}>
            <summary className={styles.panelHeader}>
              <div className={styles.sectionTitle}>
                <KeyRound size={17} aria-hidden="true" />
                <div><h3 id="conta-senha">Trocar a senha</h3><p>Ao salvar, os outros aparelhos conectados saem da conta.</p></div>
              </div>
              <ChevronDown className={styles.foldIcon} size={18} aria-hidden="true" />
            </summary>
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
          </details>

          <details className={`${styles.panel} ${styles.fold}`}>
            <summary className={styles.panelHeader}>
              <div className={styles.sectionTitle}>
                {mfaEnabled ? <BadgeCheck size={17} aria-hidden="true" /> : <ShieldCheck size={17} aria-hidden="true" />}
                <div>
                  <h3 id="conta-mfa">Verificação em duas etapas</h3>
                  <p>Uma confirmação extra do app autenticador ao entrar.</p>
                </div>
              </div>
              <span className={styles.status} data-status={mfaEnabled ? "RESOLVED" : "OPEN"}>{mfaEnabled ? "Ativo" : "Opcional"}</span>
              <ChevronDown className={styles.foldIcon} size={18} aria-hidden="true" />
            </summary>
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
                  <input className={styles.formInput} aria-label="Código para desativar as duas etapas" placeholder="Código atual ou de recuperação"
                    value={mfaCode} onChange={(event) => setMfaCode(event.target.value)} minLength={6} maxLength={32} required />
                  <button className={styles.secondaryButton} type="submit" disabled={mfaBusy}>{mfaBusy ? "Aguarde…" : "Desativar"}</button>
                </form>
                : <div className={styles.securityActions}>
                  <button className={styles.secondaryButton} type="button" onClick={iniciarMfa} disabled={mfaBusy}>
                    {mfaBusy ? "Preparando…" : "Ativar duas etapas"}
                  </button>
                </div>)}
              {backupCodes.length > 0 && <>
                <p className={styles.ticketDate}>Salve agora. Cada código serve uma vez e não aparece de novo.</p>
                <div className={styles.backupCodes}>{backupCodes.map((code) => <code key={code}>{code}</code>)}</div>
              </>}
              {mfaErro && <p className={styles.error} role="alert">{mfaErro}</p>}
              {mfaAviso && <p className={styles.notice} role="status">{mfaAviso}</p>}
            </div>
          </details>

          {/* E-mail de entrada. Fica fora de "Seus dados" porque não é um campo que salva:
              é um pedido que só se completa no endereço novo. */}
          <details className={`${styles.panel} ${styles.fold}`}>
          <summary className={styles.panelHeader}>
            <div className={styles.sectionTitle}>
              <AtSign size={17} aria-hidden="true" />
              <div><h3 id="conta-email">E-mail de entrada</h3><p>{identity.email}</p></div>
            </div>
            <ChevronDown className={styles.foldIcon} size={18} aria-hidden="true" />
            </summary>
          <div className={styles.detail}>
            <p className={styles.foldText}>É com este e-mail que você entra na conta e recebe os avisos.</p>
            {emailPendente
              ? <div className={styles.pendingEmail}>
                <p>
                  Esperando confirmação de <strong>{emailPendente}</strong>. Abra o link que enviamos para esse
                  endereço. Até lá, sua conta continua inteira no e-mail de sempre.
                </p>
                <div className={styles.securityActions}>
                  <button type="button" className={styles.secondaryButton} disabled={emailBusy} onClick={cancelarTrocaDeEmail}>
                    {emailBusy ? "Cancelando…" : "Cancelar a troca"}
                  </button>
                </div>
              </div>
              : !emailAberto
                ? <div className={styles.securityActions}>
                  <button type="button" className={styles.secondaryButton} onClick={() => { setEmailAberto(true); setEmailErro(""); setEmailAviso(""); }}>
                    Trocar meu e-mail
                  </button>
                </div>
                : <form className={styles.accountForm} onSubmit={pedirTrocaDeEmail}>
                  <label className={styles.formLabel} htmlFor="conta-email-novo">Novo e-mail</label>
                  <input className={styles.formInput} id="conta-email-novo" type="email" autoComplete="email"
                    inputMode="email" required maxLength={254} placeholder="voce@exemplo.com"
                    value={emailNovo} onChange={(event) => { setEmailNovo(event.target.value); setEmailErro(""); }} />
                  <label className={styles.formLabel} htmlFor="conta-email-senha">Sua senha</label>
                  <input className={styles.formInput} id="conta-email-senha" type="password" autoComplete="current-password"
                    required value={emailSenha} onChange={(event) => { setEmailSenha(event.target.value); setEmailErro(""); }} />
                  {mfaEnabled && <>
                    <label className={styles.formLabel} htmlFor="conta-email-codigo">Código do app autenticador</label>
                    <input className={styles.formInput} id="conta-email-codigo" inputMode="numeric" autoComplete="one-time-code"
                      placeholder="6 dígitos" minLength={6} maxLength={32} required
                      value={emailCodigo} onChange={(event) => { setEmailCodigo(event.target.value); setEmailErro(""); }} />
                  </>}
                  <small className={styles.ticketDate}>
                    Mandamos um link para o endereço novo e um aviso para o atual. Quando você confirmar,
                    todos os aparelhos saem da conta e você entra de novo com a mesma senha.
                  </small>
                  <div className={styles.formFoot}>
                    <button type="button" className={styles.textButton} onClick={() => {
                      setEmailAberto(false); setEmailNovo(""); setEmailSenha(""); setEmailCodigo(""); setEmailErro("");
                    }}>Deixar como está</button>
                    <button className={styles.primaryButton} type="submit" disabled={emailBusy || emailNovo.trim() === "" || emailSenha === ""}>
                      {emailBusy ? "Enviando…" : "Enviar link de confirmação"}
                    </button>
                  </div>
                </form>}
            {emailErro && <p className={styles.error} role="alert">{emailErro}</p>}
            {emailAviso && <p className={styles.notice} role="status">{emailAviso}</p>}
          </div>
        </details>

          {/* Aparelhos conectados. A sessão dura 12 horas, então a lista é curta de propósito —
              serve para a pergunta "esqueci a conta aberta em algum lugar?". */}
          <details className={`${styles.panel} ${styles.fold}`} onToggle={(event) => { if (event.currentTarget.open && sessoes === null && !sessoesBusy) void carregarSessoes(); }}>
          <summary className={styles.panelHeader}>
            <div className={styles.sectionTitle}>
              <MonitorSmartphone size={17} aria-hidden="true" />
              <div><h3 id="conta-aparelhos">Aparelhos conectados</h3><p>Onde sua conta está aberta agora.</p></div>
            </div>
            <ChevronDown className={styles.foldIcon} size={18} aria-hidden="true" />
            </summary>
          <div className={styles.detail}>
            {sessoes === null
              ? <div className={styles.securityActions}>
                <button type="button" className={styles.secondaryButton} disabled={sessoesBusy} onClick={carregarSessoes}>
                  {sessoesBusy ? "Procurando…" : "Ver aparelhos conectados"}
                </button>
              </div>
              : <>
                <ul className={styles.deviceList}>
                  {sessoes.map((sessao) => (
                    <li key={`${sessao.aparelho}-${sessao.entrouEm ?? ""}`} data-atual={sessao.atual ? "sim" : "nao"}>
                      <strong>{sessao.aparelho}{sessao.atual ? " · este aqui" : ""}</strong>
                      <small className={styles.ticketDate}>
                        {sessao.entrouEm ? `Entrou em ${formatarData(sessao.entrouEm)}` : "Entrada sem registro"}
                        {sessao.ip ? ` · ${sessao.ip}` : ""}
                      </small>
                    </li>
                  ))}
                </ul>
                <div className={styles.securityActions}>
                  <button type="button" className={styles.secondaryButton} disabled={sessoesBusy} onClick={carregarSessoes}>
                    {sessoesBusy ? "Atualizando…" : "Atualizar"}
                  </button>
                  {sessoes.length > 1 && <button type="button" className={styles.secondaryButton} disabled={sessoesBusy} onClick={sairDosOutros}>
                    Sair dos outros aparelhos
                  </button>}
                </div>
              </>}
            {sessoesErro && <p className={styles.error} role="alert">{sessoesErro}</p>}
            {sessoesAviso && <p className={styles.notice} role="status">{sessoesAviso}</p>}
          </div>
        </details>

        </div>
      </section>

      <section className={styles.accountGroup} aria-labelledby="grupo-privacidade">
        <div className={styles.groupHead}>
          <h2 id="grupo-privacidade">Privacidade e dados</h2>
        </div>

        <details className={`${styles.panel} ${styles.fold}`}>
          <summary className={styles.panelHeader}>
            <div className={styles.sectionTitle}>
              <FileDown size={17} aria-hidden="true" />
              <div><h3 id="conta-privacidade">Baixar meus dados</h3><p>Uma cópia de tudo que guardamos sobre você.</p></div>
            </div>
            <ChevronDown className={styles.foldIcon} size={18} aria-hidden="true" />
          </summary>
          <div className={styles.detail}>
          <p className={styles.foldText}>
            Você pode baixar aqui mesmo uma cópia de tudo que a Orange guarda sobre você — conta, pedidos,
            atendimentos, cupons e os e-mails que enviamos. É um direito seu pela LGPD, e não precisa de chamado.
            Para corrigir algo que não dá para editar nesta tela, escreva para <a className={styles.notice} href="mailto:orange@bebaorange.com">orange@bebaorange.com</a>.
            {identity.termsAcceptedAt
              ? ` Você aceitou os Termos e a Política de privacidade em ${formatarData(identity.termsAcceptedAt)}.`
              : ""}
          </p>
          {!exportAberto
            ? <div className={styles.securityActions}>
              <button type="button" className={styles.secondaryButton} onClick={() => { setExportAberto(true); setExportErro(""); setExportAviso(""); }}>
                Baixar meus dados
              </button>
              <a className={styles.secondaryButton} href="/privacidade">Política de privacidade</a>
              <a className={styles.secondaryButton} href="/cookies">Preferências de cookies</a>
              <a className={styles.secondaryButton} href="/termos">Termos de uso</a>
            </div>
            : <form className={styles.accountForm} onSubmit={exportarDados}>
              <label className={styles.formLabel} htmlFor="export-senha">Confirme sua senha</label>
              <input className={styles.formInput} id="export-senha" type="password" autoComplete="current-password"
                required value={exportSenha} onChange={(event) => { setExportSenha(event.target.value); setExportErro(""); }} />
              {mfaEnabled && <>
                <label className={styles.formLabel} htmlFor="export-codigo">Código do app autenticador</label>
                <input className={styles.formInput} id="export-codigo" inputMode="numeric" autoComplete="one-time-code"
                  placeholder="6 dígitos" minLength={6} maxLength={32} required
                  value={exportCodigo} onChange={(event) => { setExportCodigo(event.target.value); setExportErro(""); }} />
              </>}
              <small className={styles.ticketDate}>
                O arquivo reúne seu endereço, telefone, pedidos e conversas num lugar só, então pedimos a senha
                de novo. Senha e códigos de recuperação não entram nele.
              </small>
              <div className={styles.formFoot}>
                <button type="button" className={styles.textButton} onClick={() => {
                  setExportAberto(false); setExportSenha(""); setExportCodigo(""); setExportErro("");
                }}>Agora não</button>
                <button className={styles.primaryButton} type="submit" disabled={exportBusy || exportSenha === ""}>
                  {exportBusy ? "Gerando…" : "Baixar arquivo (.json)"}
                </button>
              </div>
            </form>}
          {exportErro && <p className={styles.error} role="alert">{exportErro}</p>}
          {exportAviso && <p className={styles.notice} role="status">{exportAviso}</p>}
          </div>
        </details>

        {/* Exclusão da conta: fica por último e separado do resto, porque é a única ação
            da tela que não dá para desfazer depois do prazo. Não é um chamado para a
            equipe abrir — é um direito da LGPD, e por isso resolve aqui mesmo. */}
        {!exclusaoEm && <details className={`${styles.panel} ${styles.fold} ${styles.deletePanel}`}>
          <summary className={styles.panelHeader}>
            <div className={styles.sectionTitle}>
              <Trash2 size={17} aria-hidden="true" />
              <div><h3 id="conta-exclusao">Apagar minha conta</h3><p>Com 30 dias para mudar de ideia.</p></div>
            </div>
            <ChevronDown className={styles.foldIcon} size={18} aria-hidden="true" />
          </summary>
          <div className={styles.detail}>
          <p className={styles.foldText}>
            Apaga seus dados de cliente e todo o seu histórico de atendimento. Fica um prazo de
            <strong> 30 dias</strong> antes de valer: durante esse tempo a conta funciona normalmente e você
            pode cancelar aqui. Passado o prazo, não há como recuperar.
          </p>
          <p className={styles.deleteFinePrint}>
            Pedidos já feitos continuam registrados por obrigação fiscal, mas sem seu nome, e-mail ou telefone.
          </p>
          {!exclusaoAberta
            ? <div className={styles.securityActions}>
              <button type="button" className={styles.secondaryButton} onClick={() => { setExclusaoAberta(true); setExclusaoErro(""); setExclusaoAviso(""); }}>
                Quero apagar minha conta
              </button>
              {exclusaoAviso && <p className={styles.notice} role="status">{exclusaoAviso}</p>}
            </div>
            : <form className={styles.accountForm} onSubmit={pedirExclusao}>
              <label className={styles.formLabel} htmlFor="exclusao-senha">Sua senha</label>
              <input className={styles.formInput} id="exclusao-senha" type="password" autoComplete="current-password"
                required value={exclusaoSenha} onChange={(event) => { setExclusaoSenha(event.target.value); setExclusaoErro(""); }} />
              {mfaEnabled && <>
                <label className={styles.formLabel} htmlFor="exclusao-codigo">Código do app autenticador</label>
                <input className={styles.formInput} id="exclusao-codigo" inputMode="numeric" autoComplete="one-time-code"
                  placeholder="6 dígitos" minLength={6} maxLength={32} required
                  value={exclusaoCodigo} onChange={(event) => { setExclusaoCodigo(event.target.value); setExclusaoErro(""); }} />
              </>}
              <label className={styles.formLabel} htmlFor="exclusao-palavra">Digite <strong>APAGAR</strong> para confirmar</label>
              <input className={styles.formInput} id="exclusao-palavra" type="text" autoComplete="off" spellCheck={false}
                placeholder="APAGAR" required
                value={exclusaoPalavra} onChange={(event) => { setExclusaoPalavra(event.target.value); setExclusaoErro(""); }} />
              <div className={styles.formFoot}>
                <button type="button" className={styles.textButton} onClick={() => {
                  setExclusaoAberta(false); setExclusaoSenha(""); setExclusaoCodigo(""); setExclusaoPalavra(""); setExclusaoErro("");
                }}>Deixar como está</button>
                <button className={styles.primaryButton} type="submit"
                  disabled={exclusaoBusy || exclusaoSenha === "" || exclusaoPalavra.trim().toUpperCase() !== "APAGAR"}>
                  {exclusaoBusy ? "Registrando…" : "Marcar exclusão em 30 dias"}
                </button>
              </div>
              {exclusaoErro && <p className={styles.error} role="alert">{exclusaoErro}</p>}
            </form>}
          </div>
        </details>}
      </section>
    </div>
  );
}
