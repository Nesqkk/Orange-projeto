"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  BarChart3, Bell, BellOff, Bot, Check, ChevronLeft, CircleHelp, Clock3, ExternalLink, History, MessageCircle,
  MessageSquareText, NotebookPen, Search, Settings2, UserRoundCheck, X, Zap,
} from "lucide-react";
import { useTelaEstreita } from "@/lib/use-tela-estreita";
import { apiFetch } from "@/lib/api";
import {
  formatDateTime, formatTime, mergeTickets, readError, sendJson, statusLabels, upsertTicket, useLiveSync,
  useStickToBottom, useTypingSignal, useUnreadTitle, type SyncResponse, type Ticket, type TicketMessage, type TicketStatus,
} from "@/lib/support";
import { SupportBotPanel, SupportQuickRepliesPanel, SupportRulesPanel } from "@/components/admin-support-config";
import { SupportStats } from "@/components/admin-support-stats";

type Tab = "inbox" | "stats" | "bot" | "quick" | "rules";
type Filter = "active" | "waiting" | "mine" | "bot" | "whatsapp" | "RESOLVED" | "CLOSED" | "all";
type WhatsappDraft = { ticketId: string; label: string; protocol: string; text: string; url: string | null };
type Agent = { id: string; email: string; name: string | null; canConfigure: boolean };
export type QuickReply = { id: string; title: string; shortcut: string | null; content: string; sortOrder: number };

const isActive = (ticket: Ticket) => ticket.status === "OPEN" || ticket.status === "IN_PROGRESS";

function firstName(value: string | null | undefined) {
  return (value ?? "").trim().split(/\s+/)[0] ?? "";
}

function waitingFor(value: string | null | undefined) {
  if (!value) return "";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 1) return "agora";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

/**
 * Rótulo do dia para separar as mensagens na conversa.
 *
 * Cada mensagem mostra só a hora. Num chamado que atravessa dias isso fica ilegível:
 * "09:12" depois de "18:40" não diz se passou meia hora ou três dias. O divisor aparece
 * quando o dia muda, igual a qualquer aplicativo de conversa.
 */
function rotuloDoDia(iso: string) {
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "";
  const dia = (valor: Date) => new Date(valor.getFullYear(), valor.getMonth(), valor.getDate()).getTime();
  const diferenca = Math.round((dia(new Date()) - dia(data)) / 86400000);
  if (diferenca === 0) return "Hoje";
  if (diferenca === 1) return "Ontem";
  return new Intl.DateTimeFormat("pt-BR", {
    day: "numeric", month: "long",
    year: data.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  }).format(data);
}

/** Duas mensagens caíram em dias diferentes? */
function mudouDeDia(anterior: string | undefined, atual: string) {
  if (!anterior) return true;
  return new Date(anterior).toDateString() !== new Date(atual).toDateString();
}

function preview(ticket: Ticket) {
  const last = [...ticket.messages].reverse().find((message) => message.kind !== "NOTE");
  if (!last) return "";
  const who = last.kind === "BOT" ? "Bot: " : last.author.role === "ADMIN" ? "Equipe: " : "";
  return who + last.content.replace(/\s+/g, " ").slice(0, 90);
}

interface AdminSupportProps {
  adminId?: string;
  adminName?: string | null;
  permissions?: string[];
  onWaitingChange?: (count: number) => void;
}

export function AdminSupport({ adminId, adminName, permissions, onWaitingChange }: AdminSupportProps) {
  // Sem a lista (sessão antiga) mostra tudo; a API confere a permissão de novo em cada rota.
  const canConfigure = !permissions || permissions.includes("support.configure");
  const [tab, setTab] = useState<Tab>("inbox");
  const tabs: { id: Tab; label: string; icon: typeof Bot; show: boolean }[] = [
    { id: "inbox", label: "Conversas", icon: MessageSquareText, show: true },
    { id: "stats", label: "Desempenho", icon: BarChart3, show: true },
    { id: "bot", label: "Bot", icon: Bot, show: canConfigure },
    { id: "quick", label: "Respostas rápidas", icon: Zap, show: canConfigure },
    { id: "rules", label: "Horário e regras", icon: Settings2, show: canConfigure },
  ];

  return <>
    <nav className="support-tabs segmented" aria-label="Áreas do atendimento">
      {tabs.filter((item) => item.show).map(({ id, label, icon: Icon }) => <button key={id} type="button" className={tab === id ? "segmented-active" : ""} aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}><Icon size={14} aria-hidden="true" />{label}</button>)}
    </nav>
    {/* A fila fica montada mesmo em outra aba: continua sincronizando e mantém o número do menu certo. */}
    <div hidden={tab !== "inbox"}><SupportInbox adminId={adminId} adminName={adminName} canConfigure={canConfigure} onWaitingChange={onWaitingChange} /></div>
    {tab === "stats" && <SupportStats />}
    {tab === "bot" && canConfigure && <SupportBotPanel />}
    {tab === "quick" && canConfigure && <SupportQuickRepliesPanel />}
    {tab === "rules" && canConfigure && <SupportRulesPanel />}
  </>;
}

function SupportInbox({ adminId, adminName, canConfigure, onWaitingChange }: { adminId?: string; adminName?: string | null; canConfigure: boolean; onWaitingChange?: (count: number) => void }) {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [filter, setFilter] = useState<Filter>("active");
  const [search, setSearch] = useState("");
  const [reply, setReply] = useState("");
  const [mode, setMode] = useState<"reply" | "note">("reply");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [customerTyping, setCustomerTyping] = useState<string | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [quickReplies, setQuickReplies] = useState<QuickReply[]>([]);
  const [alerts, setAlerts] = useState(false);
  const [whatsapp, setWhatsapp] = useState<WhatsappDraft | null>(null);
  // No celular a fila e a conversa não cabem lado a lado: aparece uma de cada vez, como
  // numa caixa de entrada de telefone. `verConversa` diz qual das duas está na tela.
  const estreita = useTelaEstreita(820);
  const [verConversa, setVerConversa] = useState(false);
  const cursor = useRef<string | null>(null);
  const reading = useRef(new Set<string>());
  const seenUnread = useRef(new Map<string, number>());

  const selected = tickets.find((ticket) => ticket.id === selectedId) ?? null;
  const signalTyping = useTypingSignal(selected && mode === "reply" && selected.status !== "CLOSED" ? selected.id : null);
  const messagesRef = useStickToBottom(selected?.messages.length, selectedId);
  const waitingCount = tickets.filter((ticket) => ticket.waiting).length;
  useUnreadTitle(tickets.reduce((sum, ticket) => sum + (isActive(ticket) ? ticket.unread : 0), 0));
  useEffect(() => { if (!loading) onWaitingChange?.(waitingCount); }, [loading, waitingCount, onWaitingChange]);

  const filters: { id: Filter; label: string; test: (ticket: Ticket) => boolean }[] = useMemo(() => [
    { id: "active", label: "Ativos", test: isActive },
    { id: "waiting", label: "Aguardando", test: (ticket) => ticket.waiting },
    { id: "mine", label: "Meus", test: (ticket) => isActive(ticket) && !!adminId && ticket.assignedTo?.id === adminId },
    { id: "bot", label: "Com o bot", test: (ticket) => isActive(ticket) && ticket.botState === "ACTIVE" },
    { id: "whatsapp", label: "WhatsApp", test: (ticket) => isActive(ticket) && ticket.contactPreference === "WHATSAPP" },
    { id: "RESOLVED", label: "Resolvidos", test: (ticket) => ticket.status === "RESOLVED" },
    { id: "CLOSED", label: "Encerrados", test: (ticket) => ticket.status === "CLOSED" },
    { id: "all", label: "Todos", test: () => true },
  ], [adminId]);
  const term = search.trim().toLocaleLowerCase("pt-BR");
  const activeFilter = filters.find((item) => item.id === filter) ?? filters[0];
  const visible = tickets.filter((ticket) => activeFilter.test(ticket)
    && (!term || `${ticket.protocol ?? ""} ${ticket.subject} ${ticket.user?.name ?? ""} ${ticket.user?.email ?? ""} ${ticket.whatsapp ?? ""}`.toLocaleLowerCase("pt-BR").includes(term)));

  const notify = useCallback((incoming: Ticket[]) => {
    for (const ticket of incoming) {
      const before = seenUnread.current.get(ticket.id) ?? 0;
      seenUnread.current.set(ticket.id, ticket.unread);
      if (!alerts || !document.hidden || ticket.unread <= before || typeof Notification === "undefined" || Notification.permission !== "granted") continue;
      const last = [...ticket.messages].reverse().find((message) => message.author.role === "CUSTOMER");
      new Notification(`${ticket.user?.name || ticket.user?.email || "Cliente"}: ${ticket.subject}`, { body: last?.content.slice(0, 140) ?? "Nova mensagem", tag: ticket.id });
    }
  }, [alerts]);

  const sync = useCallback(async () => {
    const params = new URLSearchParams();
    if (cursor.current) params.set("since", cursor.current);
    if (selectedId) params.set("open", selectedId);
    try {
      const response = await apiFetch(`/api/admin/operations/tickets/sync?${params}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await readError(response, "Não foi possível carregar os chamados."));
      const data = await response.json() as SyncResponse;
      if (data.full) data.tickets.forEach((ticket) => seenUnread.current.set(ticket.id, ticket.unread));
      else notify(data.tickets);
      cursor.current = data.now;
      setTickets((current) => mergeTickets(current, data.tickets, data.full));
      if (data.full) setSelectedId((current) => current || data.tickets.find(isActive)?.id || data.tickets[0]?.id || "");
      setCustomerTyping(data.open?.typing ? data.open.id : null);
      setOffline(false);
    } catch (caught) {
      if (!cursor.current) setError(caught instanceof Error ? caught.message : "Não foi possível carregar os chamados.");
      setOffline(true);
    } finally {
      setLoading(false);
    }
  }, [selectedId, notify]);

  useEffect(() => { void sync(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLiveSync(sync, Boolean(selectedId));

  // Setas (ou J/K) andam pela fila sem tirar a mão do teclado: em hora de pico a pessoa
  // do atendimento passa o dia nesta tela. Fica de fora quando o foco está num campo,
  // senão escrever "j" numa resposta trocaria de conversa.
  useEffect(() => {
    function aoTeclar(evento: globalThis.KeyboardEvent) {
      if (evento.ctrlKey || evento.metaKey || evento.altKey) return;
      const foco = document.activeElement;
      if (foco instanceof HTMLInputElement || foco instanceof HTMLTextAreaElement || foco instanceof HTMLSelectElement) return;
      const passo = evento.key === "ArrowDown" || evento.key === "j" ? 1 : evento.key === "ArrowUp" || evento.key === "k" ? -1 : 0;
      if (passo === 0 || visible.length === 0) return;
      evento.preventDefault();
      const atual = visible.findIndex((ticket) => ticket.id === selectedId);
      const proximo = atual === -1 ? 0 : Math.min(visible.length - 1, Math.max(0, atual + passo));
      setSelectedId(visible[proximo].id);
    }
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [visible, selectedId]);

  useEffect(() => {
    apiFetch("/api/admin/support/agents", { cache: "no-store" }).then(async (response) => { if (response.ok) setAgents(await response.json() as Agent[]); }).catch(() => undefined);
    apiFetch("/api/admin/support/quick-replies", { cache: "no-store" }).then(async (response) => { if (response.ok) setQuickReplies(await response.json() as QuickReply[]); }).catch(() => undefined);
    setAlerts(typeof Notification !== "undefined" && Notification.permission === "granted" && localStorage.getItem("orange-alertas-suporte") === "1");
  }, []);

  useEffect(() => {
    if (!selected || selected.unread === 0 || document.hidden || reading.current.has(selected.id)) return;
    const id = selected.id;
    reading.current.add(id);
    sendJson<Ticket>(`/api/support/tickets/${id}/read`, "POST")
      .then((ticket) => { seenUnread.current.set(ticket.id, ticket.unread); setTickets((current) => upsertTicket(current, ticket)); })
      .catch(() => undefined)
      .finally(() => reading.current.delete(id));
  }, [selected]);

  async function toggleAlerts() {
    if (alerts) { setAlerts(false); localStorage.removeItem("orange-alertas-suporte"); return; }
    if (typeof Notification === "undefined") { setError("Este navegador não mostra alertas."); return; }
    const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    if (permission !== "granted") { setError("O navegador bloqueou os alertas. Libere nas configurações do site."); return; }
    setAlerts(true); localStorage.setItem("orange-alertas-suporte", "1");
    setNotice("Alertas ligados: avisamos quando um cliente escrever e esta aba estiver em segundo plano.");
  }

  async function run(action: () => Promise<Ticket>, success?: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const ticket = await action();
      setTickets((current) => upsertTicket(current, ticket));
      if (success) setNotice(success);
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível concluir.");
      return false;
    } finally { setBusy(false); }
  }

  async function openWhatsapp(ticket: Ticket) {
    setBusy(true); setError("");
    try {
      const response = await apiFetch(`/api/admin/operations/tickets/${ticket.id}/whatsapp`, { cache: "no-store" });
      if (!response.ok) throw new Error(await readError(response));
      const data = await response.json() as { label: string; protocol: string; text: string };
      setWhatsapp({ ticketId: ticket.id, label: data.label, protocol: data.protocol, text: data.text, url: null });
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível preparar o WhatsApp."); }
    finally { setBusy(false); }
  }

  async function confirmWhatsapp() {
    if (!whatsapp) return;
    setBusy(true); setError("");
    try {
      const result = await sendJson<{ url: string; ticket: Ticket }>(`/api/admin/operations/tickets/${whatsapp.ticketId}/whatsapp`, "POST", { text: whatsapp.text });
      setTickets((current) => upsertTicket(current, result.ticket));
      setWhatsapp((current) => current && { ...current, url: result.url });
      // Pode ser bloqueado pelo navegador; o botão "Abrir conversa" fica no diálogo de qualquer jeito.
      window.open(result.url, "_blank", "noopener,noreferrer");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível registrar o contato."); }
    finally { setBusy(false); }
  }

  async function send() {
    if (!selected || !reply.trim() || busy) return;
    const content = reply;
    const ok = await run(() => mode === "note"
      ? sendJson<Ticket>(`/api/admin/operations/tickets/${selected.id}/notes`, "POST", { content })
      : sendJson<Ticket>(`/api/support/tickets/${selected.id}/messages`, "POST", { content }));
    if (ok) setReply("");
  }

  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void send(); }

  function fill(content: string) {
    return content
      .replaceAll("{nome}", firstName(selected?.user?.name) || "tudo bem")
      .replaceAll("{atendente}", firstName(adminName) || "Equipe Orange");
  }

  const shortcutQuery = mode === "reply" && /^\/[\w-]*$/.test(reply) ? reply.slice(1).toLowerCase() : null;
  const suggestions = shortcutQuery === null ? [] : quickReplies.filter((item) => (item.shortcut ?? "").startsWith(shortcutQuery) || item.title.toLowerCase().includes(shortcutQuery)).slice(0, 5);

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.key === "Tab" || event.key === "Enter") && suggestions.length && !event.shiftKey) {
      event.preventDefault();
      setReply(fill(suggestions[0].content));
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  }

  const assignee = selected?.assignedTo ?? null;
  const mine = !!assignee && assignee.id === adminId;
  // Outros chamados do mesmo cliente, tirados do que já está carregado — sem pedir nada
  // à API. Saber que é a terceira vez que a pessoa escreve muda como se responde.
  const outrosDoCliente = selected?.user?.email
    ? tickets.filter((ticket) => ticket.id !== selected.id && ticket.user?.email === selected.user?.email)
    : [];
  const lastPublic = selected ? [...selected.messages].reverse().find((message) => message.kind !== "NOTE") : undefined;
  const seen = Boolean(lastPublic && lastPublic.author.role !== "CUSTOMER" && selected?.otherReadAt && selected.otherReadAt >= lastPublic.createdAt);

  return <>
    <section className="support-toolbar">
      <div className="filter-tabs" role="tablist" aria-label="Filtrar conversas">
        {filters.map((item) => <button key={item.id} className={`filter-tab ${filter === item.id ? "filter-tab-active" : ""}`} type="button" role="tab" aria-selected={filter === item.id} onClick={() => setFilter(item.id)}>{item.label}<span>{tickets.filter(item.test).length}</span></button>)}
      </div>
      <div className="tool-actions">
        <label className="search-field"><Search size={16} /><input type="search" aria-label="Buscar conversa por assunto ou cliente" placeholder="Buscar por protocolo, assunto ou cliente" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <button className="secondary-button" type="button" onClick={() => void toggleAlerts()} aria-pressed={alerts} title="Alerta do navegador quando um cliente escrever">{alerts ? <Bell size={15} /> : <BellOff size={15} />} Alertas</button>
        <span className={`live-pill ${offline ? "live-pill-off" : ""}`} role="status"><i aria-hidden="true" />{offline ? "Reconectando…" : "Ao vivo"}</span>
      </div>
    </section>
    {(error || notice) && <div className={`notice-bar ${error ? "operation-error" : ""}`} role={error ? "alert" : "status"}>{error ? <CircleHelp size={16} /> : <Check size={16} />}<span>{error || notice}</span><button type="button" className="icon-button" aria-label="Fechar aviso" onClick={() => { setError(""); setNotice(""); }}><X size={16} /></button></div>}
    {loading ? <div className="content-panel operation-empty"><MessageSquareText size={21} /><strong>Carregando conversas</strong><span>Buscando os atendimentos da Central de Operações.</span></div>
      : tickets.length === 0 ? <div className="content-panel operation-empty"><MessageSquareText size={24} /><strong>Nenhuma conversa por aqui</strong><span>Quando um cliente abrir um chamado, ele aparece nesta fila na hora.</span></div>
        : <section className={`operation-inbox ${estreita ? (verConversa ? "operation-inbox-thread" : "operation-inbox-list") : ""}`}>
          <div className="content-panel operation-list">
            <div className="operation-list-heading"><div><p className="panel-kicker">FILA DE ATENDIMENTO</p><h2>{activeFilter.label}</h2></div><span className="quiet-count">{String(visible.length).padStart(2, "0")}</span></div>
            {visible.length === 0 ? <div className="operation-empty"><strong>Nada neste filtro</strong><span>{filter === "waiting" ? "Nenhum cliente esperando resposta. Bom trabalho." : "Escolha outro filtro para ver as conversas."}</span></div>
              : <div className="operation-ticket-list">{visible.map((ticket) => <button type="button" key={ticket.id} className={`operation-ticket ${ticket.id === selectedId ? "operation-ticket-active" : ""} ${ticket.unread ? "operation-ticket-unread" : ""}`} onClick={() => { setSelectedId(ticket.id); setVerConversa(true); setNotice(""); setError(""); }}>
                <span className="operation-ticket-top"><strong>{ticket.subject}</strong><span className={`operation-status operation-status-${ticket.status.toLowerCase()}`}>{statusLabels[ticket.status]}</span></span>
                <span className="operation-customer">{ticket.protocol ? `${ticket.protocol} · ` : ""}{ticket.user?.name || ticket.user?.email}</span>
                <span className="operation-preview">{preview(ticket)}</span>
                <span className="operation-ticket-bottom">
                  <span className="operation-ticket-tags">
                    {ticket.unread > 0 && <em className="tag-unread">{ticket.unread} {ticket.unread === 1 ? "nova" : "novas"}</em>}
                    {ticket.waiting && <em className="tag-wait"><Clock3 size={10} aria-hidden="true" /> {waitingFor(ticket.lastCustomerMessageAt ?? ticket.updatedAt)}</em>}
                    {ticket.botState === "ACTIVE" && isActive(ticket) && <em><Bot size={10} aria-hidden="true" /> bot</em>}
                    {ticket.contactPreference === "WHATSAPP" && <em className="tag-whatsapp"><MessageCircle size={10} aria-hidden="true" /> WhatsApp</em>}
                    <em>{ticket.assignedTo ? (ticket.assignedTo.id === adminId ? "você" : firstName(ticket.assignedTo.name) || ticket.assignedTo.email) : "sem responsável"}</em>
                  </span>
                  <time dateTime={ticket.updatedAt}>{formatTime(ticket.updatedAt)}</time>
                </span>
              </button>)}</div>}
          </div>
          <div className="content-panel operation-thread">
            {selected ? <>
              {/* Só no celular: a conversa ocupa a tela toda, então precisa de uma volta. */}
              {estreita && <button type="button" className="operation-back" onClick={() => setVerConversa(false)}>
                <ChevronLeft size={15} aria-hidden="true" /> Voltar para a fila
                {waitingCount > 0 && <em>{waitingCount} aguardando</em>}
              </button>}
              <div className="operation-thread-head">
                <div><p className="panel-kicker">{selected.protocol ? `${selected.protocol} · ` : ""}{selected.user?.email}</p><h2>{selected.subject}</h2><span>Aberto em {formatDateTime(selected.createdAt)}{selected.firstResponseAt ? ` · 1ª resposta ${formatTime(selected.firstResponseAt)}` : ""}</span>{outrosDoCliente.length > 0 && <button type="button" className="operation-history" onClick={() => { setSearch(selected.user?.email ?? ""); setFilter("all"); setVerConversa(false); }}><History size={11} aria-hidden="true" /> {outrosDoCliente.length} {outrosDoCliente.length === 1 ? "outro chamado" : "outros chamados"} deste cliente</button>}</div>
                <div className="operation-thread-controls">
                  {canConfigure ? <label className="operation-status-select"><span>Responsável</span><select value={assignee?.id ?? ""} disabled={busy} onChange={(event) => void run(() => sendJson<Ticket>(`/api/admin/operations/tickets/${selected.id}/assign`, "PATCH", { assignedTo: event.target.value || null }), event.target.value ? "Responsável atualizado." : "Conversa sem responsável.")}>
                    <option value="">Sem responsável</option>
                    {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.id === adminId ? `Você (${agent.name || agent.email})` : agent.name || agent.email}</option>)}
                    {assignee && !agents.some((agent) => agent.id === assignee.id) && <option value={assignee.id}>{assignee.name || assignee.email}</option>}
                  </select></label>
                    : <div className="operation-status-select"><span>Responsável</span>{!assignee ? <button type="button" className="secondary-button compact-button" disabled={busy} onClick={() => void run(() => sendJson<Ticket>(`/api/admin/operations/tickets/${selected.id}/assign`, "PATCH", { assignedTo: "me" }), "Você assumiu esta conversa.")}><UserRoundCheck size={14} /> Assumir</button>
                      : mine ? <button type="button" className="secondary-button compact-button" disabled={busy} onClick={() => void run(() => sendJson<Ticket>(`/api/admin/operations/tickets/${selected.id}/assign`, "PATCH", { assignedTo: null }), "Você largou esta conversa.")}>Você · largar</button>
                        : <strong className="operation-assignee">{assignee.name || assignee.email}</strong>}</div>}
                  <label className="operation-status-select"><span>Status</span><select value={selected.status} disabled={busy} onChange={(event) => { const status = event.target.value as TicketStatus; void run(() => sendJson<Ticket>(`/api/admin/operations/tickets/${selected.id}/status`, "PATCH", { status }), `Marcado como ${statusLabels[status].toLowerCase()}.`); }}>{Object.entries(statusLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
                </div>
              </div>
              {selected.whatsapp && <div className={`operation-whatsapp ${selected.contactPreference === "WHATSAPP" ? "operation-whatsapp-preferred" : ""}`}>
                <MessageCircle size={15} aria-hidden="true" />
                <span>{selected.contactPreference === "WHATSAPP" ? "Cliente prefere o WhatsApp" : "Cliente deixou o WhatsApp"} <strong>{selected.whatsappLabel}</strong>{selected.whatsappContactedAt ? ` · chamado em ${formatTime(selected.whatsappContactedAt)}` : ""}</span>
                <button type="button" className="primary-button compact-button" disabled={busy || selected.status === "CLOSED"} onClick={() => void openWhatsapp(selected)}>Chamar no WhatsApp</button>
              </div>}
              {selected.botState === "ACTIVE" && isActive(selected) && <p className="operation-bot-banner"><Bot size={14} aria-hidden="true" /> O bot está conversando com o cliente. Se você responder, ele sai da conversa.</p>}
              {selected.botState === "HANDOFF" && isActive(selected) && !selected.firstResponseAt && <p className="operation-bot-banner"><Bot size={14} aria-hidden="true" /> O bot passou esta conversa para a equipe.</p>}
              <div className="operation-messages" ref={messagesRef} aria-live="polite" aria-relevant="additions">
                {selected.messages.map((message, indice) => <Fragment key={message.id}>
                  {mudouDeDia(selected.messages[indice - 1]?.createdAt, message.createdAt)
                    && <p className="operation-day"><span>{rotuloDoDia(message.createdAt)}</span></p>}
                  <ThreadMessage message={message} />
                </Fragment>)}
                {seen && <p className="operation-seen">Visto pelo cliente</p>}
                {customerTyping === selected.id && <p className="operation-typing"><span aria-hidden="true"><i /><i /><i /></span>Cliente digitando…</p>}
              </div>
              {selected.status !== "CLOSED" ? <form className={`operation-reply ${mode === "note" ? "operation-reply-note" : ""}`} onSubmit={submit}>
                <div className="operation-reply-top">
                  <div className="segmented" role="group" aria-label="Tipo de mensagem">
                    <button type="button" className={mode === "reply" ? "segmented-active" : ""} aria-pressed={mode === "reply"} onClick={() => setMode("reply")}><MessageSquareText size={13} /> Responder</button>
                    <button type="button" className={mode === "note" ? "segmented-active" : ""} aria-pressed={mode === "note"} onClick={() => setMode("note")}><NotebookPen size={13} /> Nota interna</button>
                  </div>
                  {mode === "reply" && quickReplies.length > 0 && <select aria-label="Inserir resposta rápida" value="" onChange={(event) => { const item = quickReplies.find((entry) => entry.id === event.target.value); if (item) setReply((current) => (current.trim() && !current.startsWith("/") ? `${current}\n\n` : "") + fill(item.content)); }}>
                    <option value="">Resposta rápida…</option>
                    {quickReplies.map((item) => <option key={item.id} value={item.id}>{item.shortcut ? `/${item.shortcut} · ` : ""}{item.title}</option>)}
                  </select>}
                </div>
                <label htmlFor="operation-reply" className="sr-only">{mode === "note" ? "Nota interna" : "Responder ao cliente"}</label>
                <textarea id="operation-reply" value={reply} onChange={(event) => { setReply(event.target.value); if (mode === "reply") signalTyping(); }} onKeyDown={keyDown} minLength={2} maxLength={4000} placeholder={mode === "note" ? "Só a equipe vê esta nota…" : "Escreva uma resposta… (digite / para respostas rápidas)"} required />
                {suggestions.length > 0 && <ul className="quick-suggestions" aria-label="Respostas rápidas">{suggestions.map((item) => <li key={item.id}><button type="button" onClick={() => setReply(fill(item.content))}><strong>/{item.shortcut ?? item.title}</strong><span>{item.content.slice(0, 80)}</span></button></li>)}</ul>}
                <div><span>{mode === "note" ? "Notas internas não aparecem para o cliente." : "Enter envia · Shift + Enter quebra a linha. O cliente vê na hora."}</span><button className="primary-button" type="submit" disabled={busy || !reply.trim()}>{busy ? "Enviando…" : mode === "note" ? "Salvar nota" : "Enviar resposta"}</button></div>
              </form> : <p className="operation-closed">Esta conversa está encerrada. Mude o status para continuar.</p>}
            </> : <div className="operation-empty"><strong>Selecione uma conversa</strong><span>As mensagens do cliente aparecem aqui, ao vivo.</span></div>}
          </div>
        </section>}
    {whatsapp && <WhatsappDialog draft={whatsapp} busy={busy} onChange={(text) => setWhatsapp((current) => current && { ...current, text })} onConfirm={() => void confirmWhatsapp()} onClose={() => setWhatsapp(null)} />}
  </>;
}

function WhatsappDialog({ draft, busy, onChange, onConfirm, onClose }: { draft: WhatsappDraft; busy: boolean; onChange: (text: string) => void; onConfirm: () => void; onClose: () => void }) {
  const missingProtocol = !draft.text.includes(draft.protocol);
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="whatsapp-title">
      <div className="modal-heading"><div><p className="panel-kicker">PROTOCOLO {draft.protocol}</p><h2 id="whatsapp-title">Chamar {draft.label} no WhatsApp</h2></div><button className="icon-button" type="button" aria-label="Fechar" onClick={onClose} disabled={busy}><X size={19} /></button></div>
      {draft.url ? <>
        <p className="modal-copy">Contato registrado no chamado (nota interna e aviso para o cliente). Se o WhatsApp não abriu sozinho, use o botão.</p>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Fechar</button><a className="primary-button" href={draft.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} /> Abrir conversa</a></div>
      </> : <form className="modal-form" onSubmit={(event) => { event.preventDefault(); onConfirm(); }}>
        <p className="modal-copy">A mensagem já vem com o protocolo, o assunto e a última mensagem do cliente. Ajuste se quiser; ela abre no seu WhatsApp para você enviar.</p>
        <label htmlFor="whatsapp-text">Mensagem</label>
        <textarea id="whatsapp-text" rows={8} maxLength={1500} value={draft.text} onChange={(event) => onChange(event.target.value)} required />
        {missingProtocol && <p className="field-hint">O protocolo {draft.protocol} será colocado no fim: ele liga a conversa do WhatsApp a este chamado.</p>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose} disabled={busy}>Cancelar</button><button type="submit" className="primary-button" disabled={busy || draft.text.trim().length < 2}><MessageCircle size={15} /> {busy ? "Registrando…" : "Registrar e abrir WhatsApp"}</button></div>
      </form>}
    </section>
  </div>;
}

function ThreadMessage({ message }: { message: TicketMessage }) {
  if (message.kind === "SYSTEM") return <p className="operation-system">{message.content}</p>;
  const team = message.author.role === "ADMIN";
  const className = message.kind === "NOTE" ? "operation-message operation-message-note"
    : message.kind === "BOT" ? "operation-message operation-message-team operation-message-bot"
      : team ? "operation-message operation-message-team" : "operation-message";
  const who = message.kind === "BOT" ? `${message.author.name ?? "Bot"} (bot)`
    : message.kind === "NOTE" ? `Nota de ${message.author.name || message.author.email}`
      : team ? message.author.name || "Equipe Orange" : message.author.name || message.author.email;
  return <article className={className}>
    <div><strong>{message.kind === "BOT" && <Bot size={12} aria-hidden="true" />}{message.kind === "NOTE" && <NotebookPen size={12} aria-hidden="true" />}{who}</strong><time dateTime={message.createdAt}>{formatTime(message.createdAt)}</time></div><p>{message.content}</p>
  </article>;
}
