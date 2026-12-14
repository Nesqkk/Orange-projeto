import type { Metadata } from "next";
import { Suspense } from "react";
import { ChangeEmailScreen } from "@/components/change-email-screen";

export const metadata: Metadata = { title: "Trocar e-mail", robots: { index: false, follow: false, nocache: true } };

export default function ChangeEmailPage() {
  return <Suspense fallback={<main aria-busy="true" />}><ChangeEmailScreen /></Suspense>;
}
