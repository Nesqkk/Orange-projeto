"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiFetch } from "@/lib/api";
import { lembrarDepoisDoLogin } from "@/lib/depois-do-login";

// Página de compra do Kit Founders: produto (preço, parcelas, foto) vem do painel; precisa de conta de cliente;
// retirada num ponto; cupom opcional; o pagamento abre no Mercado Pago.

interface Product {
  name: string; description: string | null; priceCents: number; maxInstallments: number;
  available: boolean; onSale: boolean; soldOut: boolean; stockLimit: number | null; sold: number; imageUrl: string | null;
}
interface PickupPoint {
  slug: string; name: string; kindLabel: string; address: string; neighborhood: string; city: string; todayHours: string; mapsUrl: string;
}
type Session = { role: "ADMIN" | "CUSTOMER"; name?: string | null } | null;
type Coupon = { code: string; percentOff: number };

const PAGINA = "/kit-founders/";

function money(cents: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}

async function errorMessage(response: Response, fallback: string) {
  const payload = await response.json().catch(() => null) as { message?: string } | null;
  return payload?.message ?? fallback;
}

export function KitFoundersCheckout() {
  const [product, setProduct] = useState<Product | null>(null);
  const [session, setSession] = useState<Session | undefined>(undefined);
  const [points, setPoints] = useState<PickupPoint[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [point, setPoint] = useState("");
  const [phone, setPhone] = useState("");
  const [couponInput, setCouponInput] = useState("");
  const [coupon, setCoupon] = useState<Coupon | null>(null);
  const [couponError, setCouponError] = useState("");
  const [checkingCoupon, setCheckingCoupon] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState("");

  useEffect(() => {
    let active = true;
    apiFetch("/api/products/kit-founders", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(await errorMessage(response, "Não foi possível carregar o kit agora."));
        const result = await response.json() as { product: Product };
        if (active) setProduct(result.product);
      })
      .catch((cause: unknown) => { if (active) setLoadError(cause instanceof Error ? cause.message : "Não foi possível carregar o kit agora."); });
    apiFetch("/api/auth/me", { cache: "no-store" })
      .then(async (response) => { const user = response.ok ? await response.json() as Session : null; if (active) setSession(user); })
      .catch(() => { if (active) setSession(null); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (session?.role !== "CUSTOMER") return;
    let active = true;
    apiFetch("/api/pickup-points", { cache: "no-store" })
      .then(async (response) => {
        const result = response.ok ? await response.json() as { points: PickupPoint[] } : { points: [] };
        if (!active) return;
        setPoints(result.points);
        if (result.points.length === 1) setPoint(result.points[0].slug);
      })
      .catch(() => { if (active) setPoints([]); });
    return () => { active = false; };
  }, [session]);

  async function applyCoupon() {
    const code = couponInput.trim();
    if (!code) return;
    setCheckingCoupon(true); setCouponError(""); setCoupon(null);
    try {
      const response = await apiFetch("/api/coupons/validate", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }),
      });
      const result = await response.json().catch(() => null) as { valid?: boolean; code?: string; percentOff?: number; message?: string } | null;
      if (!response.ok || !result?.valid || !result.code || !result.percentOff) throw new Error(result?.message ?? "Cupom não encontrado. Confira se digitou certo.");
      setCoupon({ code: result.code, percentOff: result.percentOff });
    } catch (cause) {
      setCouponError(cause instanceof Error ? cause.message : "Não foi possível conferir o cupom.");
    } finally { setCheckingCoupon(false); }
  }

  async function pay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!point) { setPayError("Escolha o ponto onde você vai retirar o kit."); return; }
    setPaying(true); setPayError("");
    try {
      const response = await apiFetch("/api/checkout", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product: "kit-founders", pickupPoint: point, couponCode: coupon?.code ?? "", phone: phone.trim() }),
      });
      if (!response.ok) throw new Error(await errorMessage(response, "Não foi possível abrir o pagamento agora. Tente de novo em instantes."));
      const result = await response.json() as { checkoutUrl: string };
      window.location.assign(result.checkoutUrl);
    } catch (cause) {
      setPayError(cause instanceof Error ? cause.message : "Não foi possível abrir o pagamento agora.");
      setPaying(false);
    }
  }

  if (loadError) return <p className="kf-alert" role="alert">{loadError}</p>;
  if (!product || session === undefined) return <p className="kf-loading" aria-busy="true">Carregando o kit…</p>;

  const discount = coupon ? Math.round(product.priceCents * coupon.percentOff / 100) : 0;
  const total = product.priceCents - discount;
  const installment = product.maxInstallments > 1 ? `ou até ${product.maxInstallments}x de ${money(Math.ceil(total / product.maxInstallments))}` : "à vista";
  const left = product.stockLimit === null ? null : Math.max(0, product.stockLimit - product.sold);

  return (
    <div className="kf-layout">
      <figure className="kf-photo">
        {product.imageUrl
          ? <img src={product.imageUrl} alt={product.name} width={720} height={720} />
          : <div className="kf-photo-empty" aria-hidden="true">KF</div>}
      </figure>

      <div className="kf-buy" role="region" aria-labelledby="kf-title">
        <h2 id="kf-title">{product.name}</h2>
        {product.description && <p className="kf-description">{product.description}</p>}
        <p className="kf-price"><strong>{money(total)}</strong>{discount > 0 && <s>{money(product.priceCents)}</s>}<span>{installment}</span></p>
        {left !== null && product.onSale && <p className="kf-stock">{left > 0 ? `Restam ${left} de ${product.stockLimit}.` : "Esgotado."}</p>}

        {!product.onSale ? <p className="kf-notice">A pré-venda ainda não abriu. Crie sua conta para ser avisado quando abrir.</p>
          : product.soldOut ? <p className="kf-notice">Esgotado. Todas as unidades foram vendidas ou estão aguardando pagamento; se alguém não pagar em 30 minutos, a unidade volta.</p>
            : session === null ? <div className="kf-login">
              <p>Para comprar, entre na sua conta. Depois de entrar, você volta para esta página.</p>
              <div className="kf-actions">
                <a className="button button-orange" href="/login/" onClick={() => lembrarDepoisDoLogin(PAGINA)}>Entrar</a>
                <a className="button button-outline" href="/cadastro/" onClick={() => lembrarDepoisDoLogin(PAGINA)}>Criar conta</a>
              </div>
            </div>
              : session.role === "ADMIN" ? <p className="kf-notice">Você está com uma conta da equipe. Para comprar, saia e entre com uma conta de cliente.</p>
                : <form className="kf-form" onSubmit={pay}>
                  <fieldset>
                    <legend>Onde você vai retirar</legend>
                    {points === null ? <p className="kf-muted">Carregando os pontos de retirada…</p>
                      : points.length === 0 ? <p className="kf-notice">Ainda não há pontos de retirada abertos. Volte em breve.</p>
                        : <div className="kf-points">{points.map((item) => (
                          <label key={item.slug} className={`kf-point ${point === item.slug ? "kf-point-active" : ""}`}>
                            <input type="radio" name="ponto" value={item.slug} checked={point === item.slug} onChange={() => setPoint(item.slug)} />
                            <span><strong>{item.name}</strong><small>{item.address} · {item.neighborhood}, {item.city}</small><small>{item.kindLabel} · Hoje: {item.todayHours}</small></span>
                          </label>
                        ))}</div>}
                  </fieldset>

                  <label className="kf-field">
                    <span>Telefone (opcional, para avisarmos quando o kit chegar)</span>
                    <input type="tel" inputMode="tel" autoComplete="tel" placeholder="(61) 99999-9999" value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={30} />
                  </label>

                  <div className="kf-field">
                    <label htmlFor="kf-coupon">Cupom (opcional)</label>
                    <div className="kf-coupon">
                      <input id="kf-coupon" value={couponInput} onChange={(event) => { setCouponInput(event.target.value.toUpperCase()); setCoupon(null); setCouponError(""); }} maxLength={40} autoComplete="off" />
                      <button type="button" className="button button-outline" onClick={() => void applyCoupon()} disabled={checkingCoupon || !couponInput.trim()}>{checkingCoupon ? "Conferindo…" : "Aplicar"}</button>
                    </div>
                    {coupon && <small className="kf-ok" role="status">Cupom {coupon.code}: {coupon.percentOff}% de desconto ({money(discount)}).</small>}
                    {couponError && <small className="kf-error" role="alert">{couponError}</small>}
                  </div>

                  {payError && <p className="kf-alert" role="alert">{payError}</p>}
                  <button type="submit" className="button button-orange kf-pay" disabled={paying || !points?.length}>{paying ? "Abrindo o pagamento…" : `Pagar ${money(total)} no Mercado Pago`}</button>
                  <p className="kf-muted">Pix ou cartão, no site do Mercado Pago. Depois do pagamento você volta para cá e vê o pedido em <a href="/kit-founders/pedido/">Meus pedidos</a>.</p>
                </form>}
      </div>
    </div>
  );
}
