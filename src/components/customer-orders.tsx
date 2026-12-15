"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Package, RotateCcw } from "lucide-react";
import styles from "@/app/central-de-operacoes/portal.module.css";
import { apiFetch } from "@/lib/api";
import { readError } from "@/lib/support";
import { formatarData, formatarReais, proximoPasso, tomDaEntrega, tomDoPagamento, type Pedido } from "@/lib/conta";

/**
 * "Meus pedidos": lê `GET /api/orders/mine` (os 20 últimos).
 *
 * A API só devolve `checkoutUrl` enquanto o link do Mercado Pago ainda vale, então
 * o botão "Pagar agora" aparece só quando dá para pagar de verdade.
 */
export function CustomerOrders() {
  const [orders, setOrders] = useState<Pedido[] | null>(null);
  const [error, setError] = useState("");
  const [recarga, setRecarga] = useState(0);

  useEffect(() => {
    let ativo = true;
    setError("");
    apiFetch("/api/orders/mine", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(await readError(response, "Não foi possível carregar seus pedidos."));
        const data = await response.json() as { orders?: Pedido[] };
        if (ativo) setOrders(data.orders ?? []);
      })
      .catch((cause: unknown) => {
        if (!ativo) return;
        setOrders([]);
        setError(cause instanceof Error ? cause.message : "Não foi possível carregar seus pedidos.");
      });
    return () => { ativo = false; };
  }, [recarga]);

  return (
    <section className={styles.panel} aria-label="Meus pedidos">
      <div className={styles.panelHeader}>
        <div>
          <h2>{orders === null ? "Buscando seus pedidos…"
            : orders.length === 0 ? "Seus pedidos"
              : `${orders.length} ${orders.length === 1 ? "pedido" : "pedidos"}`}</h2>
          {orders !== null && orders.length > 1 && <p>Do mais novo para o mais antigo.</p>}
        </div>
        <button type="button" className={styles.textButton} onClick={() => setRecarga((valor) => valor + 1)}>
          <RotateCcw size={13} aria-hidden="true" /> Atualizar
        </button>
      </div>

      <div className={styles.detail}>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {orders === null ? <div className={styles.empty}><span>Carregando…</span></div>
          : orders.length === 0 && !error ? <div className={styles.empty}>
            <Package size={26} aria-hidden="true" />
            <strong>Nenhum pedido ainda</strong>
            <span>Quando a Orange abrir as vendas, seus pedidos aparecem aqui com o status do pagamento e da retirada.</span>
            <a className={styles.primaryLink} href="/#linha">Ver a linha Orange <ArrowRight size={15} aria-hidden="true" /></a>
          </div>
            : <ul className={styles.orderList}>
              {orders.map((order) => (
                <li className={styles.orderCard} key={order.id}>
                  <div className={styles.orderTop}>
                    <div>
                      <p className={styles.protocol}>Pedido <strong>{order.code}</strong></p>
                      <small className={styles.ticketDate}>
                        {formatarData(order.createdAt) || "sem data"}
                        {/* typeof, e não `!== null`: uma API mais antiga simplesmente não manda
                            este campo, e aí `undefined !== null` imprimiria "Founders nº undefined". */}
                        {typeof order.foundersNumber === "number" ? ` · Founders nº ${order.foundersNumber}` : ""}
                      </small>
                    </div>
                    <div className={styles.orderTags}>
                      <span className={styles.status} data-status={tomDoPagamento(order.paymentStatus)}>{order.paymentLabel}</span>
                      <span className={styles.status} data-status={tomDaEntrega(order.deliveryStatus)}>{order.deliveryLabel}</span>
                    </div>
                  </div>

                  {proximoPasso(order) && <p className={styles.orderNext}>{proximoPasso(order)}</p>}

                  <ul className={styles.orderItems}>
                    {order.items.map((item, index) => (
                      <li key={`${order.id}-${item.sku ?? index}`}>
                        <span>{item.quantity > 1 ? `${item.quantity}× ` : ""}{item.name}</span>
                        <span>{formatarReais(item.totalCents)}</span>
                      </li>
                    ))}
                  </ul>

                  <dl className={styles.orderTotals}>
                    {order.discountCents > 0 && <>
                      <dt>Desconto{order.couponCode ? ` · ${order.couponCode}` : ""}</dt>
                      <dd>-{formatarReais(order.discountCents)}</dd>
                    </>}
                    <dt>Total</dt>
                    <dd><strong>{formatarReais(order.totalCents)}</strong></dd>
                  </dl>

                  {order.pickupPoint && <p className={styles.orderPickup}>
                    Retirada em <strong>{order.pickupPoint.name}</strong>
                    <small>{order.pickupPoint.address}</small>
                  </p>}

                  {order.paidAt && <p className={styles.ticketDate}>Pago em {formatarData(order.paidAt)}</p>}
                  {order.deliveredAt && <p className={styles.ticketDate}>Entregue em {formatarData(order.deliveredAt)}</p>}

                  {order.checkoutUrl && <a className={styles.primaryButton} href={order.checkoutUrl} rel="noopener">
                    Pagar agora <ArrowRight size={15} aria-hidden="true" />
                  </a>}
                  {!order.checkoutUrl && order.paymentStatus === "PENDING" && <p className={styles.notice}>
                    O link de pagamento expirou. Abra um chamado no atendimento e a equipe gera outro.
                  </p>}
                </li>
              ))}
            </ul>}
      </div>
    </section>
  );
}
