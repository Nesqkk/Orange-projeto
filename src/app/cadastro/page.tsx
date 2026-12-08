import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountForm } from "@/components/account-form";
import PlanoEscolhido from "@/components/plano-escolhido";

export const metadata: Metadata = {
  title: "Criar conta",
  robots: { index: false, follow: false },
};

export default function RegisterPage() {
  return (
    <AccountForm
      mode="register"
      // Lê ?plano= da URL: precisa de Suspense porque o site é export estático.
      banner={<Suspense fallback={null}><PlanoEscolhido /></Suspense>}
    />
  );
}
