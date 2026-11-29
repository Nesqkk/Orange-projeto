import type { Metadata } from "next";
import SiteInfoPage from "@/components/site-info-page";
import { KitFoundersCheckout } from "@/components/kit-founders-checkout";

export const metadata: Metadata = {
  title: "Kit Founders | Beba Orange",
  description: "Pré-venda do Kit Founders da Orange: edição numerada para os primeiros apoiadores, com retirada em um ponto da Orange.",
  alternates: { canonical: "/kit-founders" },
};

export default function KitFoundersPage() {
  return (
    <SiteInfoPage eyebrow="PRÉ-VENDA · FOUNDERS EDITION" title="Kit Founders." intro="Edição numerada para os primeiros apoiadores da Orange. Você paga agora e retira num dos pontos da Orange.">
      <KitFoundersCheckout />
    </SiteInfoPage>
  );
}
