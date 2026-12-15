"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Check, ChevronLeft, ChevronRight, CircleHelp, Mail, PlugZap, RefreshCw, Search, Send, X } from "lucide-react";
import { apiFetch } from "@/lib/api";

// Histórico de e-mails (GET /api/admin/emails), reenvio da confirmação
// (POST /api/admin/emails/resend-verification) e o teste do servidor de e-mail
// (GET /api/admin/smtp-check).
//
// O teste existia só na API: dava para saber se o SMTP estava *preenchido* (smtpReady),
// nunca se ele de fato aceita o login. Quando a caixa de e-mail não existe, ou a senha
// mudou no hPanel, "smtpReady" continua verdadeiro e nenhum e-mail sai — e o único
// sintoma é cliente reclamando que não recebeu.

type EmailStatus = "SENT" | "FAILED";

interface EmailRow {
  id: string; toEmail: string; subject: string; kind: string; status: EmailStatus;
  errorStage: string | null; errorMessage: string | null; userId: string | null; relatedId: string | null;
  durationMs: number; createdAt: string;
}

interface Summary {
  sent24h: number; failed24h: number; sent7d: number; failed7d: number; failureRate7d: number;
  lastFailure: EmailRow | null; failureStreakLastHour: number; failureStreakStage: string | null;
}

interface Listing {
  emails: EmailRow[]; total: number; page: number; perPage: number; summary: Summary;
  kinds: string[]; smtpReady: boolean; retentionDays: number;
}

interface ResendResult { ok: boolean; message: string; errorStage?: string; errorMessage?: string }

/** Uma tentativa de conexão, por porta. A API testa a porta configurada e a alternativa. */
interface SmtpTry { port: number; ok: boolean; stage: string; reply: string | null; seconds: number }

interface SmtpCheck {
  host: string; user: string; from: string; fromMatchesUser: boolean; passwordLength: number;
  configuredPort: SmtpTry; alternativePort: SmtpTry;
}

const etapaLabel: Record<string, string> = {
  CONNECT: "conectar no servidor",
  EHLO: "apresentar o cliente (EHLO)",
  STARTTLS: "abrir o canal seguro (STARTTLS)",
  AUTH: "fazer login (usuário e senha)",
  "MAIL FROM": "declarar o remetente",
  "RCPT TO": "declarar o destinatário",
  RSET: "encerrar o teste",
  OK: "tudo certo",
};

const kindLabel: Record<string, string> = {
  verification: "Confirmação de cadastro",
  password_reset: "Redefinição de senha",
  welcome: "Boas-vindas",
  support_reply: "Resposta do atendimento",
  order_paid: "Pedido pago",
  broadcast: "Comunicado",
  broadcast_test: "Teste de comunicado",
  other: "Outro",
};

const statusTabs: { id: "" | EmailStatus; label: string }[] = [
  { id: "", label: "Todos" },
  { id: "SENT", label: "Enviados" },
  { id: "FAILED", label: "Com erro" },
];

async function errorMessage(response: Response) {
  const payload = await response.json().catch(() => null) as { message?: string } | null;
  return payload?.message ?? `Não foi possível concluir (erro ${response.status}).`;
}

function dateLabel(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}

export function AdminEmailLog() {
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [status, setStatus] = useState<"" | EmailStatus>("");
  const [kind, setKind] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [resendEmail, setResendEmail] = useState("");
  const [force, setForce] = useState(false);
  const [resending, setResending] = useState<string | null>(null);
  const [smtp, setSmtp] = useState<SmtpCheck | null>(null);
  const [testando, setTestando] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ page: String(page), perPage: "25" });
    if (appliedSearch) params.set("q", appliedSearch);
    if (status) params.set("status", status);
    if (kind) params.set("kind", kind);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (from || to) params.set("tz", String(new Date().getTimezoneOffset()));
    try {
      const response = await apiFetch(`/api/admin/emails?${params.toString()}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await errorMessage(response));
      setListing(await response.json() as Listing);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível carregar o histórico de e-mails.");
    } finally {
      setLoading(false);
    }
  }, [page, appliedSearch, status, kind, from, to]);

  useEffect(() => { void load(); }, [load]);

  function applySearch(event: FormEvent) {
    event.preventDefault();
    setPage(1);
    setAppliedSearch(search.trim());
  }

  async function resend(email: string, forceSend: boolean) {
    setResending(email);
    setError("");
    setNotice("");
    try {
      const response = await apiFetch("/api/admin/emails/resend-verification", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, force: forceSend }),
      });
      const payload = await response.json().catch(() => null) as ResendResult | { message?: string } | null;
      if (!response.ok) {
        const detail = payload && "errorMessage" in payload && payload.errorMessage ? ` Resposta do servidor: ${payload.errorMessage}` : "";
        throw new Error((payload?.message ?? `Não foi possível reenviar (erro ${response.status}).`) + detail);
      }
      setNotice(payload?.message ?? `Novo link enviado para ${email}.`);
      setResendEmail("");
      setForce(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível reenviar a confirmação.");
    } finally {
      setResending(null);
      void load();
    }
  }

  // Não envia mensagem nenhuma: conecta, faz login, declara remetente e destinatário e dá RSET.
  // O destinatário é o e-mail do próprio admin, fixado pela API — não dá para sondar endereço alheio.
  async function testarSmtp() {
    setTestando(true);
    setError("");
    setNotice("");
    try {
      const response = await apiFetch("/api/admin/smtp-check", { cache: "no-store" });
      if (!response.ok) throw new Error(await errorMessage(response));
      const dados = await response.json() as SmtpCheck;
      setSmtp(dados);
      setNotice(dados.configuredPort.ok
        ? `O servidor aceitou o login e o remetente na porta ${dados.configuredPort.port}. O envio está de pé.`
        : dados.alternativePort.ok
          ? `A porta configurada (${dados.configuredPort.port}) falhou, mas a ${dados.alternativePort.port} funcionou: vale trocar SMTP_PORT no orange-config.php.`
          : "Nenhuma das duas portas funcionou. Veja a etapa em que parou, logo abaixo.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível testar o servidor de e-mail.");
    } finally {
      setTestando(false);
    }
  }

  const summary = listing?.summary;
  const totalPages = listing ? Math.max(1, Math.ceil(listing.total / listing.perPage)) : 1;
  const filtered = Boolean(appliedSearch || status || kind || from || to);

  return <>
    {(error || notice) && <div className={`notice-bar ${error ? "operation-error" : ""}`} role={error ? "alert" : "status"}>
      {error ? <CircleHelp size={16} /> : <Check size={16} />}<span>{error || notice}</span>
      <button type="button" className="icon-button" aria-label="Fechar aviso" onClick={() => { setError(""); setNotice(""); }}><X size={16} /></button>
    </div>}
    {listing && !listing.smtpReady && <div className="notice-bar operation-error" role="alert"><CircleHelp size={16} /><span>O SMTP não está configurado no servidor: nenhum e-mail sai até configurar SMTP_HOST, SMTP_USER e SMTP_PASSWORD.</span></div>}
    {summary && summary.failureStreakLastHour >= 3 && <div className="notice-bar operation-error" role="alert"><CircleHelp size={16} /><span>Os últimos {summary.failureStreakLastHour} envios da última hora falharam{summary.failureStreakStage ? ` (etapa ${summary.failureStreakStage})` : ""}. Confira o servidor de e-mail antes de mandar mais.</span></div>}

    <section className="metric-grid">
      <article className="metric-card"><div className="metric-top"><span className="metric-label">Enviados em 24h</span></div><strong className="metric-value">{summary ? summary.sent24h : "—"}</strong></article>
      <article className="metric-card"><div className="metric-top"><span className="metric-label">Falhas em 24h</span></div><strong className="metric-value">{summary ? summary.failed24h : "—"}</strong></article>
      <article className="metric-card"><div className="metric-top"><span className="metric-label">Taxa de falha em 7 dias</span></div><strong className="metric-value">{summary ? `${summary.failureRate7d.toLocaleString("pt-BR")}%` : "—"}</strong><p className="metric-note">{summary ? `${summary.sent7d} enviados · ${summary.failed7d} com erro` : "Carregando…"}</p></article>
      <article className="metric-card"><div className="metric-top"><span className="metric-label">Última falha</span></div><strong className="metric-value" style={{ fontSize: 22 }}>{summary?.lastFailure ? dateLabel(summary.lastFailure.createdAt) : summary ? "Nenhuma" : "—"}</strong>{summary?.lastFailure && <p className="metric-note">{summary.lastFailure.toEmail}</p>}</article>
    </section>

    <section className="content-panel">
      <div className="panel-heading">
        <div><p className="panel-kicker">Antes de culpar o cliente</p><h2>Testar o servidor de e-mail</h2></div>
        <button className="secondary-button compact-button" type="button" onClick={() => void testarSmtp()} disabled={testando}>
          <PlugZap size={15} /> {testando ? "Testando…" : "Testar agora"}
        </button>
      </div>
      <p className="form-footnote">
        Conecta no servidor, faz login e declara remetente e destinatário — sem enviar mensagem nenhuma.
        O destinatário é o seu próprio e-mail de admin, fixado pela API. Serve para a pergunta que o
        aviso de SMTP não responde: a senha ainda vale e a caixa existe mesmo?
      </p>
      {smtp && <div className="smtp-check">
        <ul className="smtp-facts">
          <li><span>Servidor</span><strong>{smtp.host || "não configurado"}</strong></li>
          <li><span>Usuário</span><strong>{smtp.user || "não configurado"}</strong></li>
          <li>
            <span>Remetente</span>
            <strong>
              {smtp.from || "não configurado"}
              {smtp.from && smtp.user && !smtp.fromMatchesUser ? " · diferente do usuário" : ""}
            </strong>
          </li>
          <li><span>Senha</span><strong>{smtp.passwordLength > 0 ? "preenchida" : "vazia"}</strong></li>
        </ul>
        {[smtp.configuredPort, smtp.alternativePort].map((tentativa, indice) => (
          <p key={tentativa.port} className="smtp-try" data-ok={tentativa.ok ? "sim" : "nao"}>
            <strong>Porta {tentativa.port}{indice === 0 ? " (configurada)" : " (alternativa)"}</strong>
            {tentativa.ok
              ? ` · aceitou tudo em ${tentativa.seconds.toLocaleString("pt-BR")}s`
              : ` · parou em ${etapaLabel[tentativa.stage] ?? tentativa.stage}`}
            {!tentativa.ok && tentativa.reply ? <small>Resposta do servidor: {tentativa.reply}</small> : null}
          </p>
        ))}
      </div>}
    </section>

    <section className="content-panel">
      <div className="panel-heading"><div><p className="panel-kicker">Cliente não recebeu?</p><h2>Reenviar confirmação de cadastro</h2></div></div>
      <form className="modal-form" onSubmit={(event) => { event.preventDefault(); if (resendEmail.trim()) void resend(resendEmail.trim(), force); }}>
        <label htmlFor="resend-email">E-mail do cliente</label>
        <input id="resend-email" type="email" value={resendEmail} onChange={(event) => setResendEmail(event.target.value)} placeholder="cliente@exemplo.com" maxLength={254} required />
        <label><input type="checkbox" checked={force} onChange={(event) => setForce(event.target.checked)} /> Enviar mesmo assim (ignora a espera de 1 minuto entre envios)</label>
        <p className="form-footnote">Gera um link novo, válido por 24 horas, e invalida o anterior. Só funciona para contas que ainda não confirmaram o e-mail.</p>
        <div className="modal-actions"><button type="submit" className="primary-button" disabled={!resendEmail.trim() || resending !== null || listing?.smtpReady === false}><Send size={15} /> {resending === resendEmail.trim() && resending ? "Enviando…" : "Enviar novo link"}</button></div>
      </form>
    </section>

    <section className="support-toolbar" style={{ marginTop: 16 }}>
      <form className="search-field" onSubmit={applySearch}>
        <Search size={17} />
        <input aria-label="Buscar por e-mail do destinatário" type="search" placeholder="Buscar por e-mail do destinatário" value={search} onChange={(event) => setSearch(event.target.value)} onBlur={() => { if (search.trim() !== appliedSearch) { setPage(1); setAppliedSearch(search.trim()); } }} />
      </form>
      <div className="filter-tabs" role="tablist" aria-label="Filtrar por resultado">
        {statusTabs.map((tab) => <button key={tab.id || "all"} type="button" role="tab" aria-selected={status === tab.id} className={`filter-tab ${status === tab.id ? "filter-tab-active" : ""}`} onClick={() => { setStatus(tab.id); setPage(1); }}>{tab.label}</button>)}
      </div>
      <div className="tool-actions">
        <select aria-label="Tipo de e-mail" value={kind} onChange={(event) => { setKind(event.target.value); setPage(1); }}>
          <option value="">Todos os tipos</option>
          {(listing?.kinds ?? Object.keys(kindLabel)).map((item) => <option key={item} value={item}>{kindLabel[item] ?? item}</option>)}
        </select>
        <input aria-label="A partir de" type="date" value={from} max={to || undefined} onChange={(event) => { setFrom(event.target.value); setPage(1); }} style={{ width: 160 }} />
        <input aria-label="Até" type="date" value={to} min={from || undefined} onChange={(event) => { setTo(event.target.value); setPage(1); }} style={{ width: 160 }} />
        <button className="secondary-button compact-button" type="button" onClick={() => void load()} disabled={loading}><RefreshCw size={15} className={loading ? "customer-refresh-spinning" : ""} /> Atualizar</button>
      </div>
    </section>

    <section className="content-panel full-panel">
      <div className="panel-heading">
        <div><p className="panel-kicker">Histórico</p><h2>E-mails enviados</h2></div>
        <span className="quiet-count">{listing ? `${listing.total} ${listing.total === 1 ? "REGISTRO" : "REGISTROS"}` : "—"}</span>
      </div>
      {loading && !listing ? <div className="operation-empty"><RefreshCw size={21} /><strong>Carregando e-mails</strong><span>Buscando o histórico de envios.</span></div>
        : !listing ? <div className="operation-empty"><Mail size={22} /><strong>Não foi possível abrir o histórico</strong><span>{error || "Tente atualizar em instantes."}</span></div>
          : listing.emails.length === 0 ? <div className="operation-empty"><Mail size={22} /><strong>{filtered ? "Nenhum e-mail com esses filtros" : "Nenhum e-mail registrado ainda"}</strong><span>{filtered ? "Mude a busca, o tipo ou as datas." : "Cada envio do site (confirmação, senha, comunicados) aparece aqui."}</span></div>
            : <ul className="recent-list">{listing.emails.map((item) => <li key={item.id}><div className="history-row">
              <span className="recent-main">
                <strong>{item.toEmail}</strong>
                <small>{kindLabel[item.kind] ?? item.kind} · {item.subject} · {dateLabel(item.createdAt)}</small>
                {item.status === "FAILED" && <small className="customer-form-error" style={{ whiteSpace: "normal" }}>{item.errorStage ? `Etapa ${item.errorStage}: ` : ""}{item.errorMessage || "Falha sem detalhe."}</small>}
              </span>
              <span className={`operation-status ${item.status === "SENT" ? "operation-status-resolved" : "operation-status-open"}`}>{item.status === "SENT" ? "Enviado" : "Erro"}</span>
              {item.kind === "verification" && <button type="button" className="secondary-button compact-button" disabled={resending !== null || listing.smtpReady === false} onClick={() => void resend(item.toEmail, false)}><Send size={14} /> {resending === item.toEmail ? "Enviando…" : "Reenviar"}</button>}
            </div></li>)}</ul>}
      {listing && listing.total > listing.perPage && <div className="modal-actions">
        <button type="button" className="secondary-button compact-button" disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))}><ChevronLeft size={15} /> Anterior</button>
        <span className="quiet-count">PÁGINA {page} DE {totalPages}</span>
        <button type="button" className="secondary-button compact-button" disabled={page >= totalPages || loading} onClick={() => setPage((current) => current + 1)}>Próxima <ChevronRight size={15} /></button>
      </div>}
      {listing && <p className="panel-foot">Guardamos só destinatário, assunto e resultado (nunca o conteúdo). Registros com mais de {listing.retentionDays} dias são apagados.</p>}
    </section>
  </>;
}
