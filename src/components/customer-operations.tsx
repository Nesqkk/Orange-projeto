"use client";

import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Bot, ChevronRight, House, LifeBuoy, MessageCircle, Package, Plus, UserRound } from "lucide-react";
import styles from "@/app/central-de-operacoes/portal.module.css";
import { apiFetch } from "@/lib/api";
import {
  formatDateTime, formatTime, mergeTickets, readError, sendJson, statusLabels, upsertTicket, useLiveSync,
  useStickToBottom, useTypingSignal, useUnreadTitle, type SyncResponse, type Ticket, type TicketMessage,
} from "@/lib/support";
import { CustomerAccount } from "@/components/customer-account";
import { CustomerHome, type Aba } from "@/components/customer-home";
import { CustomerOrders } from "@/components/customer-orders";
import { mascararTelefone, primeiroNome, type Identidade } from "@/lib/conta";
import { useTelaEstreita } from "@/lib/use-tela-estreita";

type SupportInfo = { botEnabled: boolean; botName: string; openNow: boolean | null; nextChange: string | null };
type Contact = { whatsapp: string | null; whatsappLabel: string | null; enabled: boolean };
// `curto` é o nome na barra de baixo do celular, onde quatro itens dividem a largura.
const abas: { id: Aba; label: string; curto: string; descricao: string; icone: typeof LifeBuoy }[] = [
  { id: "inicio", label: "Início", curto: "Início", descricao: "", icone: House },
  { id: "atendimento", label: "Atendimento", curto: "Ajuda", descricao: "Fale com a equipe Orange e acompanhe as respostas.", icone: LifeBuoy },
  { id: "pedidos", label: "Meus pedidos", curto: "Pedidos", descricao: "O pagamento e a retirada de cada pedido.", icone: Package },
  { id: "conta", label: "Minha conta", curto: "Conta", descricao: "Toque em um item para ver ou mudar.", icone: UserRound },
];

/** Aba pedida na URL: /central-de-operacoes/?aba=pedidos (e ?chamado= sempre cai no atendimento). */
function abaDaUrl(): Aba {
  if (typeof window === "undefined") return "inicio";
  const params = new URLSearchParams(window.location.search);
  if (params.get("chamado")) return "atendimento";
  const pedida = params.get("aba");
  return abas.find((item) => item.id === pedida)?.id ?? "inicio";
}

function authorLabel(message: TicketMessage) {
  if (message.kind === "BOT") return message.author.name || "Assistente Orange";
  if (message.kind === "SYSTEM") return "Orange";
  return message.author.role === "CUSTOMER" ? "Você" : message.author.name ? `${message.author.name.split(" ")[0]} · Equipe Orange` : "Equipe Orange";
}

/**
 * Área do cliente: Início, Atendimento, Meus pedidos e Minha conta.
 *
 * O Início diz o que espera a pessoa e leva ao resto. Cada tela tem endereço próprio
 * (?aba=), então o "voltar" do navegador funciona e dá para mandar o link de uma delas.
 * No celular o menu fica fixo embaixo, e a lista de chamados e a conversa se alternam
 * (uma por vez), como num app de mensagens.
 */
export function CustomerOperations({ identity, onIdentity }: { identity: Identidade; onIdentity: (next: Identidade) => void }) {
  const router = useRouter();
  const { email, name } = identity;
  const [aba, setAba] = useState<Aba>("inicio");
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true);
  const [showComposer, setShowComposer] = useState(false);
  // No celular a conversa ocupa a tela inteira; este estado diz se estamos na lista ou nela.
  const [conversaAberta, setConversaAberta] = useState(false);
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
  const cursor = useRef<string | null>(null);
  const reading = useRef(new Set<string>());
  const estreita = useTelaEstreita();

  const selected = tickets.find((ticket) => ticket.id === selectedId) ?? null;
  const unreadTotal = tickets.reduce((sum, ticket) => sum + ticket.unread, 0);
  // A lista misturava chamado vivo com chamado encerrado, na mesma ordem de atualização:
  // quem tinha histórico precisava caçar o que ainda espera resposta. Agora são dois grupos,
  // e o que está em aberto fica sempre em cima.
  const gruposDeChamados = [
    { titulo: "Em aberto", itens: tickets.filter((ticket) => ticket.status !== "CLOSED") },
    { titulo: "Encerrados", itens: tickets.filter((ticket) => ticket.status === "CLOSED") },
  ];
  const abertos = gruposDeChamados[0].itens.length;
  // Num celular na lista, a conversa não está na tela: a API precisa seguir avisando por e-mail.
  const conversaNaTela = aba === "atendimento" && !showComposer && (!estreita || conversaAberta);
  const signalTyping = useTypingSignal(selected && selected.status !== "CLOSED" ? selected.id : null);
  const messagesRef = useStickToBottom(selected?.messages.length, selectedId);
  useUnreadTitle(unreadTotal);

  // A aba vem da URL (link do e-mail de aviso), só depois da hidratação.
  // O popstate cobre o "voltar" e o "avançar" do navegador.
  useEffect(() => {
    const ler = () => setAba(abaDaUrl());
    ler();
    window.addEventListener("popstate", ler);
    return () => window.removeEventListener("popstate", ler);
  }, []);

  const sync = useCallback(async () => {
    const params = new URLSearchParams();
    if (cursor.current) params.set("since", cursor.current);
    if (selectedId && !showComposer) {
      params.set("open", selectedId);
      // Com a conversa visível, a API não manda e-mail quando a equipe responde.
      if (conversaNaTela && document.visibilityState === "visible") params.set("visible", "1");
    }
    try {
      const response = await apiFetch(`/api/support/sync?${params}`, { cache: "no-store" });
      if (response.status === 401) { router.replace("/login"); return; }
      if (!response.ok) throw new Error(await readError(response));
      const data = await response.json() as SyncResponse;
      cursor.current = data.now;
      setTickets((current) => mergeTickets(current, data.tickets, data.full));
      if (data.full) {
        // Link do e-mail de aviso: /central-de-operacoes/?chamado=<id> abre direto a conversa.
        const wanted = new URLSearchParams(window.location.search).get("chamado");
        const abrir = wanted && data.tickets.some((ticket) => ticket.id === wanted) ? wanted : "";
        setSelectedId((current) => current || abrir || data.tickets[0]?.id || "");
        if (abrir) setConversaAberta(true);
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
  }, [router, selectedId, showComposer, conversaNaTela]);

  useEffect(() => { void sync(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLiveSync(sync, Boolean(selectedId) && conversaNaTela);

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
    if (!selected || !conversaNaTela || selected.unread === 0 || document.hidden || reading.current.has(selected.id)) return;
    const id = selected.id;
    reading.current.add(id);
    sendJson<Ticket>(`/api/support/tickets/${id}/read`, "POST")
      .then((ticket) => setTickets((current) => upsertTicket(current, ticket)))
      .catch(() => undefined)
      .finally(() => reading.current.delete(id));
  }, [selected, conversaNaTela]);

  function irPara(destino: Aba) {
    setError(""); setNotice("");
    if (destino !== aba) {
      // Troca a query inteira: um ?chamado= antigo mandaria o recarregar de volta para a conversa.
      window.history.pushState(null, "", destino === "inicio" ? window.location.pathname : `?aba=${destino}`);
      setAba(destino);
    }
    window.scrollTo({ top: 0 });
  }

  function navegar(event: MouseEvent<HTMLAnchorElement>, destino: Aba) {
    // Ctrl/Cmd + clique segue abrindo em outra aba do navegador.
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    // Tocar em "Ajuda" já estando nela volta para a lista de chamados.
    if (destino === "atendimento" && aba === "atendimento") voltarParaLista();
    irPara(destino);
  }

  function abrirChamado(id: string) {
    irPara("atendimento");
    setSelectedId(id);
    setShowComposer(false);
    setConversaAberta(true);
    setError("");
  }

  function abrirComposer() {
    setShowComposer(true);
    setConversaAberta(true);
    irPara("atendimento");
  }

  function voltarParaLista() {
    setConversaAberta(false);
    setShowComposer(false);
    setError("");
  }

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
      setSelectedId(ticket.id); setShowComposer(false); setConversaAberta(true);
      setNotice(ticket.contactPreference === "WHATSAPP"
        ? `Chamado ${ticket.protocol} enviado. A equipe vai chamar no WhatsApp ${ticket.whatsappLabel} citando esse protocolo.`
        : ticket.botState === "ACTIVE" || ticket.messages.some((message) => message.kind === "BOT")
          ? `Chamado ${ticket.protocol} enviado. A assistente já respondeu aqui embaixo.`
          : `Chamado ${ticket.protocol} enviado. A equipe Orange responde por aqui, e a conversa atualiza sozinha.`);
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

  async function logout() {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/login"); router.refresh();
  }

  const saudacao = primeiroNome(name);
  const telaAtual = abas.find((item) => item.id === aba) ?? abas[0];

  return (
    <main className={styles.page}>
      <header className={styles.topbar}>
        <a className={styles.brand} href="/"><span className={styles.brandIcon}>O</span><span>BEBA ORANGE</span></a>
        <div className={styles.topActions}><span>{email}</span><button type="button" onClick={logout}>Sair</button></div>
      </header>
      <div className={styles.pageContent}>
        <div className={`${styles.heading} ${aba === "atendimento" && conversaAberta ? styles.headingConversa : ""}`}>
          <div>
            {aba === "inicio" ? <h1>Olá{saudacao ? `, ${saudacao}` : ""}</h1>
              : <><h1>{telaAtual.label}</h1><p>{telaAtual.descricao}</p></>}
          </div>
        </div>

        {/* Links de verdade, e não role="tab": cada tela tem endereço. No celular o CSS fixa este
            mesmo menu na base da tela. */}
        <nav className={styles.tabs} aria-label="Sua área">
          {abas.map(({ id, label, curto, icone: Icone }) => (
            <a key={id} href={id === "inicio" ? "/central-de-operacoes/" : `?aba=${id}`} aria-current={aba === id ? "page" : undefined}
              className={`${styles.tab} ${aba === id ? styles.tabActive : ""}`} onClick={(event) => navegar(event, id)}>
              <Icone size={17} aria-hidden="true" />
              <span className={styles.tabLong}>{label}</span><span className={styles.tabShort}>{curto}</span>
              {id === "atendimento" && unreadTotal > 0 && <span className={styles.unreadBadge} aria-label={`${unreadTotal} ${unreadTotal === 1 ? "mensagem nova" : "mensagens novas"}`}>{unreadTotal > 9 ? "9+" : unreadTotal}</span>}
            </a>
          ))}
        </nav>

        {aba === "atendimento" && <div className={styles.tabPanel}>
          {(error || notice) && <p className={error ? styles.error : styles.notice} role={error ? "alert" : "status"}>{error || notice}</p>}

          <div className={styles.liveBar} role="status">
            <span className={styles.liveDot} data-state={offline ? "off" : info?.openNow === false ? "away" : "on"} aria-hidden="true" />
            <span>{offline ? "Reconectando… suas mensagens continuam salvas."
              : info?.openNow === false ? `Equipe fora do horário${info.nextChange ? ` · ${info.nextChange.toLowerCase()}` : ""}.${info.botEnabled ? ` A ${info.botName} responde na hora.` : " Responderemos assim que voltarmos."}`
                : info?.botEnabled ? `Ao vivo. A ${info.botName} responde na hora e chama a equipe quando precisar.` : "Ao vivo. As respostas da equipe aparecem aqui sem atualizar a página."}</span>
          </div>

          <div className={`${styles.columns} ${conversaAberta ? styles.verConversa : styles.verLista}`}>
            <section className={`${styles.panel} ${styles.listColumn}`} aria-label="Meus chamados">
              <div className={styles.panelHeader}>
                <div>
                  <h2>Meus chamados</h2>
                  <p>
                    {abertos > 0 ? `${abertos} em aberto` : "Nenhum em aberto"}
                    {tickets.length !== abertos ? ` · ${tickets.length} no total` : ""}
                    {unreadTotal ? ` · ${unreadTotal} ${unreadTotal === 1 ? "nova" : "novas"}` : ""}
                  </p>
                </div>
                <button className={styles.primaryButton} type="button" onClick={abrirComposer}>
                  <Plus size={15} aria-hidden="true" /> Novo chamado
                </button>
              </div>
              {loading ? <div className={styles.empty}><span>Carregando chamados…</span></div> : tickets.length ? <div className={styles.ticketList}>
                {gruposDeChamados.map((grupo) => grupo.itens.length === 0 ? null : <Fragment key={grupo.titulo}>
                  <p className={styles.ticketGroup}>{grupo.titulo}<span>{grupo.itens.length}</span></p>
                  {grupo.itens.map((ticket) => <button key={ticket.id} type="button" className={`${styles.ticketItem} ${ticket.id === selectedId && !showComposer ? styles.ticketSelected : ""}`} onClick={() => abrirChamado(ticket.id)}>
                    <span className={styles.ticketTitle}><strong>{ticket.subject}</strong><small>{ticket.protocol ? `${ticket.protocol} · ` : ""}atualizado {formatTime(ticket.updatedAt)}{ticket.contactPreference === "WHATSAPP" ? " · WhatsApp" : ""}</small></span>
                    <span className={styles.ticketSide}>
                      {ticket.unread > 0 && <span className={styles.unreadBadge} aria-label={`${ticket.unread} ${ticket.unread === 1 ? "mensagem nova" : "mensagens novas"}`}>{ticket.unread > 9 ? "9+" : ticket.unread}</span>}
                      <span className={styles.status} data-status={ticket.status}>{statusLabels[ticket.status]}</span>
                      <ChevronRight className={styles.ticketChevron} size={16} aria-hidden="true" />
                    </span>
                  </button>)}
                </Fragment>)}
              </div> : <div className={styles.empty}>
                <strong>Nenhum chamado ainda</strong>
                <span>Um chamado é uma conversa com a equipe Orange. Abra um sempre que precisar de ajuda.</span>
                <button className={styles.primaryButton} type="button" onClick={abrirComposer}>Abrir um chamado</button>
              </div>}
            </section>

            <section className={`${styles.panel} ${styles.detailColumn}`} aria-label={showComposer ? "Novo chamado" : "Conversa de atendimento"}>
              <button type="button" className={styles.backToList} onClick={voltarParaLista}>
                <ArrowLeft size={15} aria-hidden="true" /> Meus chamados
              </button>
              {showComposer ? <><div className={styles.panelHeader}><div><h2>Novo chamado</h2><p>Diga o assunto e conte o que aconteceu.</p></div></div><div className={styles.detail}><form className={styles.newTicketForm} onSubmit={submitTicket}>
                <label className={styles.formLabel} htmlFor="subject">Assunto</label><input className={styles.formInput} id="subject" name="subject" minLength={4} maxLength={160} placeholder="Ex.: Dúvida sobre meu pedido" required />
                <label className={styles.formLabel} htmlFor="content">Mensagem</label><textarea className={styles.formTextarea} id="content" name="content" minLength={10} maxLength={4000} placeholder="Conte os detalhes. Se for sobre um pedido, inclua o código dele." required />
                {contact?.enabled && <fieldset className={styles.contactChoice}>
                  <legend className={styles.formLabel}>Como prefere ser atendido?</legend>
                  <label><input type="radio" name="contact-preference" checked={!wantsWhatsapp} onChange={() => setWantsWhatsapp(false)} /> Por aqui, no chat</label>
                  <label><input type="radio" name="contact-preference" checked={wantsWhatsapp} onChange={() => setWantsWhatsapp(true)} /> <MessageCircle size={14} aria-hidden="true" /> Pelo WhatsApp</label>
                  {wantsWhatsapp && <><label className={styles.formLabel} htmlFor="whatsapp">Seu WhatsApp com DDD</label><input className={styles.formInput} id="whatsapp" type="tel" inputMode="tel" autoComplete="tel-national" value={phone} onChange={(event) => setPhone(mascararTelefone(event.target.value))} placeholder="(61) 99999-9999" required /><small className={styles.ticketDate}>A equipe chama nesse número citando o protocolo do chamado. Usamos o número só para este atendimento.</small></>}
                </fieldset>}
                <div className={styles.formFoot}><span className={styles.ticketDate}>{info?.botEnabled ? `A ${info.botName} responde na hora; se precisar, ela chama a equipe.` : "As respostas aparecem nesta página, sem precisar atualizar."}</span><button className={styles.primaryButton} type="submit" disabled={busy}>{busy ? "Enviando…" : "Enviar chamado"}</button></div>
              </form></div></> : selected ? <div className={styles.detail}>
                <div className={styles.ticketHeading}><div>{selected.protocol && <p className={styles.protocol}>Protocolo <strong>{selected.protocol}</strong></p>}<h2>{selected.subject}</h2><p>Aberto em {formatDateTime(selected.createdAt)}{selected.botState === "ACTIVE" ? " · com a assistente" : selected.botState === "HANDOFF" ? " · na fila da equipe" : ""}</p></div><span className={styles.status} data-status={selected.status}>{statusLabels[selected.status]}</span></div>
                {contact?.enabled && selected.status !== "CLOSED" && <div className={styles.contactBox}>
                  {selected.contactPreference === "WHATSAPP" && !editingContact
                    ? <><MessageCircle size={15} aria-hidden="true" /><span>Atendimento pelo WhatsApp <strong>{selected.whatsappLabel}</strong>{selected.whatsappContactedAt ? " · a equipe já chamou" : " · a equipe vai chamar"}. Cite o protocolo {selected.protocol}.</span><button type="button" className={styles.textButton} onClick={() => setEditingContact(true)}>Trocar número</button><button type="button" className={styles.textButton} disabled={busy} onClick={() => void saveContact("CHAT")}>Prefiro o chat</button></>
                    : editingContact || selected.contactPreference === "WHATSAPP"
                      ? <form className={styles.contactForm} onSubmit={(event) => { event.preventDefault(); void saveContact("WHATSAPP"); }}><label className={styles.formLabel} htmlFor="ticket-whatsapp">WhatsApp com DDD</label><input className={styles.formInput} id="ticket-whatsapp" type="tel" inputMode="tel" autoComplete="tel-national" value={phone} onChange={(event) => setPhone(mascararTelefone(event.target.value))} placeholder="(61) 99999-9999" required /><button type="submit" className={styles.secondaryButton} disabled={busy}>Salvar</button><button type="button" className={styles.textButton} onClick={() => setEditingContact(false)}>Cancelar</button></form>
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
                {selected.status !== "CLOSED" ? <form className={styles.replyForm} onSubmit={submitReply}><label className={styles.formLabel} htmlFor="reply">Responder</label><textarea className={styles.formTextarea} id="reply" value={reply} onChange={(event) => { setReply(event.target.value); signalTyping(); }} onKeyDown={replyKeyDown} minLength={2} maxLength={4000} placeholder="Escreva sua mensagem…" required /><div className={styles.formFoot}><span className={styles.ticketDate}>Enter envia · Shift + Enter quebra a linha.</span><button className={styles.primaryButton} type="submit" disabled={busy || !reply.trim()}>{busy ? "Enviando…" : "Enviar mensagem"}</button></div></form> : <p className={styles.notice}>Este chamado foi encerrado. Se precisar de mais ajuda, abra um novo.</p>}
              </div> : <div className={styles.empty}>
                <strong>Converse com a equipe Orange</strong>
                <span>Escolha um chamado na lista para ler as mensagens, ou abra um novo.</span>
                <button className={styles.primaryButton} type="button" onClick={abrirComposer}>Abrir um chamado</button>
              </div>}
            </section>
          </div>

        </div>}

        {aba === "inicio" && <CustomerHome identity={identity} tickets={tickets} carregando={loading} irPara={irPara} abrirChamado={abrirChamado} novoChamado={abrirComposer} />}

        {aba === "pedidos" && <div className={styles.tabPanel}>
          <CustomerOrders />
        </div>}

        {aba === "conta" && <div className={styles.tabPanel}>
          <CustomerAccount identity={identity} onIdentity={onIdentity} />
        </div>}
      </div>
    </main>
  );
}
