import type { Metadata } from "next";
import { Suspense } from "react";
import { ResetPasswordScreen } from "@/components/reset-password-screen";

// O token de redefinição chega na URL: esta página nunca deve ser indexada
// nem guardada em cache ou arquivo público.
export const metadata: Metadata = {
  title: "Redefinir senha",
  robots: { index: false, follow: false, nocache: true, noarchive: true },
};

export default function ResetPasswordPage() {
  return <Suspense fallback={<main aria-busy="true" />}><ResetPasswordScreen /></Suspense>;
}
