"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Check, CircleHelp, MapPin, PackagePlus, Pencil, Plus, RefreshCw, Refrigerator, Trash2, TriangleAlert, X } from "lucide-react";
import { apiFetch } from "@/lib/api";

// Pontos de retirada e máquinas (rotas /api/admin/pickup-points e /api/admin/machines, permissão pickup.manage).

type Kind = "MACHINE" | "PARTNER" | "STORE" | "CAMPUS";
type MachineStatus = "ONLINE" | "OFFLINE" | "MAINTENANCE";
type Day = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
type DayHours = null | "24h" | { open: string; close: string };

interface Machine {
  id: string; pickupPointId: string; label: string; serial: string | null; capacity: number; stock: number;
  stockRatio: number; low: boolean; temperatureC: number | null; status: MachineStatus;
  lastSeenAt: string | null; lastRestockAt: string | null; notes: string;
}

interface Point {
  id: string; slug: string; name: string; kind: Kind; kindLabel: string; address: string; neighborhood: string;
  city: string; uf: string; cep: string | null; lat: number | null; lng: number | null; mapsUrl: string;
  photoUrl: string | null; hours: Record<Day, DayHours>; todayHours: string; openNow: boolean | null;
  nextChange: string | null; availabilityLabel: string; notes: string; active: boolean; publicVisible: boolean;
  sortOrder: number; machines: Machine[]; stockTotal: number; capacityTotal: number;
}

interface Alert { machineId: string; pointId: string; kind: string; message: string }
interface Listing { points: Point[]; alerts: Alert[] }

const kinds: { id: Kind; label: string }[] = [
  { id: "MACHINE", label: "Máquina" }, { id: "PARTNER", label: "Parceiro" }, { id: "STORE", label: "Loja" }, { id: "CAMPUS", label: "Campus" },
];
const machineStatuses: { id: MachineStatus; label: string }[] = [
  { id: "ONLINE", label: "Online" }, { id: "OFFLINE", label: "Offline" }, { id: "MAINTENANCE", label: "Em manutenção" },
];
const days: { id: Day; label: string }[] = [
  { id: "mon", label: "Segunda" }, { id: "tue", label: "Terça" }, { id: "wed", label: "Quarta" }, { id: "thu", label: "Quinta" },
  { id: "fri", label: "Sexta" }, { id: "sat", label: "Sábado" }, { id: "sun", label: "Domingo" },
];

type HourMode = "closed" | "24h" | "range";
type HoursDraft = Record<Day, { mode: HourMode; open: string; close: string }>;

interface PointDraft {
  name: string; kind: Kind; address: string; neighborhood: string; city: string; uf: string; cep: string;
  lat: string; lng: string; photoUrl: string; notes: string; slug: string; sortOrder: string;
  active: boolean; publicVisible: boolean; hours: HoursDraft;
}

interface MachineDraft { label: string; serial: string; capacity: string; stock: string; status: MachineStatus; temperatureC: string; notes: string }

type Confirm = { type: "point"; point: Point } | { type: "machine"; machine: Machine; pointName: string };

function hoursDraft(hours?: Record<Day, DayHours>): HoursDraft {
  const draft = {} as HoursDraft;
  for (const day of days) {
    const item = hours?.[day.id] ?? null;
    draft[day.id] = item === "24h" ? { mode: "24h", open: "08:00", close: "18:00" }
      : item ? { mode: "range", open: item.open, close: item.close }
        : { mode: "closed", open: "08:00", close: "18:00" };
  }
  return draft;
}

function emptyPoint(): PointDraft {
  return {
    name: "", kind: "MACHINE", address: "", neighborhood: "", city: "Brasília", uf: "DF", cep: "", lat: "", lng: "",
    photoUrl: "", notes: "", slug: "", sortOrder: "0", active: true, publicVisible: true, hours: hoursDraft(),
  };
}

function pointToDraft(point: Point): PointDraft {
  return {
    name: point.name, kind: point.kind, address: point.address, neighborhood: point.neighborhood, city: point.city, uf: point.uf,
    cep: point.cep ?? "", lat: point.lat === null ? "" : String(point.lat), lng: point.lng === null ? "" : String(point.lng),
    photoUrl: point.photoUrl ?? "", notes: point.notes, slug: point.slug, sortOrder: String(point.sortOrder),
    active: point.active, publicVisible: point.publicVisible, hours: hoursDraft(point.hours),
  };
}

function draftToBody(draft: PointDraft, editing: boolean) {
  const hours: Record<string, DayHours> = {};
  for (const day of days) {
    const item = draft.hours[day.id];
    hours[day.id] = item.mode === "closed" ? null : item.mode === "24h" ? "24h" : { open: item.open, close: item.close };
  }
  const body: Record<string, unknown> = {
    name: draft.name.trim(), kind: draft.kind, address: draft.address.trim(), neighborhood: draft.neighborhood.trim(),
    city: draft.city.trim(), uf: draft.uf.trim().toUpperCase(), cep: draft.cep.trim(), lat: draft.lat.trim(), lng: draft.lng.trim(),
    photoUrl: draft.photoUrl.trim(), notes: draft.notes, sortOrder: draft.sortOrder.trim() || "0",
    active: draft.active, publicVisible: draft.publicVisible, hours,
  };
  // Na criação o slug vazio é gerado pelo nome; na edição ele não pode ficar vazio.
  if (draft.slug.trim() || editing) body.slug = draft.slug.trim();
  return body;
}

function machineToDraft(machine?: Machine): MachineDraft {
  return {
    label: machine?.label ?? "", serial: machine?.serial ?? "", capacity: machine ? String(machine.capacity) : "24",
    stock: machine ? String(machine.stock) : "0", status: machine?.status ?? "ONLINE",
    temperatureC: machine?.temperatureC === null || machine?.temperatureC === undefined ? "" : String(machine.temperatureC).replace(".", ","),
    notes: machine?.notes ?? "",
  };
}

async function errorMessage(response: Response) {
  const payload = await response.json().catch(() => null) as { message?: string } | null;
  return payload?.message ?? `Não foi possível concluir (erro ${response.status}).`;
}

function dateLabel(value: string | null) {
  if (!value) return "nunca";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}

export function AdminPickup() {
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pointForm, setPointForm] = useState<{ id: string | null; draft: PointDraft } | null>(null);
  const [machineForm, setMachineForm] = useState<{ pointId: string; pointName: string; id: string | null; draft: MachineDraft } | null>(null);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [restock, setRestock] = useState<Record<string, string>>({});
  const [restocking, setRestocking] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await apiFetch("/api/admin/pickup-points", { cache: "no-store" });
      if (!response.ok) throw new Error(await errorMessage(response));
      setListing(await response.json() as Listing);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível carregar os pontos de retirada.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  function showResult(message: string, warnings?: string[]) {
    setError("");
    setNotice(warnings?.length ? `${message} Atenção: ${warnings.join(" ")}` : message);
  }

  const setPoint = <K extends keyof PointDraft>(key: K, value: PointDraft[K]) =>
    setPointForm((current) => current && { ...current, draft: { ...current.draft, [key]: value } });
  const setDay = (day: Day, patch: Partial<HoursDraft[Day]>) =>
    setPointForm((current) => current && { ...current, draft: { ...current.draft, hours: { ...current.draft.hours, [day]: { ...current.draft.hours[day], ...patch } } } });
  const setMachine = <K extends keyof MachineDraft>(key: K, value: MachineDraft[K]) =>
    setMachineForm((current) => current && { ...current, draft: { ...current.draft, [key]: value } });

  async function savePoint(event: FormEvent) {
    event.preventDefault();
    if (!pointForm) return;
    setSaving(true);
    setFormError("");
    try {
      const editing = pointForm.id !== null;
      const response = await apiFetch(editing ? `/api/admin/pickup-points/${pointForm.id}` : "/api/admin/pickup-points", {
        method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draftToBody(pointForm.draft, editing)),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json() as { point: Point; warnings?: string[] };
      setPointForm(null);
      showResult(editing ? `Ponto "${result.point.name}" atualizado.` : `Ponto "${result.point.name}" criado.`, result.warnings);
      void load();
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Não foi possível salvar o ponto.");
    } finally {
      setSaving(false);
    }
  }

  async function saveMachine(event: FormEvent) {
    event.preventDefault();
    if (!machineForm) return;
    setSaving(true);
    setFormError("");
    const draft = machineForm.draft;
    const body = {
      label: draft.label.trim(), serial: draft.serial.trim(), capacity: draft.capacity.trim(), stock: draft.stock.trim() || "0",
      status: draft.status, temperatureC: draft.temperatureC.trim() === "" ? null : draft.temperatureC.trim(), notes: draft.notes,
    };
    try {
      const editing = machineForm.id !== null;
      const response = await apiFetch(editing ? `/api/admin/machines/${machineForm.id}` : `/api/admin/pickup-points/${machineForm.pointId}/machines`, {
        method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json() as { machine: Machine; warnings?: string[] };
      setMachineForm(null);
      showResult(editing ? `Máquina "${result.machine.label}" atualizada.` : `Máquina "${result.machine.label}" adicionada.`, result.warnings);
      void load();
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Não foi possível salvar a máquina.");
    } finally {
      setSaving(false);
    }
  }

  async function runConfirm() {
    if (!confirm) return;
    setSaving(true);
    try {
      const path = confirm.type === "point" ? `/api/admin/pickup-points/${confirm.point.id}` : `/api/admin/machines/${confirm.machine.id}`;
      const response = await apiFetch(path, { method: "DELETE" });
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json() as { message?: string };
      showResult(result.message ?? (confirm.type === "point" ? "Ponto apagado." : `Máquina "${confirm.machine.label}" removida.`));
      setConfirm(null);
      void load();
    } catch (caught) {
      setNotice("");
      setError(caught instanceof Error ? caught.message : "Não foi possível apagar.");
      setConfirm(null);
    } finally {
      setSaving(false);
    }
  }

  async function doRestock(machine: Machine) {
    const quantity = (restock[machine.id] ?? "").trim();
    if (!/^\d+$/.test(quantity) || Number(quantity) < 1) {
      setNotice("");
      setError(`Informe quantas garrafas entraram em "${machine.label}" (número inteiro a partir de 1).`);
      return;
    }
    setRestocking(machine.id);
    try {
      const response = await apiFetch(`/api/admin/machines/${machine.id}/restock`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quantity: Number(quantity) }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json() as { message: string };
      showResult(`${machine.label}: ${result.message}`);
      setRestock((current) => ({ ...current, [machine.id]: "" }));
      void load();
    } catch (caught) {
      setNotice("");
      setError(caught instanceof Error ? caught.message : "Não foi possível reabastecer.");
    } finally {
      setRestocking(null);
    }
  }

  function openPoint(point?: Point) {
    setFormError("");
    setPointForm({ id: point?.id ?? null, draft: point ? pointToDraft(point) : emptyPoint() });
  }

  function openMachine(point: Point, machine?: Machine) {
    setFormError("");
    setMachineForm({ pointId: point.id, pointName: point.name, id: machine?.id ?? null, draft: machineToDraft(machine) });
  }

  const points = listing?.points ?? [];

  return <>
    {(error || notice) && <div className={`notice-bar ${error ? "operation-error" : ""}`} role={error ? "alert" : "status"}>
      {error ? <CircleHelp size={16} /> : <Check size={16} />}<span>{error || notice}</span>
      <button type="button" className="icon-button" aria-label="Fechar aviso" onClick={() => { setError(""); setNotice(""); }}><X size={16} /></button>
    </div>}

    {listing && listing.alerts.length > 0 && <section className="content-panel" style={{ marginBottom: 14 }}>
      <div className="panel-heading"><div><p className="panel-kicker">Precisa de atenção</p><h2>{listing.alerts.length} {listing.alerts.length === 1 ? "alerta" : "alertas"} nas máquinas</h2></div></div>
      <ul className="recent-list">{listing.alerts.map((alert, index) => <li key={`${alert.machineId}-${alert.kind}-${index}`}><div className="history-row"><TriangleAlert size={16} /><span className="recent-main"><strong style={{ whiteSpace: "normal" }}>{alert.message}</strong></span></div></li>)}</ul>
    </section>}

    <section className="support-toolbar">
      <p className="section-intro" style={{ margin: 0 }}>Os pontos ativos e visíveis aparecem no site e no bot, com horário e disponibilidade (sem o estoque exato).</p>
      <div className="tool-actions">
        <button className="secondary-button" type="button" onClick={() => { setError(""); void load(); }} disabled={loading}><RefreshCw size={15} className={loading ? "customer-refresh-spinning" : ""} /> Atualizar</button>
        <button className="primary-button" type="button" onClick={() => openPoint()}><Plus size={16} /> Novo ponto</button>
      </div>
    </section>

    {loading && !listing ? <section className="content-panel"><div className="operation-empty"><RefreshCw size={21} /><strong>Carregando pontos</strong><span>Buscando os pontos de retirada e as máquinas.</span></div></section>
      : !listing ? <section className="content-panel"><div className="operation-empty"><MapPin size={22} /><strong>Não foi possível abrir os pontos</strong><span>{error || "Tente atualizar em instantes."}</span></div></section>
        : points.length === 0 ? <section className="content-panel"><div className="operation-empty"><MapPin size={22} /><strong>Nenhum ponto cadastrado</strong><span>Cadastre o primeiro ponto de retirada (máquina, parceiro, loja ou campus) para ele aparecer no site.</span><button className="primary-button" type="button" onClick={() => openPoint()}><Plus size={16} /> Novo ponto</button></div></section>
          : points.map((point) => <section className="content-panel" key={point.id} style={{ marginBottom: 14 }}>
            <div className="panel-heading">
              <div>
                <p className="panel-kicker">{point.kindLabel} · {point.neighborhood}</p>
                <h2>{point.name}</h2>
                <span className="customer-tags">
                  <em className={point.active ? "tag-ok" : "tag-warn"}>{point.active ? "Ativo" : "Desativado"}</em>
                  <em className={point.publicVisible ? "" : "tag-warn"}>{point.publicVisible ? "No site" : "Fora do site"}</em>
                  {point.openNow !== null && <em className={point.openNow ? "tag-ok" : ""}>{point.openNow ? "Aberto agora" : "Fechado agora"}</em>}
                  <em>{point.availabilityLabel}</em>
                </span>
              </div>
              <span className="history-actions">
                <button type="button" className="secondary-button compact-button" onClick={() => openPoint(point)}><Pencil size={14} /> Editar</button>
                <button type="button" className="icon-button plan-remove" aria-label={`Apagar ${point.name}`} title="Apagar ponto" onClick={() => setConfirm({ type: "point", point })}><Trash2 size={15} /></button>
              </span>
            </div>
            <p className="form-footnote">
              {point.address}, {point.city} - {point.uf}{point.cep ? ` · CEP ${point.cep}` : ""} · <a className="text-action" href={point.mapsUrl} target="_blank" rel="noopener noreferrer">Ver no mapa</a>
            </p>
            <p className="form-footnote">Hoje: {point.todayHours}{point.nextChange ? ` · ${point.nextChange}` : ""}{point.capacityTotal ? ` · estoque ${point.stockTotal} de ${point.capacityTotal}` : ""}</p>
            {point.notes && <p className="form-footnote" style={{ whiteSpace: "pre-wrap" }}>{point.notes}</p>}

            <div className="machine-list">
              {point.machines.length === 0 ? <p className="panel-empty">Nenhuma máquina neste ponto.</p> : point.machines.map((machine) => <div className="machine-row" key={machine.id}>
                <span className="machine-icon"><Refrigerator size={18} /></span>
                <span className="machine-info">
                  <strong>{machine.label}{machine.serial ? ` · ${machine.serial}` : ""}</strong>
                  <span>{machineStatuses.find((item) => item.id === machine.status)?.label ?? machine.status} · {machine.stock} de {machine.capacity} garrafas{machine.temperatureC !== null ? ` · ${machine.temperatureC.toLocaleString("pt-BR")} °C` : ""} · reabastecida {dateLabel(machine.lastRestockAt)}</span>
                  <span className="breakdown-track"><span style={{ width: `${Math.min(100, Math.round(machine.stockRatio * 100))}%` }} /></span>
                </span>
                <span className="history-actions">
                  <input aria-label={`Garrafas que entraram em ${machine.label}`} inputMode="numeric" placeholder="Qtd." value={restock[machine.id] ?? ""} onChange={(event) => setRestock((current) => ({ ...current, [machine.id]: event.target.value.replace(/\D/g, "").slice(0, 4) }))} style={{ width: 80, height: 36 }} />
                  <button type="button" className="secondary-button compact-button" disabled={restocking !== null || machine.stock >= machine.capacity} title={machine.stock >= machine.capacity ? "A máquina já está cheia" : undefined} onClick={() => void doRestock(machine)}><PackagePlus size={14} /> {restocking === machine.id ? "Salvando…" : "Reabastecer"}</button>
                  <button type="button" className="icon-button" aria-label={`Editar ${machine.label}`} title="Editar máquina" onClick={() => openMachine(point, machine)}><Pencil size={14} /></button>
                  <button type="button" className="icon-button plan-remove" aria-label={`Remover ${machine.label}`} title="Remover máquina" onClick={() => setConfirm({ type: "machine", machine, pointName: point.name })}><Trash2 size={14} /></button>
                </span>
              </div>)}
            </div>
            <div className="modal-actions"><button type="button" className="text-action" onClick={() => openMachine(point)}><Plus size={14} /> Adicionar máquina</button></div>
          </section>)}

    {pointForm && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setPointForm(null); }}>
      <section className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="pickup-point-title" style={{ width: "min(680px, 100%)" }}>
        <div className="modal-heading"><div><p className="panel-kicker">Ponto de retirada</p><h2 id="pickup-point-title">{pointForm.id ? "Editar ponto" : "Novo ponto"}</h2></div><button type="button" className="icon-button" aria-label="Fechar" onClick={() => setPointForm(null)} disabled={saving}><X size={19} /></button></div>
        <form className="modal-form" onSubmit={savePoint}>
          <div className="form-row">
            <div><label htmlFor="pp-name">Nome</label><input id="pp-name" value={pointForm.draft.name} onChange={(event) => setPoint("name", event.target.value)} maxLength={120} placeholder="Ex.: Geladeira UnB - ICC Norte" required /></div>
            <div><label htmlFor="pp-kind">Tipo</label><select id="pp-kind" value={pointForm.draft.kind} onChange={(event) => setPoint("kind", event.target.value as Kind)}>{kinds.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></div>
          </div>
          <label htmlFor="pp-address">Endereço</label>
          <input id="pp-address" value={pointForm.draft.address} onChange={(event) => setPoint("address", event.target.value)} maxLength={240} placeholder="Ex.: SCLN 405, Bloco B, loja 12" required />
          <div className="form-row">
            <div><label htmlFor="pp-neighborhood">Bairro ou região</label><input id="pp-neighborhood" value={pointForm.draft.neighborhood} onChange={(event) => setPoint("neighborhood", event.target.value)} maxLength={80} placeholder="Ex.: Asa Norte" required /></div>
            <div><label htmlFor="pp-cep">CEP (opcional)</label><input id="pp-cep" value={pointForm.draft.cep} onChange={(event) => setPoint("cep", event.target.value)} maxLength={9} inputMode="numeric" placeholder="70000-000" /></div>
          </div>
          <div className="form-row">
            <div><label htmlFor="pp-city">Cidade</label><input id="pp-city" value={pointForm.draft.city} onChange={(event) => setPoint("city", event.target.value)} maxLength={80} /></div>
            <div><label htmlFor="pp-uf">UF</label><input id="pp-uf" value={pointForm.draft.uf} onChange={(event) => setPoint("uf", event.target.value.toUpperCase())} maxLength={2} /></div>
          </div>
          <div className="form-row">
            <div><label htmlFor="pp-lat">Latitude (opcional)</label><input id="pp-lat" value={pointForm.draft.lat} onChange={(event) => setPoint("lat", event.target.value)} inputMode="decimal" placeholder="-15.7801" /></div>
            <div><label htmlFor="pp-lng">Longitude (opcional)</label><input id="pp-lng" value={pointForm.draft.lng} onChange={(event) => setPoint("lng", event.target.value)} inputMode="decimal" placeholder="-47.9292" /></div>
          </div>
          <p className="form-footnote">No Google Maps, clique com o botão direito no local e copie os dois números.</p>

          <fieldset className="choice-group"><legend>Horário de funcionamento</legend>
            {days.map((day) => { const item = pointForm.draft.hours[day.id]; return <div className="form-row" key={day.id} style={{ alignItems: "center", marginBottom: 6 }}>
              <div><select aria-label={`${day.label}: funcionamento`} value={item.mode} onChange={(event) => setDay(day.id, { mode: event.target.value as HourMode })}>
                <option value="closed">{day.label}: fechado</option><option value="24h">{day.label}: 24 horas</option><option value="range">{day.label}: horário</option>
              </select></div>
              {item.mode === "range" ? <div style={{ display: "flex", gap: 8 }}>
                <input aria-label={`${day.label}: abre às`} type="time" value={item.open} onChange={(event) => setDay(day.id, { open: event.target.value })} required />
                <input aria-label={`${day.label}: fecha às`} type="time" value={item.close} onChange={(event) => setDay(day.id, { close: event.target.value })} required />
              </div> : <div />}
            </div>; })}
            <p className="form-footnote">Fechamento antes da abertura atravessa a meia-noite (ex.: 18:00 às 02:00).</p>
          </fieldset>

          <label htmlFor="pp-photo">Foto (opcional)</label>
          <input id="pp-photo" type="url" value={pointForm.draft.photoUrl} onChange={(event) => setPoint("photoUrl", event.target.value)} maxLength={500} placeholder="https://..." />
          <label htmlFor="pp-notes">Observações (só a equipe vê)</label>
          <textarea id="pp-notes" value={pointForm.draft.notes} onChange={(event) => setPoint("notes", event.target.value)} maxLength={1000} rows={3} placeholder="Ex.: falar com o segurança na entrada" />
          <div className="form-row">
            <div><label htmlFor="pp-slug">Identificador no link{pointForm.id ? "" : " (opcional)"}</label><input id="pp-slug" value={pointForm.draft.slug} onChange={(event) => setPoint("slug", event.target.value)} maxLength={80} placeholder="gerado pelo nome" required={pointForm.id !== null} /></div>
            <div><label htmlFor="pp-order">Ordem na lista</label><input id="pp-order" value={pointForm.draft.sortOrder} onChange={(event) => setPoint("sortOrder", event.target.value)} inputMode="numeric" /></div>
          </div>
          <label><input type="checkbox" checked={pointForm.draft.active} onChange={(event) => setPoint("active", event.target.checked)} /> Ponto ativo</label>
          <label><input type="checkbox" checked={pointForm.draft.publicVisible} onChange={(event) => setPoint("publicVisible", event.target.checked)} /> Mostrar no site e no bot</label>
          {formError && <p className="customer-form-error" role="alert">{formError}</p>}
          <div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setPointForm(null)} disabled={saving}>Cancelar</button><button className="primary-button" type="submit" disabled={saving}>{saving ? "Salvando…" : <><Check size={16} /> Salvar ponto</>}</button></div>
        </form>
      </section>
    </div>}

    {machineForm && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setMachineForm(null); }}>
      <section className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="pickup-machine-title">
        <div className="modal-heading"><div><p className="panel-kicker">{machineForm.pointName}</p><h2 id="pickup-machine-title">{machineForm.id ? "Editar máquina" : "Nova máquina"}</h2></div><button type="button" className="icon-button" aria-label="Fechar" onClick={() => setMachineForm(null)} disabled={saving}><X size={19} /></button></div>
        <form className="modal-form" onSubmit={saveMachine}>
          <div className="form-row">
            <div><label htmlFor="mc-label">Nome</label><input id="mc-label" value={machineForm.draft.label} onChange={(event) => setMachine("label", event.target.value)} maxLength={80} placeholder="Ex.: Geladeira 1" required /></div>
            <div><label htmlFor="mc-serial">Número de série (opcional)</label><input id="mc-serial" value={machineForm.draft.serial} onChange={(event) => setMachine("serial", event.target.value)} maxLength={80} /></div>
          </div>
          <div className="form-row">
            <div><label htmlFor="mc-capacity">Capacidade (garrafas)</label><input id="mc-capacity" value={machineForm.draft.capacity} onChange={(event) => setMachine("capacity", event.target.value.replace(/\D/g, ""))} inputMode="numeric" required /></div>
            <div><label htmlFor="mc-stock">Estoque atual</label><input id="mc-stock" value={machineForm.draft.stock} onChange={(event) => setMachine("stock", event.target.value.replace(/\D/g, ""))} inputMode="numeric" /></div>
          </div>
          <div className="form-row">
            <div><label htmlFor="mc-status">Status</label><select id="mc-status" value={machineForm.draft.status} onChange={(event) => setMachine("status", event.target.value as MachineStatus)}>{machineStatuses.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></div>
            <div><label htmlFor="mc-temp">Temperatura °C (opcional)</label><input id="mc-temp" value={machineForm.draft.temperatureC} onChange={(event) => setMachine("temperatureC", event.target.value)} inputMode="decimal" placeholder="Ex.: 4,5" /></div>
          </div>
          <label htmlFor="mc-notes">Observações</label>
          <textarea id="mc-notes" value={machineForm.draft.notes} onChange={(event) => setMachine("notes", event.target.value)} maxLength={1000} rows={3} />
          {formError && <p className="customer-form-error" role="alert">{formError}</p>}
          <div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setMachineForm(null)} disabled={saving}>Cancelar</button><button className="primary-button" type="submit" disabled={saving}>{saving ? "Salvando…" : <><Check size={16} /> Salvar máquina</>}</button></div>
        </form>
      </section>
    </div>}

    {confirm && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setConfirm(null); }}>
      <section className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="pickup-confirm-title">
        <div className="modal-heading"><div><p className="panel-kicker">Confirmar</p><h2 id="pickup-confirm-title">{confirm.type === "point" ? `Apagar ${confirm.point.name}?` : `Remover ${confirm.machine.label}?`}</h2></div><button type="button" className="icon-button" aria-label="Fechar" onClick={() => setConfirm(null)} disabled={saving}><X size={19} /></button></div>
        <p className="modal-copy">{confirm.type === "point"
          ? `O ponto e as ${confirm.point.machines.length} máquina(s) dele saem do painel e do site. Se algum pedido usa este ponto, ele só é desativado.`
          : `A máquina sai de ${confirm.pointName}, junto com o histórico de reabastecimento.`}</p>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setConfirm(null)} disabled={saving}>Cancelar</button><button type="button" className="danger-button" onClick={() => void runConfirm()} disabled={saving}><Trash2 size={16} /> {saving ? "Apagando…" : "Apagar"}</button></div>
      </section>
    </div>}
  </>;
}
