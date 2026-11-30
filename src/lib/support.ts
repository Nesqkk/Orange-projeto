"use client";

import { useEffect, useRef } from "react";
import { apiFetch } from "@/lib/api";

// Tipos e utilitários do atendimento, usados pela Central do cliente e pelo painel da equipe.

export type TicketStatus = "OPEN" | "IN_PROGRESS" | "RESOLVED" | "CLOSED";
export type BotState = "ACTIVE" | "HANDOFF" | "OFF";
export type MessageKind = "USER" | "BOT" | "NOTE" | "SYSTEM";
export type AuthorRole = "ADMIN" | "CUSTOMER" | "BOT" | "SYSTEM";

export type TicketMessage = {
  id: string;
  ticketId: string;
  kind: MessageKind;
  content: string;
  createdAt: string;
  author: { id: string | null; email: string; name: string | null; role: AuthorRole };
};

export type Person = { id: string; email: string; name: string | null };

export type Ticket = {
  id: string;
  /** Número do atendimento que o cliente cita (ex.: AT-261129-7K3Q). */
  protocol: string | null;
  subject: string;
  contactPreference: "CHAT" | "WHATSAPP";
  whatsapp: string | null;
  whatsappLabel: string | null;
  whatsappContactedAt: string | null;
  status: TicketStatus;
  botState: BotState;
  createdAt: string;
  updatedAt: string;
  changedAt: string;
  unread: number;
  waiting: boolean;
  otherReadAt: string | null;
  messages: TicketMessage[];
  // Só para a equipe:
  user?: Person;
  assignedTo?: Person | null;
  firstResponseAt?: string | null;
  lastCustomerMessageAt?: string | null;
};

export type SyncOpen = { id: string; typing: boolean; typingName: string | null } | null;
export type SyncResponse = { now: string; full: boolean; tickets: Ticket[]; open: SyncOpen };

export const statusLabels: Record<TicketStatus, string> = {
  OPEN: "Aberto", IN_PROGRESS: "Em atendimento", RESOLVED: "Resolvido", CLOSED: "Encerrado",
};

export async function readError(response: Response, fallback = "Não foi possível concluir a solicitação.") {
  const payload = await response.json().catch(() => null) as { message?: string | string[] } | null;
  return Array.isArray(payload?.message) ? payload.message[0] : payload?.message ?? fallback;
}

export async function sendJson<T>(path: string, method: "POST" | "PATCH" | "DELETE", body?: unknown): Promise<T> {
  const response = await apiFetch(path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await readError(response));
  return await response.json() as T;
}

export function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}

export function formatTime(value: string) {
  const date = new Date(value);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return new Intl.DateTimeFormat("pt-BR", sameDay ? { timeStyle: "short" } : { dateStyle: "short", timeStyle: "short" }).format(date);
}

export function sortTickets(list: Ticket[]) {
  return [...list].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
}

/** Junta o que veio do sync com o que já está na tela (o mesmo chamado é trocado inteiro). */
export function mergeTickets(current: Ticket[], incoming: Ticket[], full: boolean) {
  if (full) return sortTickets(incoming);
  if (!incoming.length) return current;
  const byId = new Map(current.map((ticket) => [ticket.id, ticket]));
  for (const ticket of incoming) byId.set(ticket.id, ticket);
  return sortTickets([...byId.values()]);
}

export function upsertTicket(current: Ticket[], ticket: Ticket) {
  return mergeTickets(current, [ticket], false);
}

/**
 * Pergunta ao servidor "o que mudou?" de tempos em tempos.
 * fast = conversa aberta e aba visível (3 s); aba visível sem conversa (8 s); aba escondida (30 s).
 * Ao voltar para a aba, sincroniza na hora. Nunca roda duas chamadas ao mesmo tempo.
 */
export function useLiveSync(tick: () => Promise<void>, fast: boolean, enabled = true) {
  const tickRef = useRef(tick);
  const fastRef = useRef(fast);
  tickRef.current = tick;
  fastRef.current = fast;

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let stopped = false;

    const delay = () => document.hidden ? 30000 : fastRef.current ? 3000 : 8000;
    const run = async () => {
      if (stopped || running) return;
      running = true;
      clearTimeout(timer);
      try { await tickRef.current(); } catch { /* o próximo ciclo tenta de novo */ }
      running = false;
      if (!stopped) timer = setTimeout(run, delay());
    };
    const wake = () => { if (!document.hidden) void run(); };

    timer = setTimeout(run, delay());
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
    };
  }, [enabled]);
}

/** Avisa o servidor que a pessoa está digitando, no máximo a cada 3 s. */
export function useTypingSignal(ticketId: string | null) {
  const last = useRef(0);
  return () => {
    if (!ticketId || Date.now() - last.current < 3000) return;
    last.current = Date.now();
    void apiFetch(`/api/support/tickets/${ticketId}/typing`, { method: "POST" }).catch(() => undefined);
  };
}

/** Mostra "(3) " no título da aba quando há mensagens não lidas. */
export function useUnreadTitle(count: number) {
  const base = useRef<string | null>(null);
  useEffect(() => {
    if (base.current === null) base.current = document.title.replace(/^\(\d+\)\s*/, "");
    document.title = count > 0 ? `(${count > 99 ? "99+" : count}) ${base.current}` : base.current;
  }, [count]);
  useEffect(() => () => { if (base.current !== null) document.title = base.current; }, []);
}

/** Mantém a conversa rolada para o fim quando chega mensagem (se a pessoa já estava perto do fim). */
export function useStickToBottom(dependency: unknown, resetKey: unknown) {
  const ref = useRef<HTMLDivElement | null>(null);
  const nearBottom = useRef(true);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const onScroll = () => { nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80; };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => element.removeEventListener("scroll", onScroll);
  });
  useEffect(() => { nearBottom.current = true; }, [resetKey]);
  useEffect(() => {
    const element = ref.current;
    if (element && nearBottom.current) element.scrollTop = element.scrollHeight;
  }, [dependency, resetKey]);
  return ref;
}
