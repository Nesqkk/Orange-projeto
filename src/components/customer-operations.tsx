"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { ArrowRight, Bot, Gift, MessageCircle, UsersRound } from "lucide-react";
import styles from "@/app/central-de-operacoes/portal.module.css";
import { apiFetch } from "@/lib/api";
import {
  formatDateTime, formatTime, mergeTickets, readError, sendJson, statusLabels, upsertTicket, useLiveSync,
  useStickToBottom, useTypingSignal, useUnreadTitle, type SyncResponse, type Ticket, type TicketMessage,
} from "@/lib/support";

type MfaSetup = { secret: string; otpauthUrl: string };
type SupportInfo = { botEnabled: boolean; botName: string; openNow: boolean | null; nextChange: string | null };
type Contact = { whatsapp: string | null; whatsappLabel: string | null; enabled: boolean };

/** (61) 99999-9999 enquanto digita; a API valida e normaliza de novo. */
function maskPhone(value: string) {
  const digits = value.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "").slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  const split = digits.length === 11 ? 7 : 6;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, split)}-${digits.slice(split)}`;
}

async function errorMessage(response: Response) {
  return readError(response);
}

function authorLabel(message: TicketMessage) {
  if (message.kind === "BOT") return message.author.name || "Assistente Orange";
  if (message.kind === "SYSTEM") return "Orange";
  return message.author.role === "CUSTOMER" ? "Você" : message.author.name ? `${message.author.name.split(" ")[0]} · Equipe Orange` : "Equipe Orange";
}

export function CustomerOperations({ email, name, mfaEnabled: initialMfa }: { email: string; name?: string | null; mfaEnabled: boolean }) {
  const router = useRouter();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true);
  const [showComposer, setShowComposer] = useState(false);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [info, setInfo] = useState<SupportInfo | null>(null);
  const [typing, setTyping] = useState<{ id: string; name: string | null } | null>(null);
  const [offline, setOffline] = useState(false);
  const [contact, setContact] = useState<Contact | null>(null);
  const [wantsWhatsapp, setWantsWhatsapp] = useState(false);
  const [phone, setPhone] = useState("");
  const [editingContact, setEditingContact] = useState(false);
  const [mfaEnabled, setMfaEnabled] = useState(initialMfa);
  const [mfaSetup, setMfaSetup] = useState<MfaSetup | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const cursor = useRef<string | null>(null);
  const reading = useRef(new Set<string>());

  const selected = tickets.find((ticket) => ticket.id === selectedId) ?? null;
  const unreadTotal = tickets.reduce((sum, ticket) => sum + ticket.unread, 0);
  const signalTyping = useTypingSignal(selected && selected.status !== "CLOSED" ? selected.id : null);
  const messagesRef = useStickToBottom(selected?.messages.length, selectedId);
  useUnreadTitle(unreadTotal);

  const sync = useCallback(async () => {
    const params = new URLSearchParams();
    if (cursor.current) params.set("since", cursor.current);
    if (selectedId && !showComposer) {
      params.set("open", selectedId);
      // Com a conversa visível, a API não manda e-mail quando a equipe responde.
      if (document.visibilityState === "visible") params.set("visible", "1");
    }
    try {
      const response = await apiFetch(`/api/support/sync?${params}`, { cache: "no-store" });
      if (response.status === 401) { router.replace("/login"); return; }
      if (!response.ok) throw new Error(await errorMessage(response));
      const data = await response.json() as SyncResponse;
      cursor.current = data.now;
      setTickets((current) => mergeTickets(current, data.tickets, data.full));
      if (data.full) {
        // Link do e-mail de aviso: /central-de-operacoes/?chamado=<id> abre direto a conversa.
        const wanted = new URLSearchParams(window.location.search).get("chamado");
        setSelectedId((current) => current || (wanted && data.tickets.some((ticket) => ticket.id === wanted) ? wanted : data.tickets[0]?.id) || "");
      }
      setTyping(data.open?.typing ? { id: data.open.id, name: data.open.typingName } : null);
      setOffline(false);
    } catch (caught) {
      // Sem a primeira carga não há o que mostrar; depois disso, só avisa que está reconectando.
      if (!cursor.current) setError(caught instanceof Error ? caught.message : "Não foi possível carregar os atendimentos.");
      setOffline(true);
    } finally {
      setLoading(false);
    }
  }, [router, selectedId, showComposer]);

  useEffect(() => { void sync(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLiveSync(sync, Boolean(selectedId) && !showComposer);

  useEffect(() => {
    apiFetch("/api/support/contact", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json() as Contact;
        setContact(data);
        if (data.whatsappLabel) setPhone(data.whatsappLabel);
      })
      .catch(() => undefined);
    apiFetch("/api/support/info", { cache: "no-store" })
      .then(async (response) => response.ok ? setInfo(await response.json() as SupportInfo) : undefined)
      .catch(() => undefined);
  }, []);

  // Conversa aberta e visível com mensagem nova: marca como lida.
  useEffect(() => {
    if (!selected || showComposer || selected.unread === 0 || document.hidden || reading.current.has(selected.id)) return;
    const id = selected.id;
    reading.current.add(id);
    sendJson<Ticket>(`/api/support/tickets/${id}/read`, "POST")
      .then((ticket) => setTickets((current) => upsertTicket(current, ticket)))
      .catch(() => undefined)
      .finally(() => reading.current.delete(id));
  }, [selected, showComposer]);

  async function submitTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const ticket = await sendJson<Ticket>("/api/support/tickets", "POST", {
        subject: form.get("subject"), content: form.get("content"),
        contactPreference: wantsWhatsapp ? "WHATSAPP" : "CHAT", whatsapp: wantsWhatsapp ? phone : undefined,
      });
      setTickets((current) => upsertTicket(current, ticket));
      setSelectedId(ticket.id); setShowComposer(false);
      setNotice(ticket.contactPreference === "WHATSAPP"
        ? `Solicitação ${ticket.protocol} enviada. A equipe vai chamar no WhatsApp ${ticket.whatsappLabel} citando esse protocolo.`
        : ticket.botState === "ACTIVE" || ticket.messages.some((message) => message.kind === "BOT")
          ? `Solicitação ${ticket.protocol} enviada. A assistente já respondeu aqui embaixo.`
          : `Solicitação ${ticket.protocol} enviada. A equipe Orange responde por aqui, e a conversa atualiza sozinha.`);
      formElement.reset();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível abrir o atendimento.");
    } finally { setBusy(false); }
  }

  async function sendReply() {
    if (!selected || !reply.trim() || busy) return;
    setBusy(true); setError("");
    try {
      const ticket = await sendJson<Ticket>(`/api/support/tickets/${selected.id}/messages`, "POST", { content: reply });
      setTickets((current) => upsertTicket(current, ticket));
      setReply("");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível enviar a mensagem."); }
    finally { setBusy(false); }
  }

  async function saveContact(preference: "CHAT" | "WHATSAPP") {
    if (!selected) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const ticket = await sendJson<Ticket>(`/api/support/tickets/${selected.id}/contact`, "PATCH", preference === "WHATSAPP" ? { contactPreference: "WHATSAPP", whatsapp: phone } : { contactPreference: "CHAT" });
      setTickets((current) => upsertTicket(current, ticket));
      setEditingContact(false);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível salvar o WhatsApp."); }
    finally { setBusy(false); }
  }

  function submitReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendReply();
  }

  function replyKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendReply();
    }
  }

  const lastMine = selected ? [...selected.messages].reverse().find((message) => message.author.role === "CUSTOMER") : undefined;
  const seen = Boolean(lastMine && selected?.otherReadAt && selected.otherReadAt >= lastMine.createdAt && selected.messages.at(-1)?.id === lastMine.id);
  const typingHere = typing && selected && typing.id === selected.id ? typing : null;

  async function startMfa() {
    setBusy(true); setError(""); setNotice(""); setBackupCodes([]);
    try {
      const response = await apiFetch("/api/auth/mfa/setup", { method: "POST" });
      if (!response.ok) throw new Error(await errorMessage(response));
      setMfaSetup(await response.json() as MfaSetup);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível iniciar o MFA."); }
    finally { setBusy(false); }
  }

  async function confirmMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const response = await apiFetch("/api/auth/mfa/enable", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: mfaCode }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json() as { enabled: boolean; backupCodes: string[] };
      setMfaEnabled(result.enabled); setBackupCodes(result.backupCodes); setMfaSetup(null); setMfaCode("");
      setNotice("MFA ativado. Guarde os códigos de recuperação em um local seguro.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível ativar o MFA."); }
    finally { setBusy(false); }
  }

  async function disableMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const response = await apiFetch("/api/auth/mfa/disable", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: mfaCode }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      setMfaEnabled(false); setBackupCodes([]); setMfaCode(""); setNotice("MFA desativado.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível desativar o MFA."); }
    finally { setBusy(false); }
  }

  async function logout() {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/login"); router.refresh();
  }

  return (
    <main className={styles.page}>
      <header className={styles.topbar}>
        <a className={styles.brand} href="/"><span className={styles.brandIcon}>O</span><span>BEBA ORANGE</span></a>
        <div className={styles.topActions}><span>{email}</span><button type="button" onClick={logout}>Sair</button></div>
      </header>
      <div className={styles.pageContent}>
        <div className={styles.heading}>
          <div><p className={styles.eyebrow}>CENTRAL DE OPERAÇÕES / CLIENTE</p><h1>Atendimento</h1><p>Olá{name ? `, ${name}` : ""}. Acompanhe suas solicitações e converse com a equipe Orange.</p></div>
          <button className={styles.primaryButton} type="button" onClick={() => { setShowComposer((value) => !value); setError(""); }}>{showComposer ? "Voltar aos chamados" : "Nova solicitação"}</button>
        </div>

        {(error || notice) && <p className={error ? styles.error : styles.notice} role={error ? "alert" : "status"}>{error || notice}</p>}
        <section className={styles.welcomeCard} aria-label="Boas-vindas à Orange">
          <div className={styles.welcomeCopy}>
            <h2>Valeu por se cadastrar!</h2>
            <p>Agora você tá na lista. Quando a Orange começar a vender, você fica sabendo antes de todo mundo.</p>
          </div>
          <div className={styles.welcomeCoupon} aria-label="10% de desconto na primeira compra">
            <small>Seu presente</small>
            <strong>10% OFF</strong>
            <span>na primeira compra</span>
            <small>O código chega quando a Orange abrir.</small>
          </div>
        </section>

        <section className={styles.aboutOrange} aria-labelledby="about-orange-title">
          <div className={styles.aboutIntro}>
            <h2 id="about-orange-title">Prazer,<br />Orange.<em>Suco de laranja de Brasília.</em></h2>
            <div className={styles.orangeMascot} aria-hidden="true">
              <svg viewBox="0 0 180 180" role="presentation">
                <path d="M53 94 32 119m95-25 21 25M72 135l-3 21m40-21 3 21" />
                <path d="M90 39c8-20 23-25 39-22-5 16-17 24-37 23" className={styles.mascotLeaf} />
                <circle cx="90" cy="93" r="44" />
                <circle cx="75" cy="91" r="3" className={styles.mascotFace} />
                <circle cx="105" cy="91" r="3" className={styles.mascotFace} />
                <path d="M78 105q12 12 24 0" className={styles.mascotFace} />
              </svg>
            </div>
          </div>
          <div className={styles.aboutItems}>
            <article className={styles.aboutItem}>
              <figure><Image src="/orange-logo-96.png" alt="" width={96} height={96} /></figure>
              <p>A ideia é simples: laranja espremida, com aquele gosto que acorda. O Orange+ também tem uma opção com colágeno.</p>
            </article>
            <article className={styles.aboutItem}>
              <figure className={styles.aboutIcon}><UsersRound aria-hidden="true" /></figure>
              <p>A proposta prevê garrafas retornáveis, cashback e parceria com cooperativas. A meta do primeiro ano é devolver 100 mil garrafas ao ciclo.</p>
            </article>
            <article className={styles.aboutItem}>
              <figure className={styles.aboutIcon}><Gift aria-hidden="true" /></figure>
              <div>
                <p>Dá para comprar avulso ou assinar. Os primeiros 1.000 apoiadores poderão conhecer o kit numerado Founders.</p>
                <a href="/#linha">Ver o kit Founders <ArrowRight size={15} aria-hidden="true" /></a>
              </div>
            </article>
          </div>
        </section>

        <div className={styles.liveBar} role="status">
          <span className={styles.liveDot} data-state={offline ? "off" : info?.openNow === false ? "away" : "on"} aria-hidden="true" />
          <span>{offline ? "Reconectando… suas mensagens continuam salvas."
            : info?.openNow === false ? `Equipe fora do horário${info.nextChange ? ` · ${info.nextChange.toLowerCase()}` : ""}.${info.botEnabled ? ` A ${info.botName} responde na hora.` : " Responderemos assim que voltarmos."}`
              : info?.botEnabled ? `Ao vivo. A ${info.botName} responde na hora e chama a equipe quando precisar.` : "Ao vivo. As respostas da equipe aparecem aqui sem atualizar a página."}</span>
        </div>

        <div className={styles.columns}>
          <section className={styles.panel} aria-label="Minhas solicitações">
            <div className={styles.panelHeader}><h2>Minhas solicitações</h2><p>{tickets.length} {tickets.length === 1 ? "chamado" : "chamados"}{unreadTotal ? ` · ${unreadTotal} ${unreadTotal === 1 ? "nova" : "novas"}` : ""}</p></div>
            {loading ? <div className={styles.empty}><span>Carregando solicitações…</span></div> : tickets.length ? <div className={styles.ticketList}>
              {tickets.map((ticket) => <button key={ticket.id} type="button" className={`${styles.ticketItem} ${ticket.id === selectedId && !showComposer ? styles.ticketSelected : ""}`} onClick={() => { setSelectedId(ticket.id); setShowComposer(false); setError(""); }}>
                <span className={styles.ticketTitle}><strong>{ticket.subject}</strong><small>{ticket.protocol ? `${ticket.protocol} · ` : ""}atualizado {formatTime(ticket.updatedAt)}{ticket.contactPreference === "WHATSAPP" ? " · WhatsApp" : ""}</small></span>
                <span className={styles.ticketSide}>
                  {ticket.unread > 0 && <span className={styles.unreadBadge} aria-label={`${ticket.unread} ${ticket.unread === 1 ? "mensagem nova" : "mensagens novas"}`}>{ticket.unread > 9 ? "9+" : ticket.unread}</span>}
                  <span className={styles.status} data-status={ticket.status}>{statusLabels[ticket.status]}</span>
                </span>
              </button>)}
            </div> : <div className={styles.empty}><strong>Nenhuma solicitação ainda</strong><span>Quando precisar de ajuda, abra um chamado para falar com a equipe Orange.</span></div>}
          </section>

          <section className={styles.panel} aria-label={showComposer ? "Nova solicitação" : "Conversa de atendimento"}>
            {showComposer ? <><div className={styles.panelHeader}><h2>Nova solicitação</h2><p>Descreva como podemos ajudar.</p></div><div className={styles.detail}><form className={styles.newTicketForm} onSubmit={submitTicket}>
              <label className={styles.formLabel} htmlFor="subject">Assunto</label><input className={styles.formInput} id="subject" name="subject" minLength={4} maxLength={160} placeholder="Ex.: Dúvida sobre meu pedido" required />
              <label className={styles.formLabel} htmlFor="content">Mensagem</label><textarea className={styles.formTextarea} id="content" name="content" minLength={10} maxLength={4000} placeholder="Conte os detalhes da sua solicitação…" required />
              {contact?.enabled && <fieldset className={styles.contactChoice}>
                <legend className={styles.formLabel}>Como prefere ser atendido?</legend>
                <label><input type="radio" name="contact-preference" checked={!wantsWhatsapp} onChange={() => setWantsWhatsapp(false)} /> Por aqui, no chat</label>
                <label><input type="radio" name="contact-preference" checked={wantsWhatsapp} onChange={() => setWantsWhatsapp(true)} /> <MessageCircle size={14} aria-hidden="true" /> Pelo WhatsApp</label>
                {wantsWhatsapp && <><label className={styles.formLabel} htmlFor="whatsapp">Seu WhatsApp com DDD</label><input className={styles.formInput} id="whatsapp" type="tel" inputMode="tel" autoComplete="tel-national" value={phone} onChange={(event) => setPhone(maskPhone(event.target.value))} placeholder="(61) 99999-9999" required /><small className={styles.ticketDate}>A equipe chama nesse número citando o protocolo do chamado. Usamos o número só para este atendimento.</small></>}
              </fieldset>}
              <div className={styles.formFoot}><span className={styles.ticketDate}>{info?.botEnabled ? `A ${info.botName} responde na hora; se precisar, ela chama a equipe.` : "As respostas aparecem nesta página, sem precisar atualizar."}</span><button className={styles.primaryButton} type="submit" disabled={busy}>{busy ? "Enviando…" : "Enviar solicitação"}</button></div>
            </form></div></> : selected ? <div className={styles.detail}>
              <div className={styles.ticketHeading}><div>{selected.protocol && <p className={styles.protocol}>Protocolo <strong>{selected.protocol}</strong></p>}<h2>{selected.subject}</h2><p>Aberto em {formatDateTime(selected.createdAt)}{selected.botState === "ACTIVE" ? " · com a assistente" : selected.botState === "HANDOFF" ? " · na fila da equipe" : ""}</p></div><span className={styles.status} data-status={selected.status}>{statusLabels[selected.status]}</span></div>
              {contact?.enabled && selected.status !== "CLOSED" && <div className={styles.contactBox}>
                {selected.contactPreference === "WHATSAPP" && !editingContact
                  ? <><MessageCircle size={15} aria-hidden="true" /><span>Atendimento pelo WhatsApp <strong>{selected.whatsappLabel}</strong>{selected.whatsappContactedAt ? " · a equipe já chamou" : " · a equipe vai chamar"}. Cite o protocolo {selected.protocol}.</span><button type="button" className={styles.textButton} onClick={() => setEditingContact(true)}>Trocar número</button><button type="button" className={styles.textButton} disabled={busy} onClick={() => void saveContact("CHAT")}>Prefiro o chat</button></>
                  : editingContact || selected.contactPreference === "WHATSAPP"
                    ? <form className={styles.contactForm} onSubmit={(event) => { event.preventDefault(); void saveContact("WHATSAPP"); }}><label className={styles.formLabel} htmlFor="ticket-whatsapp">WhatsApp com DDD</label><input className={styles.formInput} id="ticket-whatsapp" type="tel" inputMode="tel" autoComplete="tel-national" value={phone} onChange={(event) => setPhone(maskPhone(event.target.value))} placeholder="(61) 99999-9999" required /><button type="submit" className={styles.secondaryButton} disabled={busy}>Salvar</button><button type="button" className={styles.textButton} onClick={() => setEditingContact(false)}>Cancelar</button></form>
                    : <><MessageCircle size={15} aria-hidden="true" /><span>Prefere falar pelo WhatsApp?</span><button type="button" className={styles.textButton} onClick={() => setEditingContact(true)}>Informar meu número</button></>}
              </div>}
              <div className={styles.messages} ref={messagesRef} aria-live="polite" aria-relevant="additions">{selected.messages.map((message) => message.kind === "SYSTEM"
                ? <p key={message.id} className={styles.systemMessage}>{message.content}</p>
                : <article key={message.id} className={`${styles.message} ${message.author.role === "CUSTOMER" ? styles.messageMine : ""} ${message.kind === "BOT" ? styles.messageBot : ""}`}>
                  <div className={styles.messageTop}>{message.kind === "BOT" && <Bot size={13} aria-hidden="true" />}<strong>{authorLabel(message)}</strong><time dateTime={message.createdAt}>{formatTime(message.createdAt)}</time></div><p>{message.content}</p>
                </article>)}
                {seen && <p className={styles.seenMark}>Visto pela equipe</p>}
                {typingHere && <p className={styles.typing}><span aria-hidden="true"><i /><i /><i /></span>{typingHere.name ?? "Equipe Orange"} está digitando…</p>}
              </div>
              {selected.status !== "CLOSED" ? <form className={styles.replyForm} onSubmit={submitReply}><label className={styles.formLabel} htmlFor="reply">Responder</label><textarea className={styles.formTextarea} id="reply" value={reply} onChange={(event) => { setReply(event.target.value); signalTyping(); }} onKeyDown={replyKeyDown} minLength={2} maxLength={4000} placeholder="Escreva sua mensagem…" required /><div className={styles.formFoot}><span className={styles.ticketDate}>Enter envia · Shift + Enter quebra a linha.</span><button className={styles.primaryButton} type="submit" disabled={busy || !reply.trim()}>{busy ? "Enviando…" : "Enviar mensagem"}</button></div></form> : <p className={styles.notice}>Esta solicitação foi encerrada. Se precisar de mais ajuda, crie um novo chamado.</p>}
            </div> : <div className={styles.empty}><strong>Converse com a equipe Orange</strong><span>Selecione uma solicitação para acompanhar as mensagens ou crie um novo chamado.</span></div>}
          </section>
        </div>

        <section className={`${styles.panel} ${styles.securityPanel}`}>
          <div className={styles.securityTop}><span className={styles.status} data-status={mfaEnabled ? "RESOLVED" : "OPEN"}>{mfaEnabled ? "Protegida" : "Opcional"}</span><h2>Autenticação em duas etapas (MFA)</h2></div>
          <p>Use um app autenticador para adicionar uma confirmação ao entrar na sua conta. Você também recebe códigos de recuperação para emergências.</p>
          {mfaSetup && <><p>Adicione a conta manualmente no app autenticador com esta chave:</p><div className={styles.secretBox}>{mfaSetup.secret}</div><p><a href={mfaSetup.otpauthUrl} className={styles.notice}>Abrir no app autenticador compatível</a></p><form className={styles.securityActions} onSubmit={confirmMfa}><input className={styles.formInput} aria-label="Código do app autenticador" inputMode="numeric" autoComplete="one-time-code" placeholder="Código de 6 dígitos" value={mfaCode} onChange={(event) => setMfaCode(event.target.value)} minLength={6} maxLength={6} required /><button className={styles.primaryButton} type="submit" disabled={busy}>{busy ? "Verificando…" : "Ativar MFA"}</button><button type="button" className={styles.textButton} onClick={() => { setMfaSetup(null); setMfaCode(""); }}>Cancelar</button></form></>}
          {mfaEnabled && !mfaSetup ? <form className={styles.securityActions} onSubmit={disableMfa}><input className={styles.formInput} aria-label="Código para desativar MFA" placeholder="Código atual ou de recuperação" value={mfaCode} onChange={(event) => setMfaCode(event.target.value)} minLength={6} maxLength={32} required /><button className={styles.secondaryButton} type="submit" disabled={busy}>{busy ? "Aguarde…" : "Desativar MFA"}</button></form> : !mfaSetup && <div className={styles.securityActions}><button className={styles.secondaryButton} type="button" onClick={startMfa} disabled={busy}>{busy ? "Preparando…" : "Configurar MFA"}</button></div>}
          {backupCodes.length > 0 && <><p>Salve estes códigos agora. Cada código só pode ser usado uma vez e não poderá ser exibido novamente.</p><div className={styles.backupCodes}>{backupCodes.map((code) => <code key={code}>{code}</code>)}</div></>}
        </section>
      </div>
    </main>
  );
}
