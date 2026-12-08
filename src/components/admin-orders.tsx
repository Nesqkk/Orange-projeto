"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Check, ChevronLeft, ChevronRight, CircleHelp, PackageCheck, RefreshCw, Search, ShoppingBag, X } from "lucide-react";
import { apiFetch } from "@/lib/api";

// Pedidos da pré-venda do Kit Founders (rotas em backend-php/src/orders.php, permissão orders.manage).

type PaymentStatus = "PENDING" | "PAID" | "FAILED" | "REFUNDED";
type DeliveryStatus = "PENDING" | "PREPARING" | "READY" | "SHIPPED" | "DELIVERED" | "CANCELLED";
type Fulfillment = "DELIVERY" | "PICKUP";
type PaymentFilter = "ALL" | PaymentStatus;
type DeliveryFilter = "ALL" | "OPEN" | DeliveryStatus;

interface PickupPoint { id: string; name: string; address: string; active: boolean }

interface Order {
  id: string; code: string; userId: string | null; customerName: string | null; customerEmail: string; customerPhone: string | null;
  itemCount: number; itemsLabel: string; subtotalCents: number; discountCents: number; shippingCents: number; totalCents: number;
  currency: string; couponCode: string | null; paymentStatus: PaymentStatus; paymentGateway: string | null; paymentExternalId: string | null;
  paidAt: string | null; fulfillment: Fulfillment; pickupPoint: PickupPoint | null; deliveryStatus: DeliveryStatus;
  deliveredAt: string | null; deliveredByEmail: string | null; createdAt: string; updatedAt: string;
  foundersNumber: number | null;
}

interface OrderItem { sku: string | null; name: string; quantity: number; unitCents: number; totalCents: number }
interface PaymentEvent { gateway: string; type: string | null; externalId: string | null; paymentStatus: string | null; result: string | null; message: string | null; createdAt: string }
interface Address { cep?: string; street?: string; number?: string; complement?: string; neighborhood?: string; city?: string; uf?: string }

interface OrderDetail extends Order {
  items: OrderItem[]; shippingAddress: Address | null; notes: string | null; couponId: string | null; paymentEvents: PaymentEvent[];
}

interface Summary { total: number; pending: number; paid: number; failed: number; refunded: number; paidCents: number; toDeliver: number }

interface Listing {
  orders: Order[]; total: number; page: number; perPage: number; summary: Summary;
  pickupPoints: { id: string; name: string; active: boolean }[]; webhookReady: boolean; gatewayLookupReady: boolean;
}

const paymentLabel: Record<PaymentStatus, string> = { PENDING: "Aguardando pagamento", PAID: "Pago", FAILED: "Falhou", REFUNDED: "Reembolsado" };
const deliveryLabel: Record<DeliveryStatus, string> = {
  PENDING: "Aguardando", PREPARING: "Separando", READY: "Pronto para retirada", SHIPPED: "Saiu para entrega", DELIVERED: "Entregue", CANCELLED: "Cancelado",
};
const resultLabel: Record<string, string> = {
  applied: "aplicado", unchanged: "sem mudança", ignored: "ignorado", no_order: "pedido não encontrado",
  amount_mismatch: "valor não confere", error: "erro", waiting_token: "aguardando configuração", invalid: "inválido",
};

const paymentFilters: { id: PaymentFilter; label: string; count?: keyof Summary }[] = [
  { id: "ALL", label: "Todos", count: "total" },
  { id: "PENDING", label: "Aguardando", count: "pending" },
  { id: "PAID", label: "Pagos", count: "paid" },
  { id: "FAILED", label: "Falharam", count: "failed" },
  { id: "REFUNDED", label: "Reembolsados", count: "refunded" },
];

async function errorMessage(response: Response) {
  const payload = await response.json().catch(() => null) as { message?: string } | null;
  return payload?.message ?? `Não foi possível concluir (erro ${response.status}).`;
}

function money(cents: number, currency = "BRL") {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(cents / 100);
}

function dateTime(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}

function addressLabel(address: Address | null) {
  if (!address) return "Endereço não informado";
  const line = [address.street, address.number].filter(Boolean).join(", ");
  return [line, address.complement, address.neighborhood, [address.city, address.uf].filter(Boolean).join("/"), address.cep].filter(Boolean).join(" · ");
}

function deliveryOptions(fulfillment: Fulfillment): DeliveryStatus[] {
  return fulfillment === "PICKUP"
    ? ["PENDING", "PREPARING", "READY", "DELIVERED", "CANCELLED"]
    : ["PENDING", "PREPARING", "SHIPPED", "DELIVERED", "CANCELLED"];
}

function paymentTag(status: PaymentStatus) {
  return status === "PAID" ? "tag-ok" : status === "PENDING" ? "tag-warn" : "";
}

export function AdminOrders() {
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [payment, setPayment] = useState<PaymentFilter>("ALL");
  const [delivery, setDelivery] = useState<DeliveryFilter>("ALL");
  const [fulfillment, setFulfillment] = useState<"ALL" | Fulfillment>("ALL");
  const [pointId, setPointId] = useState("");
  const [page, setPage] = useState(1);

  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [form, setForm] = useState({ paymentStatus: "PENDING" as PaymentStatus, deliveryStatus: "PENDING" as DeliveryStatus, notes: "", reason: "" });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  // Busca só depois de uma pausa na digitação.
  useEffect(() => {
    const timer = window.setTimeout(() => { setQuery(search.trim()); setPage(1); }, 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), perPage: "25" });
      if (query) params.set("q", query);
      if (payment !== "ALL") params.set("payment", payment);
      if (delivery !== "ALL") params.set("delivery", delivery);
      if (fulfillment !== "ALL") params.set("fulfillment", fulfillment);
      if (pointId) params.set("pickupPointId", pointId);
      const response = await apiFetch(`/api/admin/orders?${params.toString()}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await errorMessage(response));
      setListing(await response.json() as Listing);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível carregar os pedidos.");
    } finally {
      setLoading(false);
    }
  }, [page, query, payment, delivery, fulfillment, pointId]);

  useEffect(() => { void load(); }, [load]);

  function fillForm(order: OrderDetail) {
    setDetail(order);
    setForm({ paymentStatus: order.paymentStatus, deliveryStatus: order.deliveryStatus, notes: order.notes ?? "", reason: "" });
  }

  async function openOrder(id: string) {
    setOpenId(id); setDetail(null); setDetailError(""); setFormError("");
    try {
      const response = await apiFetch(`/api/admin/orders/${id}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await errorMessage(response));
      fillForm((await response.json() as { order: OrderDetail }).order);
    } catch (caught) {
      setDetailError(caught instanceof Error ? caught.message : "Não foi possível abrir o pedido.");
    }
  }

  function closeOrder() {
    if (saving) return;
    setOpenId(null); setDetail(null); setDetailError(""); setFormError("");
  }

  async function submit(path: string, init: RequestInit) {
    setSaving(true); setFormError("");
    try {
      const response = await apiFetch(path, init);
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json() as { order: OrderDetail; message?: string };
      fillForm(result.order);
      setNotice(result.message ?? "Pedido atualizado.");
      void load();
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Não foi possível salvar o pedido.");
    } finally {
      setSaving(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    const body: Record<string, string> = {};
    if (form.paymentStatus !== detail.paymentStatus) body.paymentStatus = form.paymentStatus;
    if (form.deliveryStatus !== detail.deliveryStatus) body.deliveryStatus = form.deliveryStatus;
    if (form.notes.trim() !== (detail.notes ?? "")) body.notes = form.notes;
    if (Object.keys(body).length === 0) { setFormError("Nada mudou."); return; }
    if (form.reason.trim()) body.reason = form.reason.trim();
    void submit(`/api/admin/orders/${detail.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  }

  function deliver() {
    if (!detail) return;
    void submit(`/api/admin/orders/${detail.id}/deliver`, { method: "POST" });
  }

  const summary = listing?.summary;
  const orders = listing?.orders ?? [];
  const pages = listing ? Math.max(1, Math.ceil(listing.total / listing.perPage)) : 1;
  const filtered = !!query || payment !== "ALL" || delivery !== "ALL" || fulfillment !== "ALL" || !!pointId;
  const paymentChanged = !!detail && form.paymentStatus !== detail.paymentStatus;
  const reasonMissing = paymentChanged && form.reason.trim().length < 3;
  const canDeliver = !!detail && detail.paymentStatus === "PAID" && detail.deliveryStatus !== "DELIVERED";

  return <>
    {(error || notice) && <div className={`notice-bar ${error ? "operation-error" : ""}`} role={error ? "alert" : "status"}>{error ? <CircleHelp size={16} /> : <Check size={16} />}<span>{error || notice}</span><button type="button" className="icon-button" aria-label="Fechar aviso" onClick={() => { setError(""); setNotice(""); }}><X size={16} /></button></div>}
    {listing && !listing.webhookReady && <div className="notice-bar" role="status"><CircleHelp size={16} /><span>O webhook do Mercado Pago ainda não está configurado no servidor (MERCADOPAGO_WEBHOOK_SECRET). Até lá, os pagamentos não atualizam sozinhos.</span></div>}
    {listing && listing.webhookReady && !listing.gatewayLookupReady && <div className="notice-bar" role="status"><CircleHelp size={16} /><span>Falta o MERCADOPAGO_ACCESS_TOKEN no servidor: as notificações chegam, mas o status do pagamento não é consultado.</span></div>}

    <section className="metric-grid">
      <article className="metric-card metric-featured" style={{ cursor: "default" }}><div className="metric-top"><span className="metric-label">Vendido (pago)</span></div><strong className="metric-value">{summary ? money(summary.paidCents) : "—"}</strong><p className="metric-note">{summary ? `${summary.paid} ${summary.paid === 1 ? "pedido pago" : "pedidos pagos"}` : "Carregando…"}</p></article>
      <article className="metric-card" style={{ cursor: "default" }}><div className="metric-top"><span className="metric-label">Para entregar</span></div><strong className="metric-value">{summary ? summary.toDeliver : "—"}</strong><p className="metric-note">Pagos e ainda não entregues</p></article>
      <article className="metric-card" style={{ cursor: "default" }}><div className="metric-top"><span className="metric-label">Aguardando pagamento</span></div><strong className="metric-value">{summary ? summary.pending : "—"}</strong><p className="metric-note">{summary ? `${summary.failed} com falha · ${summary.refunded} reembolsados` : "Carregando…"}</p></article>
      <article className="metric-card" style={{ cursor: "default" }}><div className="metric-top"><span className="metric-label">Pedidos</span></div><strong className="metric-value">{summary ? summary.total : "—"}</strong><p className="metric-note">Desde o início da pré-venda</p></article>
    </section>

    <section className="customer-tools">
      <label className="search-field">
        <Search size={17} />
        <input aria-label="Buscar pedido" type="search" placeholder="Código, e-mail, nome ou id do pagamento" value={search} onChange={(event) => setSearch(event.target.value)} maxLength={120} />
      </label>
      <div className="filter-tabs" role="tablist" aria-label="Filtrar por pagamento">
        {paymentFilters.map((item) => <button key={item.id} type="button" role="tab" aria-selected={payment === item.id} className={`filter-tab ${payment === item.id ? "filter-tab-active" : ""}`} onClick={() => { setPayment(item.id); setPage(1); }}>{item.label}{summary && item.count && <span>{summary[item.count]}</span>}</button>)}
      </div>
      <div className="tool-actions">
        <select aria-label="Situação da entrega" value={delivery} onChange={(event) => { setDelivery(event.target.value as DeliveryFilter); setPage(1); }}>
          <option value="ALL">Toda entrega</option>
          <option value="OPEN">Para entregar</option>
          {(Object.keys(deliveryLabel) as DeliveryStatus[]).map((status) => <option key={status} value={status}>{deliveryLabel[status]}</option>)}
        </select>
        <select aria-label="Entrega ou retirada" value={fulfillment} onChange={(event) => { setFulfillment(event.target.value as "ALL" | Fulfillment); setPage(1); }}>
          <option value="ALL">Entrega e retirada</option><option value="PICKUP">Só retirada</option><option value="DELIVERY">Só entrega</option>
        </select>
        {listing && listing.pickupPoints.length > 0 && <select aria-label="Ponto de retirada" value={pointId} onChange={(event) => { setPointId(event.target.value); setPage(1); }}>
          <option value="">Todos os pontos</option>
          {listing.pickupPoints.map((point) => <option key={point.id} value={point.id}>{point.name}{point.active ? "" : " (inativo)"}</option>)}
        </select>}
        <button className="secondary-button" type="button" onClick={() => void load()} disabled={loading}><RefreshCw size={15} className={loading ? "customer-refresh-spinning" : ""} /> Atualizar</button>
      </div>
    </section>

    <section className="content-panel full-panel customer-panel">
      <div className="panel-heading">
        <div><p className="panel-kicker">PRÉ-VENDA</p><h2>Pedidos do Kit Founders</h2></div>
        <span className="quiet-count">{listing ? `${listing.total} ${listing.total === 1 ? "PEDIDO" : "PEDIDOS"}` : "…"}</span>
      </div>
      <div className="customer-table-head"><span>PEDIDO</span><span>DATA</span><span>VALOR</span><span>AÇÕES</span></div>
      {loading && !listing ? <div className="operation-empty customer-empty"><RefreshCw size={21} /><strong>Carregando pedidos</strong><span>Buscando os pedidos da pré-venda.</span></div>
        : !listing ? <div className="operation-empty customer-empty"><ShoppingBag size={23} /><strong>Não foi possível abrir os pedidos</strong><span>{error || "Confira a conexão com o servidor e tente atualizar."}</span></div>
          : orders.length === 0 ? <div className="operation-empty customer-empty"><ShoppingBag size={23} /><strong>{filtered ? "Nenhum pedido com esse filtro" : "Nenhum pedido ainda"}</strong><span>{filtered ? "Troque o filtro ou a busca." : "Os pedidos aparecem aqui assim que a pré-venda começar."}</span></div>
            : <div className="customer-list">{orders.map((order) => <article className="customer-row" key={order.id}>
              <div className="customer-identity"><span className="customer-avatar"><ShoppingBag size={17} /></span><span>
                <strong>{order.code}{order.foundersNumber ? ` · Nº ${String(order.foundersNumber).padStart(4, "0")}` : ""} · {order.customerName || order.customerEmail}</strong>
                <small>{order.itemsLabel || "Sem itens"}{order.couponCode ? ` · cupom ${order.couponCode}` : ""}</small>
                <span className="customer-tags">
                  <em className={paymentTag(order.paymentStatus)}>{paymentLabel[order.paymentStatus]}</em>
                  <em className={order.deliveryStatus === "DELIVERED" ? "tag-ok" : ""}>{order.fulfillment === "PICKUP" ? "Retirada" : "Entrega"} · {deliveryLabel[order.deliveryStatus]}</em>
                  {order.pickupPoint && <em>{order.pickupPoint.name}</em>}
                </span>
              </span></div>
              <time dateTime={order.createdAt}>{dateTime(order.createdAt)}</time>
              <span className="customer-ticket-count">{money(order.totalCents, order.currency)}</span>
              <button type="button" className="customer-edit-button" onClick={() => void openOrder(order.id)}>Abrir</button>
            </article>)}</div>}
      {listing && pages > 1 && <div className="panel-foot history-actions">
        <button type="button" className="secondary-button compact-button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={15} /> Anterior</button>
        <span>Página {listing.page} de {pages}</span>
        <button type="button" className="secondary-button compact-button" disabled={page >= pages || loading} onClick={() => setPage((value) => value + 1)}>Próxima <ChevronRight size={15} /></button>
      </div>}
    </section>

    {openId && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeOrder(); }}>
      <section className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="order-modal-title">
        <div className="modal-heading">
          <div><p className="panel-kicker">{detail ? paymentLabel[detail.paymentStatus].toUpperCase() : "PEDIDO"}</p><h2 id="order-modal-title">{detail ? detail.code : "Abrindo pedido…"}</h2></div>
          <button className="icon-button" type="button" aria-label="Fechar" onClick={closeOrder} disabled={saving}><X size={19} /></button>
        </div>
        {detailError ? <p className="customer-form-error" role="alert">{detailError}</p>
          : !detail ? <p className="panel-empty">Carregando pedido…</p>
            : <form className="modal-form" onSubmit={save}>
              <div className="field">
                <label>Cliente</label>
                <p className="modal-copy"><strong>{detail.customerName || "Sem nome"}</strong><br />{detail.customerEmail}{detail.customerPhone ? ` · ${detail.customerPhone}` : ""}{detail.userId ? "" : " · sem conta no site"}</p>
              </div>

              <div className="field">
                <label>Itens</label>
                {detail.items.length === 0 ? <p className="panel-empty">Pedido sem itens registrados.</p>
                  : <ul className="recent-list">{detail.items.map((item, index) => <li key={`${item.sku ?? item.name}-${index}`}><div className="history-row"><span className="recent-main">
                    <strong>{item.quantity}× {item.name}</strong>
                    <small>{money(item.unitCents, detail.currency)} cada{item.sku ? ` · ${item.sku}` : ""}</small>
                  </span><span>{money(item.totalCents, detail.currency)}</span></div></li>)}</ul>}
                <small className="field-hint">
                  Subtotal {money(detail.subtotalCents, detail.currency)}
                  {detail.discountCents > 0 && ` · desconto ${money(detail.discountCents, detail.currency)}${detail.couponCode ? ` (cupom ${detail.couponCode})` : ""}`}
                  {detail.shippingCents > 0 && ` · frete ${money(detail.shippingCents, detail.currency)}`}
                  {" · "}<strong>total {money(detail.totalCents, detail.currency)}</strong>
                </small>
              </div>

              <div className="field">
                <label>Pagamento</label>
                <p className="modal-copy">
                  {detail.paymentGateway ? `${detail.paymentGateway === "mercadopago" ? "Mercado Pago" : detail.paymentGateway}` : "Sem gateway"}
                  {detail.paymentExternalId ? ` · id ${detail.paymentExternalId}` : ""}
                  {detail.paidAt ? ` · pago em ${dateTime(detail.paidAt)}` : ""}
                </p>
              </div>

              <div className="field">
                <label>{detail.fulfillment === "PICKUP" ? "Retirada" : "Entrega"}</label>
                <p className="modal-copy">
                  {detail.fulfillment === "PICKUP"
                    ? detail.pickupPoint ? <><strong>{detail.pickupPoint.name}</strong>{detail.pickupPoint.address ? ` · ${detail.pickupPoint.address}` : ""}{detail.pickupPoint.active ? "" : " · ponto inativo"}</> : "Ponto de retirada não escolhido"
                    : addressLabel(detail.shippingAddress)}
                  {detail.deliveredAt && <><br />Entregue em {dateTime(detail.deliveredAt)}{detail.deliveredByEmail ? ` por ${detail.deliveredByEmail}` : ""}</>}
                </p>
              </div>

              <div className="form-row">
                <div className="field"><label htmlFor="order-payment">Status do pagamento</label>
                  <select id="order-payment" value={form.paymentStatus} onChange={(event) => setForm((current) => ({ ...current, paymentStatus: event.target.value as PaymentStatus }))} disabled={saving}>
                    {(Object.keys(paymentLabel) as PaymentStatus[]).map((status) => <option key={status} value={status}>{paymentLabel[status]}</option>)}
                  </select>
                </div>
                <div className="field"><label htmlFor="order-delivery">Status da {detail.fulfillment === "PICKUP" ? "retirada" : "entrega"}</label>
                  <select id="order-delivery" value={form.deliveryStatus} onChange={(event) => setForm((current) => ({ ...current, deliveryStatus: event.target.value as DeliveryStatus }))} disabled={saving}>
                    {deliveryOptions(detail.fulfillment).map((status) => <option key={status} value={status}>{deliveryLabel[status]}</option>)}
                  </select>
                </div>
              </div>
              {paymentChanged && <div className="field"><label htmlFor="order-reason">Motivo da mudança no pagamento</label><input id="order-reason" value={form.reason} onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))} maxLength={300} placeholder='Ex.: "pagou em dinheiro na retirada"' required disabled={saving} /><small className="field-hint">Fica registrado na auditoria. O normal é o pagamento mudar sozinho pelo Mercado Pago.</small></div>}
              <div className="field"><label htmlFor="order-notes">Observações (só a equipe vê)</label><textarea id="order-notes" value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} maxLength={2000} rows={3} disabled={saving} /></div>

              <div className="field">
                <label>Notificações do pagamento</label>
                {detail.paymentEvents.length === 0 ? <p className="panel-empty">Nenhuma notificação do gateway para este pedido.</p>
                  : <ul className="recent-list">{detail.paymentEvents.map((item, index) => <li key={`${item.createdAt}-${index}`}><div className="history-row"><span className="recent-main">
                    <strong>{item.paymentStatus ? paymentLabel[item.paymentStatus as PaymentStatus] ?? item.paymentStatus : item.type || "Notificação"}{item.result ? ` · ${resultLabel[item.result] ?? item.result}` : ""}</strong>
                    <small>{dateTime(item.createdAt)}{item.message ? ` · ${item.message}` : ""}</small>
                  </span></div></li>)}</ul>}
              </div>

              <p className="form-footnote">Pedido criado em {dateTime(detail.createdAt)} · atualizado em {dateTime(detail.updatedAt)}.</p>
              {formError && <p className="customer-form-error" role="alert">{formError}</p>}
              <div className="modal-actions">
                {canDeliver && <button type="button" className="secondary-button" onClick={deliver} disabled={saving}><PackageCheck size={16} /> Marcar como entregue</button>}
                <button className="secondary-button" type="button" onClick={closeOrder} disabled={saving}>Fechar</button>
                <button className="primary-button" type="submit" disabled={saving || reasonMissing}>{saving ? "Salvando…" : <><Check size={16} /> Salvar</>}</button>
              </div>
              {!canDeliver && detail.paymentStatus !== "PAID" && detail.deliveryStatus !== "DELIVERED" && <p className="form-footnote">Só dá para marcar como entregue depois que o pagamento estiver como pago.</p>}
            </form>}
      </section>
    </div>}
  </>;
}
