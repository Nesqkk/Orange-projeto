"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Check, CircleHelp, ExternalLink, ImagePlus, Package, RefreshCw, Trash2, TriangleAlert, X } from "lucide-react";
import { apiFetch } from "@/lib/api";

// Produto da loja (Kit Founders): preço, parcelas, à venda, limite, texto e imagem.
// Rotas /api/admin/products/kit-founders, permissão products.manage.

interface Product {
  sku: string; slug: string; name: string; description: string | null; priceCents: number; maxInstallments: number;
  available: boolean; onSale: boolean; soldOut: boolean; stockLimit: number | null; sold: number; reserved: number;
  imageUrl: string | null; updatedAt: string | null; paymentReady: boolean; webhookReady: boolean;
}

interface Draft { name: string; description: string; price: string; maxInstallments: string; stockLimit: string; onSale: boolean }

const SLUG = "kit-founders";
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const IMAGE_MAX_BYTES = 3 * 1024 * 1024;

async function errorMessage(response: Response) {
  const payload = await response.json().catch(() => null) as { message?: string } | null;
  return payload?.message ?? `Não foi possível concluir (erro ${response.status}).`;
}

function money(cents: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}

/** "189", "189,9", "1.189,90" ou "189.90" -> centavos; null se não for um valor. */
function parsePrice(value: string): number | null {
  const clean = value.replace(/[R$\s]/g, "");
  if (!/^\d{1,3}(\.?\d{3})*(,\d{1,2})?$|^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const normalized = clean.includes(",") ? clean.replace(/\./g, "").replace(",", ".") : clean;
  const cents = Math.round(Number(normalized) * 100);
  return Number.isFinite(cents) ? cents : null;
}

function toDraft(product: Product): Draft {
  return {
    name: product.name, description: product.description ?? "",
    price: (product.priceCents / 100).toFixed(2).replace(".", ","),
    maxInstallments: String(product.maxInstallments), stockLimit: product.stockLimit === null ? "" : String(product.stockLimit),
    onSale: product.onSale,
  };
}

export function AdminProducts() {
  const [product, setProduct] = useState<Product | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [formError, setFormError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await apiFetch(`/api/admin/products/${SLUG}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json() as { product: Product };
      setProduct(result.product); setDraft(toDraft(result.product));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível abrir o produto.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => current ? { ...current, [key]: value } : current);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const priceCents = parsePrice(draft.price);
    if (priceCents === null || priceCents < 100) { setFormError("Confira o preço: use um valor como 189,00."); return; }
    const stockLimit = draft.stockLimit.trim() === "" ? null : Number(draft.stockLimit);
    if (stockLimit !== null && (!Number.isInteger(stockLimit) || stockLimit < 1)) { setFormError("O limite precisa ser um número inteiro a partir de 1, ou vazio."); return; }
    setSaving(true); setFormError(""); setError(""); setNotice("");
    try {
      const response = await apiFetch(`/api/admin/products/${SLUG}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: draft.name.trim(), description: draft.description.trim(), priceCents,
          maxInstallments: Number(draft.maxInstallments), stockLimit, active: draft.onSale,
        }),
      });
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json() as { product: Product; message: string };
      setProduct(result.product); setDraft(toDraft(result.product)); setNotice(result.message);
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : "Não foi possível salvar.");
    } finally { setSaving(false); }
  }

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) { setError("Use uma imagem JPEG, PNG ou WebP."); return; }
    if (file.size > IMAGE_MAX_BYTES) { setError("A imagem pode ter no máximo 3 MB."); return; }
    setUploading(true); setError(""); setNotice("");
    try {
      const response = await apiFetch(`/api/admin/products/${SLUG}/image`, { method: "POST", headers: { "Content-Type": file.type }, body: file });
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json() as { product: Product; message: string };
      setProduct(result.product); setNotice(result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível enviar a imagem.");
    } finally { setUploading(false); }
  }

  async function removeImage() {
    setUploading(true); setError(""); setNotice("");
    try {
      const response = await apiFetch(`/api/admin/products/${SLUG}/image`, { method: "DELETE" });
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json() as { product: Product; message: string };
      setProduct(result.product); setNotice(result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível remover a imagem.");
    } finally { setUploading(false); }
  }

  const price = draft ? parsePrice(draft.price) : null;
  const installments = draft ? Number(draft.maxInstallments) : 1;

  return <>
    {(error || notice) && <div className={`notice-bar ${error ? "operation-error" : ""}`} role={error ? "alert" : "status"}>
      {error ? <CircleHelp size={16} /> : <Check size={16} />}<span>{error || notice}</span>
      <button type="button" className="icon-button" aria-label="Fechar aviso" onClick={() => { setError(""); setNotice(""); }}><X size={16} /></button>
    </div>}

    {product && (!product.paymentReady || !product.webhookReady) && <div className="notice-bar operation-error" role="status">
      <TriangleAlert size={16} />
      <span>{!product.paymentReady
        ? "O pagamento ainda não está configurado no servidor (falta MERCADOPAGO_ACCESS_TOKEN). Mesmo à venda, o botão de comprar avisa que o pagamento não está disponível."
        : "Falta MERCADOPAGO_WEBHOOK_SECRET no servidor: o pagamento abre, mas o pedido não muda para pago sozinho."}</span>
    </div>}

    {!product || !draft ? <section className="content-panel">
      <div className="operation-empty customer-empty">{loading ? <RefreshCw size={21} /> : <Package size={23} />}
        <strong>{loading ? "Carregando o produto" : "Não foi possível abrir o produto"}</strong>
        <span>{loading ? "Buscando preço, imagem e vendas." : error || "Confira a conexão e tente atualizar."}</span>
        {!loading && <button type="button" className="secondary-button" onClick={() => void load()}><RefreshCw size={15} /> Tentar de novo</button>}
      </div>
    </section> : <>
      <section className="content-panel">
        <div className="panel-heading">
          <div><p className="panel-kicker">PRÉ-VENDA</p><h2>{product.name}</h2></div>
          <span className="quiet-count">{product.sold} VENDIDOS{product.stockLimit !== null ? ` DE ${product.stockLimit}` : ""}{product.reserved ? ` · ${product.reserved} AGUARDANDO PAGAMENTO` : ""}</span>
        </div>
        <p className="modal-copy">
          {product.available ? "À venda agora na página do Kit Founders." : product.soldOut ? "Esgotado: todas as unidades foram vendidas ou estão aguardando pagamento." : "Fora de venda: a página mostra o kit, mas o botão de comprar fica desligado."}
          {" "}Pedido aguardando pagamento segura a unidade por 30 minutos.
        </p>
        <a className="secondary-button compact-button" href="/kit-founders/" target="_blank" rel="noreferrer"><ExternalLink size={15} /> Ver a página</a>
      </section>

      <section className="content-panel">
        <div className="panel-heading"><div><p className="panel-kicker">IMAGEM</p><h2>Foto do kit</h2></div></div>
        <div className="product-image-editor">
          {product.imageUrl
            ? <img className="product-image-preview" src={product.imageUrl} alt={`Foto atual do ${product.name}`} />
            : <div className="product-image-preview product-image-empty"><ImagePlus size={28} /><span>Sem foto</span></div>}
          <div>
            <p className="modal-copy">JPEG, PNG ou WebP, até 3 MB, de 200 a 6.000 pixels. A foto fica guardada no banco: um deploy novo não apaga.</p>
            <input ref={fileInput} type="file" accept={IMAGE_TYPES.join(",")} hidden onChange={(event) => void upload(event)} />
            <div className="modal-actions">
              <button type="button" className="primary-button" onClick={() => fileInput.current?.click()} disabled={uploading}><ImagePlus size={16} /> {uploading ? "Enviando…" : product.imageUrl ? "Trocar foto" : "Enviar foto"}</button>
              {product.imageUrl && <button type="button" className="secondary-button" onClick={() => void removeImage()} disabled={uploading}><Trash2 size={15} /> Remover</button>}
            </div>
          </div>
        </div>
      </section>

      <section className="content-panel">
        <div className="panel-heading"><div><p className="panel-kicker">VENDA</p><h2>Preço e disponibilidade</h2></div></div>
        <form className="modal-form" onSubmit={save}>
          <div className="field"><label htmlFor="product-name">Nome</label><input id="product-name" value={draft.name} onChange={(event) => set("name", event.target.value)} maxLength={120} required /></div>
          <div className="field"><label htmlFor="product-description">Descrição (aparece na página)</label><textarea id="product-description" rows={4} value={draft.description} onChange={(event) => set("description", event.target.value)} maxLength={2000} /></div>
          <div className="form-row">
            <div className="field">
              <label htmlFor="product-price">Preço (R$)</label>
              <input id="product-price" inputMode="decimal" value={draft.price} onChange={(event) => set("price", event.target.value)} required />
              <small className="field-hint">{price !== null && price >= 100 ? (installments > 1 ? `Até ${installments}x de ${money(Math.ceil(price / installments))}` : `À vista: ${money(price)}`) : "Use um valor como 189,00."}</small>
            </div>
            <div className="field">
              <label htmlFor="product-installments">Parcelas (máximo)</label>
              <select id="product-installments" value={draft.maxInstallments} onChange={(event) => set("maxInstallments", event.target.value)}>
                {Array.from({ length: 12 }, (_, index) => index + 1).map((count) => <option key={count} value={count}>{count === 1 ? "Só à vista" : `Até ${count}x`}</option>)}
              </select>
              <small className="field-hint">Sem juros só se a conta do Mercado Pago estiver configurada para absorver os juros; sem isso, o Mercado Pago cobra os juros do cliente.</small>
            </div>
          </div>
          <div className="field">
            <label htmlFor="product-limit">Limite de unidades</label>
            <input id="product-limit" type="number" min={1} value={draft.stockLimit} onChange={(event) => set("stockLimit", event.target.value)} placeholder="Em branco = sem limite" />
          </div>
          <label className="form-footnote"><input type="checkbox" checked={draft.onSale} onChange={(event) => set("onSale", event.target.checked)} /> À venda (liga o botão de comprar na página)</label>
          {formError && <p className="customer-form-error" role="alert">{formError}</p>}
          <div className="modal-actions">
            <button className="secondary-button" type="button" onClick={() => { setDraft(toDraft(product)); setFormError(""); }} disabled={saving}>Desfazer</button>
            <button className="primary-button" type="submit" disabled={saving}>{saving ? "Salvando…" : <><Check size={16} /> Salvar</>}</button>
          </div>
        </form>
      </section>
    </>}
  </>;
}
