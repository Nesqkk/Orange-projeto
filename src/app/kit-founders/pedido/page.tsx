import { Suspense } from "react";
import type { Metadata } from "next";
import SiteInfoPage from "@/components/site-info-page";
import { KitFoundersOrders } from "@/components/kit-founders-orders";

export const metadata: Metadata = { title: "Meus pedidos", robots: { index: false, follow: false, nocache: true } };

export default function KitFoundersOrdersPage() {
  return (
    <SiteInfoPage eyebrow="KIT FOUNDERS" title="Meus pedidos." intro="O status do pagamento e da retirada de cada pedido.">
      <Suspense fallback={<p className="kf-loading" aria-busy="true">Carregando seus pedidos…</p>}>
        <KitFoundersOrders />
      </Suspense>
    </SiteInfoPage>
  );
}
