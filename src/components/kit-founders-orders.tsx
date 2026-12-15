"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { trackCompra } from "@/lib/analytics";
import { lembrarDepoisDoLogin } from "@/lib/depois-do-login";

// "Meus pedidos": para onde o Mercado Pago devolve o cliente (?codigo=KF-...). Enquanto o pedido de volta está
// aguardando pagamento, consulta de novo a cada 8 s por até 3 min (o Pix e o webhook levam alguns instantes).

interface Order {
  code: string; items: { name: string; quantity: number }[]; subtotalCents: number; discountCents: number; totalCents: number;
  couponCode: string | null; paymentStatus: "PENDING" | "PAID" | "FAILED" | "REFUNDED"; paymentLabel: string;
  deliveryStatus: string; deliveryLabel: string; checkoutUrl: string | null;
  pickupPoint: { name: string; address: string } | null; createdAt: string; paidAt: string | null; deliveredAt: string | null;
  foundersNumber: number | null;
}

const PAGINA = "/kit-founders/pedido/";
const INTERVALO_MS = 8000;
const LIMITE_MS = 180000;

function money(cents: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}

function dateTime(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}

export function KitFoundersOrders() {
  const params = useSearchParams();
  const highlight = (params.get("codigo") ?? "").toUpperCase();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [loggedOut, setLoggedOut] = useState(false);
  const [error, setError] = useState("");
  const [startedAt] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      const response = await apiFetch("/api/orders/mine", { cache: "no-store" });
      if (response.status === 401) { setLoggedOut(true); return; }
      if (!response.ok) throw new Error("Não foi possível carregar seus pedidos agora.");
      const result = await response.json() as { orders: Order[] };
      setOrders(result.orders); setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível carregar seus pedidos agora.");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const current = orders?.find((order) => order.code === highlight) ?? null;
  const waiting = current?.paymentStatus === "PENDING";

  // Compra medida aqui, e só aqui: é nesta página que o Mercado Pago devolve a pessoa, e
  // é a consulta acima que confirma o pagamento (o retorno do checkout sozinho não prova
  // nada — o webhook é que marca PAID). Dispara quando o pedido destacado aparece pago.
  // Contagem dupla não é problema: trackCompra guarda o código do pedido no localStorage
  // e ignora a segunda chamada, o que importa porque esta tela recarrega a cada 8 s.
  // Sem ID de medição no build, trackCompra não faz nada — nenhum script externo entra.
  useEffect(() => {
    if (!current || current.paymentStatus !== "PAID") return;
    trackCompra({
      value: current.totalCents / 100,
      transactionId: current.code,
      items: current.items.map((item) => ({ item_id: item.name, item_name: item.name, quantity: item.quantity })),
    });
  }, [current]);

  useEffect(() => {
    if (!waiting || Date.now() - startedAt > LIMITE_MS) return;
    const timer = window.setTimeout(() => void load(), INTERVALO_MS);
    return () => window.clearTimeout(timer);
  }, [waiting, orders, load, startedAt]);

  if (loggedOut) {
    return <div className="kf-login">
      <p>Entre na sua conta para ver seus pedidos.</p>
      <div className="kf-actions"><a className="button button-orange" href="/login/" onClick={() => lembrarDepoisDoLogin(`${PAGINA}${highlight ? `?codigo=${encodeURIComponent(highlight)}` : ""}`)}>Entrar</a></div>
    </div>;
  }
  if (error && !orders) return <p className="kf-alert" role="alert">{error} <button type="button" className="kf-link" onClick={() => void load()}>Tentar de novo</button></p>;
  if (!orders) return <p className="kf-loading" aria-busy="true">Carregando seus pedidos…</p>;

  return <>
    {current && <p className={`kf-result ${current.paymentStatus === "PAID" ? "kf-result-ok" : current.paymentStatus === "PENDING" ? "" : "kf-result-bad"}`} role="status" aria-live="polite">
      {current.paymentStatus === "PAID" ? `Pagamento confirmado. Seu pedido ${current.code} está garantido${current.foundersNumber ? `: você é o Nº ${String(current.foundersNumber).padStart(4, "0")}` : ""}.`
        : current.paymentStatus === "PENDING" ? (Date.now() - startedAt > LIMITE_MS
          ? `Ainda não recebemos a confirmação do pedido ${current.code}. Se você já pagou, ela chega em alguns minutos: atualize a página.`
          : `Esperando a confirmação do pagamento do pedido ${current.code}…`)
          : `O pagamento do pedido ${current.code} não foi aprovado. Você pode fazer um novo pedido na página do kit.`}
    </p>}

    {orders.length === 0 ? <p className="kf-notice">Você ainda não fez nenhum pedido. <a href="/kit-founders/">Ver o Kit Founders</a></p>
      : <ul className="kf-orders">{orders.map((order) => (
        <li key={order.code} className={order.code === highlight ? "kf-order-active" : ""}>
          <div className="kf-order-head"><strong>{order.code}{order.foundersNumber ? <span className="kf-number"> · Nº {String(order.foundersNumber).padStart(4, "0")}</span> : null}</strong><span className={`kf-badge kf-badge-${order.paymentStatus.toLowerCase()}`}>{order.paymentLabel}</span></div>
          <p>{order.items.map((item) => item.name).join(", ")} · {money(order.totalCents)}{order.couponCode ? ` (cupom ${order.couponCode})` : ""}</p>
          {order.pickupPoint && <p>Retirada: {order.pickupPoint.name} · {order.pickupPoint.address}</p>}
          <p className="kf-muted">Pedido em {dateTime(order.createdAt)}{order.paymentStatus === "PAID" ? ` · Entrega: ${order.deliveryLabel}` : ""}</p>
          {order.checkoutUrl && <a className="button button-orange" href={order.checkoutUrl}>Pagar agora</a>}
        </li>
      ))}</ul>}
  </>;
}
