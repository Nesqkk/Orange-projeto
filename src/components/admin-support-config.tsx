"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Bot, Check, CircleHelp, Pencil, Plus, Send, Settings2, Trash2, X, Zap } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { readError, sendJson } from "@/lib/support";
import type { QuickReply } from "@/components/admin-support";

type Day = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
type DayHours = null | "24h" | { open: string; close: string };
type Settings = {
  botEnabled: boolean; botName: string; greeting: string; followUpMessage: string; noMatchMessage: string;
  handoffMessage: string; resolvedMessage: string; outOfHoursMessage: string; handoffKeywords: string; confirmKeywords: string;
  maxBotReplies: number; outOfHoursAutoReply: boolean; autoAssignOnReply: boolean; autoCloseDays: number; hours: Record<Day, DayHours>;
  whatsappEnabled: boolean; whatsappTemplate: string; emailNotifyEnabled: boolean;
};
type Intent = { id: string; title: string; keywords: string; answer: string; active: boolean; sortOrder: number; hits: number };
type OpenState = { openNow: boolean | null; nextChange: string | null; todayLabel: string };
type SettingsResponse = { settings: Settings; intents?: Intent[]; openState: OpenState };

const days: { id: Day; label: string }[] = [
  { id: "mon", label: "Segunda" }, { id: "tue", label: "Terça" }, { id: "wed", label: "Quarta" }, { id: "thu", label: "Quinta" },
  { id: "fri", label: "Sexta" }, { id: "sat", label: "Sábado" }, { id: "sun", label: "Domingo" },
];

function Feedback({ error, notice, onClose }: { error: string; notice: string; onClose: () => void }) {
  if (!error && !notice) return null;
  return <div className={`notice-bar ${error ? "operation-error" : ""}`} role={error ? "alert" : "status"}>{error ? <CircleHelp size={16} /> : <Check size={16} />}<span>{error || notice}</span><button type="button" className="icon-button" aria-label="Fechar aviso" onClick={onClose}><X size={16} /></button></div>;
}

function Modal({ title, kicker, onClose, children }: { title: string; kicker: string; onClose: () => void; children: ReactNode }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="support-modal-title">
      <div className="modal-heading"><div><p className="panel-kicker">{kicker}</p><h2 id="support-modal-title">{title}</h2></div><button className="icon-button" type="button" aria-label="Fechar" onClick={onClose}><X size={19} /></button></div>
      {children}
    </section>
  </div>;
}

function useSupportSettings() {
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await apiFetch("/api/admin/support/settings", { cache: "no-store" });
      if (!response.ok) throw new Error(await readError(response, "Não foi possível carregar as configurações."));
      setData(await response.json() as SettingsResponse);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível carregar as configurações."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save(patch: Partial<Settings>, message = "Configurações salvas.") {
    setSaving(true); setError(""); setNotice("");
    try {
      const saved = await sendJson<SettingsResponse>("/api/admin/support/settings", "PATCH", patch);
      setData((current) => ({ ...saved, intents: current?.intents }));
      setNotice(message);
      return true;
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível salvar."); return false; }
    finally { setSaving(false); }
  }

  return { data, setData, error, setError, notice, setNotice, saving, save, reload: load };
}

function TextArea({ id, label, hint, value, onChange, rows = 3, max = 1000 }: { id: string; label: string; hint?: string; value: string; onChange: (value: string) => void; rows?: number; max?: number }) {
  return <div className="field"><label htmlFor={id}>{label}</label><textarea id={id} rows={rows} maxLength={max} value={value} onChange={(event) => onChange(event.target.value)} />{hint && <small className="field-hint">{hint}</small>}</div>;
}

// ---------------------------------------------------------------------------------------------
// Bot
// ---------------------------------------------------------------------------------------------

const botFields = ["botEnabled", "botName", "greeting", "followUpMessage", "noMatchMessage", "handoffMessage", "resolvedMessage", "handoffKeywords", "confirmKeywords", "maxBotReplies"] as const;
type BotDraft = Pick<Settings, (typeof botFields)[number]>;
const emptyIntent = { title: "", keywords: "", answer: "", active: true };

export function SupportBotPanel() {
  const { data, setData, error, setError, notice, setNotice, saving, save } = useSupportSettings();
  const [draft, setDraft] = useState<BotDraft | null>(null);
  const [editing, setEditing] = useState<Intent | "new" | null>(null);
  const [intentDraft, setIntentDraft] = useState(emptyIntent);
  const [busy, setBusy] = useState(false);
  const [testText, setTestText] = useState("");
  const [testFirst, setTestFirst] = useState(true);
  const [testResult, setTestResult] = useState<{ action: string; messages: string[]; intent: { title: string } | null; outOfHours: boolean; botEnabled: boolean } | null>(null);

  useEffect(() => {
    if (data && !draft) setDraft(Object.fromEntries(botFields.map((key) => [key, data.settings[key]])) as BotDraft);
  }, [data, draft]);

  if (!data || !draft) return <><Feedback error={error} notice={notice} onClose={() => setError("")} />{!error && <div className="content-panel operation-empty"><Bot size={22} /><strong>Carregando o bot</strong></div>}</>;
  const intents = data.intents ?? [];
  const set = <K extends keyof BotDraft>(key: K, value: BotDraft[K]) => setDraft((current) => current ? { ...current, [key]: value } : current);

  function openIntent(intent: Intent | "new") {
    setEditing(intent);
    setIntentDraft(intent === "new" ? emptyIntent : { title: intent.title, keywords: intent.keywords, answer: intent.answer, active: intent.active });
  }

  async function saveIntent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const saved = editing === "new"
        ? await sendJson<Intent>("/api/admin/support/intents", "POST", intentDraft)
        : await sendJson<Intent>(`/api/admin/support/intents/${editing.id}`, "PATCH", intentDraft);
      setData((current) => current ? { ...current, intents: editing === "new" ? [...intents, saved] : intents.map((item) => item.id === saved.id ? saved : item) } : current);
      setNotice(editing === "new" ? "Resposta do bot criada." : "Resposta do bot atualizada.");
      setEditing(null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível salvar."); }
    finally { setBusy(false); }
  }

  async function toggleIntent(intent: Intent) {
    try {
      const saved = await sendJson<Intent>(`/api/admin/support/intents/${intent.id}`, "PATCH", { active: !intent.active });
      setData((current) => current ? { ...current, intents: intents.map((item) => item.id === saved.id ? saved : item) } : current);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível atualizar."); }
  }

  async function removeIntent(intent: Intent) {
    if (!window.confirm(`Apagar a resposta "${intent.title}"? O bot deixa de usá-la na hora.`)) return;
    try {
      await sendJson(`/api/admin/support/intents/${intent.id}`, "DELETE");
      setData((current) => current ? { ...current, intents: intents.filter((item) => item.id !== intent.id) } : current);
      setNotice("Resposta do bot apagada.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível apagar."); }
  }

  async function test(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    try { setTestResult(await sendJson("/api/admin/support/bot/test", "POST", { text: testText, first: testFirst })); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível testar."); }
    finally { setBusy(false); }
  }

  const dirty = botFields.some((key) => draft[key] !== data.settings[key]);

  return <>
    <Feedback error={error} notice={notice} onClose={() => { setError(""); setNotice(""); }} />
    <div className="support-config-grid">
      <section className="content-panel">
        <div className="panel-heading"><div><p className="panel-kicker">Assistente automática</p><h2>Como o bot conversa</h2></div>
          <span className="status-pill"><span className={`status-dot ${data.settings.botEnabled ? "status-active" : ""}`} />{data.settings.botEnabled ? "Ligado" : "Desligado"}</span></div>
        <p className="section-intro">O bot responde na hora quando a mensagem do cliente bate com as palavras-chave de uma resposta. Se não souber, se o cliente pedir uma pessoa ou depois do limite de respostas, ele passa a conversa para a equipe. Quando alguém da equipe responde, o bot sai. Use <code>{"{nome}"}</code> para o primeiro nome do cliente e <code>{"{protocolo}"}</code> para o número do atendimento.</p>
        <form className="modal-form" onSubmit={(event) => { event.preventDefault(); void save(draft, draft.botEnabled ? "Bot salvo e ligado." : "Bot salvo."); }}>
          <label className="support-switch"><input type="checkbox" checked={draft.botEnabled} onChange={(event) => set("botEnabled", event.target.checked)} /><span><strong>Bot ligado</strong><small>Vale para conversas novas. As que já estão com a equipe continuam com a equipe.</small></span></label>
          <div className="form-row">
            <div className="field"><label htmlFor="bot-name">Nome do bot</label><input id="bot-name" value={draft.botName} maxLength={40} onChange={(event) => set("botName", event.target.value)} required /></div>
            <div className="field"><label htmlFor="bot-max">Respostas antes de chamar a equipe</label><input id="bot-max" type="number" min={1} max={10} value={draft.maxBotReplies} onChange={(event) => set("maxBotReplies", Number(event.target.value))} required /></div>
          </div>
          <TextArea id="bot-greeting" label="Saudação (primeira mensagem)" value={draft.greeting} onChange={(value) => set("greeting", value)} rows={2} />
          <TextArea id="bot-follow" label="Pergunta depois de cada resposta" value={draft.followUpMessage} onChange={(value) => set("followUpMessage", value)} rows={2} />
          <TextArea id="bot-nomatch" label="Quando não tem resposta pronta" value={draft.noMatchMessage} onChange={(value) => set("noMatchMessage", value)} rows={2} />
          <TextArea id="bot-handoff" label="Quando o cliente pede a equipe" value={draft.handoffMessage} onChange={(value) => set("handoffMessage", value)} rows={2} />
          <TextArea id="bot-resolved" label="Quando o cliente diz que resolveu" value={draft.resolvedMessage} onChange={(value) => set("resolvedMessage", value)} rows={2} />
          <TextArea id="bot-handoff-keys" label="Palavras que chamam a equipe" hint="Separadas por vírgula. Acentos e maiúsculas não importam." value={draft.handoffKeywords} onChange={(value) => set("handoffKeywords", value)} rows={2} max={500} />
          <TextArea id="bot-confirm-keys" label="Palavras de &quot;resolveu&quot;" hint="Fecham a conversa como resolvida." value={draft.confirmKeywords} onChange={(value) => set("confirmKeywords", value)} rows={2} max={500} />
          <div className="modal-actions"><button type="button" className="secondary-button" disabled={!dirty || saving} onClick={() => setDraft(Object.fromEntries(botFields.map((key) => [key, data.settings[key]])) as BotDraft)}>Desfazer</button><button type="submit" className="primary-button" disabled={!dirty || saving}>{saving ? "Salvando…" : "Salvar bot"}</button></div>
        </form>
      </section>

      <div className="support-config-side">
        <section className="content-panel">
          <div className="panel-heading"><div><p className="panel-kicker">Base de respostas</p><h2>O que o bot sabe</h2></div><button type="button" className="primary-button compact-button" onClick={() => openIntent("new")}><Plus size={15} /> Nova</button></div>
          {intents.length === 0 ? <p className="panel-empty">Nenhuma resposta ainda. Sem respostas, o bot só cumprimenta e chama a equipe.</p>
            : <ul className="support-item-list">{intents.map((intent) => <li key={intent.id} className={intent.active ? "" : "support-item-off"}>
              <div><strong>{intent.title}</strong><small>{intent.keywords}</small><small>{intent.hits} {intent.hits === 1 ? "uso" : "usos"}{intent.active ? "" : " · pausada"}</small></div>
              <span className="support-item-actions">
                <label className="sr-only" htmlFor={`intent-${intent.id}`}>Ativa</label><input id={`intent-${intent.id}`} type="checkbox" checked={intent.active} onChange={() => void toggleIntent(intent)} title={intent.active ? "Pausar" : "Ativar"} />
                <button type="button" className="icon-button" aria-label={`Editar ${intent.title}`} onClick={() => openIntent(intent)}><Pencil size={15} /></button>
                <button type="button" className="icon-button" aria-label={`Apagar ${intent.title}`} onClick={() => void removeIntent(intent)}><Trash2 size={15} /></button>
              </span>
            </li>)}</ul>}
        </section>

        <section className="content-panel">
          <div className="panel-heading"><div><p className="panel-kicker">Simulador</p><h2>Testar o bot</h2></div></div>
          <p className="section-intro">Escreva como um cliente escreveria. Nada é enviado nem gravado; usa as configurações já salvas.</p>
          <form className="modal-form" onSubmit={test}>
            <textarea aria-label="Mensagem de teste" rows={3} value={testText} onChange={(event) => setTestText(event.target.value)} placeholder="Ex.: Quando chega meu cupom de desconto?" required maxLength={4000} />
            <label className="form-footnote"><input type="checkbox" checked={testFirst} onChange={(event) => setTestFirst(event.target.checked)} /> É a primeira mensagem da conversa</label>
            <div className="modal-actions"><button type="submit" className="secondary-button" disabled={busy || !testText.trim()}><Send size={14} /> Testar</button></div>
          </form>
          {testResult && <div className="support-test-result" aria-live="polite">
            <p className="field-hint">{testResult.action === "answer" ? `Respondeu com "${testResult.intent?.title}".` : testResult.action === "resolve" ? "Encerraria como resolvido." : "Passaria para a equipe."}{testResult.outOfHours ? " Agora está fora do horário." : ""}{testResult.botEnabled ? "" : " Atenção: o bot está desligado."}</p>
            {testResult.messages.map((message, index) => <p key={index} className="operation-message operation-message-team operation-message-bot">{message}</p>)}
          </div>}
        </section>
      </div>
    </div>

    {editing && <Modal kicker={editing === "new" ? "NOVA RESPOSTA" : "EDITAR RESPOSTA"} title={editing === "new" ? "O que o bot responde" : editing.title} onClose={() => setEditing(null)}>
      <form className="modal-form" onSubmit={saveIntent}>
        <div className="field"><label htmlFor="intent-title">Título (só a equipe vê)</label><input id="intent-title" value={intentDraft.title} maxLength={120} onChange={(event) => setIntentDraft({ ...intentDraft, title: event.target.value })} placeholder="Ex.: Prazo de entrega" required /></div>
        <TextArea id="intent-keywords" label="Palavras-chave" hint="Separadas por vírgula; vale palavra ou expressão inteira (ex.: entrega, prazo, quando chega). Vence a resposta com mais palavras encontradas." value={intentDraft.keywords} onChange={(value) => setIntentDraft({ ...intentDraft, keywords: value })} rows={2} />
        <TextArea id="intent-answer" label="Resposta do bot" hint="Depois dela o bot pergunta se resolveu." value={intentDraft.answer} onChange={(value) => setIntentDraft({ ...intentDraft, answer: value })} rows={5} max={2000} />
        <label className="form-footnote"><input type="checkbox" checked={intentDraft.active} onChange={(event) => setIntentDraft({ ...intentDraft, active: event.target.checked })} /> Ativa</label>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setEditing(null)}>Cancelar</button><button type="submit" className="primary-button" disabled={busy}>{busy ? "Salvando…" : "Salvar"}</button></div>
      </form>
    </Modal>}
  </>;
}

// ---------------------------------------------------------------------------------------------
// Respostas rápidas
// ---------------------------------------------------------------------------------------------

const emptyQuick = { title: "", shortcut: "", content: "" };

export function SupportQuickRepliesPanel() {
  const [items, setItems] = useState<QuickReply[] | null>(null);
  const [editing, setEditing] = useState<QuickReply | "new" | null>(null);
  const [draft, setDraft] = useState(emptyQuick);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    apiFetch("/api/admin/support/quick-replies", { cache: "no-store" })
      .then(async (response) => { if (!response.ok) throw new Error(await readError(response)); setItems(await response.json() as QuickReply[]); })
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Não foi possível carregar."));
  }, []);

  function open(item: QuickReply | "new") {
    setEditing(item);
    setDraft(item === "new" ? emptyQuick : { title: item.title, shortcut: item.shortcut ?? "", content: item.content });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const saved = editing === "new"
        ? await sendJson<QuickReply>("/api/admin/support/quick-replies", "POST", draft)
        : await sendJson<QuickReply>(`/api/admin/support/quick-replies/${editing.id}`, "PATCH", draft);
      setItems((current) => editing === "new" ? [...(current ?? []), saved] : (current ?? []).map((item) => item.id === saved.id ? saved : item));
      setNotice("Resposta rápida salva. A equipe vê na próxima vez que abrir o Atendimento.");
      setEditing(null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível salvar."); }
    finally { setBusy(false); }
  }

  async function remove(item: QuickReply) {
    if (!window.confirm(`Apagar "${item.title}"?`)) return;
    try {
      await sendJson(`/api/admin/support/quick-replies/${item.id}`, "DELETE");
      setItems((current) => (current ?? []).filter((entry) => entry.id !== item.id));
      setNotice("Resposta rápida apagada.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível apagar."); }
  }

  return <>
    <Feedback error={error} notice={notice} onClose={() => { setError(""); setNotice(""); }} />
    <section className="content-panel">
      <div className="panel-heading"><div><p className="panel-kicker">Para a equipe</p><h2>Respostas rápidas</h2></div><button type="button" className="primary-button compact-button" onClick={() => open("new")}><Plus size={15} /> Nova</button></div>
      <p className="section-intro">Textos prontos que a equipe insere com um clique ou digitando <code>/atalho</code> na resposta. Use <code>{"{nome}"}</code> para o primeiro nome do cliente e <code>{"{atendente}"}</code> para o nome de quem responde.</p>
      {items === null ? <p className="panel-empty">{error ? "" : "Carregando…"}</p>
        : items.length === 0 ? <p className="panel-empty">Nenhuma resposta rápida ainda.</p>
          : <ul className="support-item-list">{items.map((item) => <li key={item.id}>
            <div><strong><Zap size={12} aria-hidden="true" /> {item.title}{item.shortcut && <code> /{item.shortcut}</code>}</strong><small>{item.content.slice(0, 160)}{item.content.length > 160 ? "…" : ""}</small></div>
            <span className="support-item-actions">
              <button type="button" className="icon-button" aria-label={`Editar ${item.title}`} onClick={() => open(item)}><Pencil size={15} /></button>
              <button type="button" className="icon-button" aria-label={`Apagar ${item.title}`} onClick={() => void remove(item)}><Trash2 size={15} /></button>
            </span>
          </li>)}</ul>}
    </section>

    {editing && <Modal kicker={editing === "new" ? "NOVA RESPOSTA RÁPIDA" : "EDITAR RESPOSTA RÁPIDA"} title={editing === "new" ? "Texto pronto" : editing.title} onClose={() => setEditing(null)}>
      <form className="modal-form" onSubmit={save}>
        <div className="form-row">
          <div className="field"><label htmlFor="quick-title">Título</label><input id="quick-title" value={draft.title} maxLength={80} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="Ex.: Pedido a caminho" required /></div>
          <div className="field"><label htmlFor="quick-shortcut">Atalho (opcional)</label><input id="quick-shortcut" value={draft.shortcut} maxLength={30} onChange={(event) => setDraft({ ...draft, shortcut: event.target.value })} placeholder="Ex.: caminho" /></div>
        </div>
        <TextArea id="quick-content" label="Texto" value={draft.content} onChange={(value) => setDraft({ ...draft, content: value })} rows={6} max={4000} hint="Ex.: Oi, {nome}! Aqui é {atendente}, da Orange." />
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setEditing(null)}>Cancelar</button><button type="submit" className="primary-button" disabled={busy}>{busy ? "Salvando…" : "Salvar"}</button></div>
      </form>
    </Modal>}
  </>;
}

// ---------------------------------------------------------------------------------------------
// Horário e regras
// ---------------------------------------------------------------------------------------------

type HourMode = "closed" | "range" | "24h";
type RulesDraft = {
  hours: Record<Day, { mode: HourMode; open: string; close: string }>;
  outOfHoursAutoReply: boolean; outOfHoursMessage: string; autoAssignOnReply: boolean; autoCloseDays: number;
  whatsappEnabled: boolean; whatsappTemplate: string; emailNotifyEnabled: boolean;
};

function toRulesDraft(settings: Settings): RulesDraft {
  const hours = {} as RulesDraft["hours"];
  for (const { id } of days) {
    const item = settings.hours[id];
    hours[id] = item === null ? { mode: "closed", open: "09:00", close: "18:00" }
      : item === "24h" ? { mode: "24h", open: "09:00", close: "18:00" }
        : { mode: "range", open: item.open, close: item.close };
  }
  return { hours, outOfHoursAutoReply: settings.outOfHoursAutoReply, outOfHoursMessage: settings.outOfHoursMessage, autoAssignOnReply: settings.autoAssignOnReply, autoCloseDays: settings.autoCloseDays, whatsappEnabled: settings.whatsappEnabled, whatsappTemplate: settings.whatsappTemplate, emailNotifyEnabled: settings.emailNotifyEnabled };
}

export function SupportRulesPanel() {
  const { data, error, setError, notice, setNotice, saving, save } = useSupportSettings();
  const [draft, setDraft] = useState<RulesDraft | null>(null);
  useEffect(() => { if (data && !draft) setDraft(toRulesDraft(data.settings)); }, [data, draft]);

  if (!data || !draft) return <><Feedback error={error} notice={notice} onClose={() => setError("")} />{!error && <div className="content-panel operation-empty"><Settings2 size={22} /><strong>Carregando as regras</strong></div>}</>;
  const setDay = (day: Day, patch: Partial<RulesDraft["hours"][Day]>) => setDraft((current) => current ? { ...current, hours: { ...current.hours, [day]: { ...current.hours[day], ...patch } } } : current);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const hours: Record<string, DayHours> = {};
    for (const { id } of days) {
      const item = draft.hours[id];
      hours[id] = item.mode === "closed" ? null : item.mode === "24h" ? "24h" : { open: item.open, close: item.close };
    }
    const ok = await save({ hours: hours as Settings["hours"], outOfHoursAutoReply: draft.outOfHoursAutoReply, outOfHoursMessage: draft.outOfHoursMessage, autoAssignOnReply: draft.autoAssignOnReply, autoCloseDays: draft.autoCloseDays, whatsappEnabled: draft.whatsappEnabled, whatsappTemplate: draft.whatsappTemplate, emailNotifyEnabled: draft.emailNotifyEnabled }, "Horário e regras salvos.");
    if (ok) setDraft(null);
  }

  const state = data.openState;
  return <>
    <Feedback error={error} notice={notice} onClose={() => { setError(""); setNotice(""); }} />
    <form className="support-config-grid" onSubmit={submit}>
      <section className="content-panel">
        <div className="panel-heading"><div><p className="panel-kicker">Horário de Brasília</p><h2>Horário de atendimento</h2></div>
          <span className="status-pill"><span className={`status-dot ${state.openNow ? "status-active" : ""}`} />{state.openNow === null ? "Sem horário" : state.openNow ? "Equipe no horário" : "Fora do horário"}</span></div>
        <p className="section-intro">Fora do horário, o cliente vê o aviso na Central e recebe a mensagem automática ao abrir um chamado.{state.nextChange ? ` Agora: ${state.nextChange.toLowerCase()}.` : ""}</p>
        <div className="support-hours">{days.map(({ id, label }) => {
          const item = draft.hours[id];
          return <div key={id} className="support-hours-row">
            <span>{label}</span>
            <select aria-label={`${label}: tipo de horário`} value={item.mode} onChange={(event) => setDay(id, { mode: event.target.value as HourMode })}><option value="range">Horário</option><option value="24h">24 horas</option><option value="closed">Fechado</option></select>
            {item.mode === "range" ? <><input type="time" aria-label={`${label}: começa`} value={item.open} onChange={(event) => setDay(id, { open: event.target.value })} required /><input type="time" aria-label={`${label}: termina`} value={item.close} onChange={(event) => setDay(id, { close: event.target.value })} required /></> : <span className="field-hint support-hours-gap">{item.mode === "24h" ? "O dia todo" : "Sem atendimento"}</span>}
          </div>;
        })}</div>
      </section>

      <section className="content-panel">
        <div className="panel-heading"><div><p className="panel-kicker">Automático</p><h2>Regras da fila</h2></div></div>
        <div className="modal-form">
          <label className="support-switch"><input type="checkbox" checked={draft.outOfHoursAutoReply} onChange={(event) => setDraft({ ...draft, outOfHoursAutoReply: event.target.checked })} /><span><strong>Avisar fora do horário</strong><small>Mesmo com o bot desligado, quem abrir chamado fora do horário recebe o aviso abaixo.</small></span></label>
          <TextArea id="rules-ooh" label="Mensagem fora do horário" value={draft.outOfHoursMessage} onChange={(value) => setDraft({ ...draft, outOfHoursMessage: value })} rows={3} />
          <label className="support-switch"><input type="checkbox" checked={draft.autoAssignOnReply} onChange={(event) => setDraft({ ...draft, autoAssignOnReply: event.target.checked })} /><span><strong>Quem responde assume</strong><small>A primeira pessoa que responder uma conversa sem responsável vira a responsável.</small></span></label>
          <div className="field"><label htmlFor="rules-close">Encerrar resolvidos parados há (dias)</label><input id="rules-close" type="number" min={0} max={90} value={draft.autoCloseDays} onChange={(event) => setDraft({ ...draft, autoCloseDays: Number(event.target.value) })} required /><small className="field-hint">0 = nunca encerrar sozinho. Se o cliente responder antes, a conversa reabre.</small></div>
          <label className="support-switch"><input type="checkbox" checked={draft.emailNotifyEnabled} onChange={(event) => setDraft({ ...draft, emailNotifyEnabled: event.target.checked })} /><span><strong>Avisar o cliente por e-mail</strong><small>Quando a equipe responde e o cliente não está com a conversa aberta, ele recebe um e-mail com o protocolo e um trecho da resposta (no máximo um a cada 15 min por chamado).</small></span></label>
          <label className="support-switch"><input type="checkbox" checked={draft.whatsappEnabled} onChange={(event) => setDraft({ ...draft, whatsappEnabled: event.target.checked })} /><span><strong>Oferecer atendimento pelo WhatsApp</strong><small>O cliente pode deixar o número no chamado; a equipe chama com um clique, já com o protocolo.</small></span></label>
          <TextArea id="rules-whatsapp" label="Mensagem pronta do WhatsApp" hint="Obrigatório: {protocolo}. Também: {nome}, {atendente}, {assunto} e {ultima_mensagem}. A equipe pode ajustar antes de enviar." value={draft.whatsappTemplate} onChange={(value) => setDraft({ ...draft, whatsappTemplate: value })} rows={5} max={1500} />
          <div className="modal-actions"><button type="button" className="secondary-button" disabled={saving} onClick={() => setDraft(toRulesDraft(data.settings))}>Desfazer</button><button type="submit" className="primary-button" disabled={saving}>{saving ? "Salvando…" : "Salvar regras"}</button></div>
        </div>
      </section>
    </form>
  </>;
}
