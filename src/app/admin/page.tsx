import type { Metadata } from "next";
import { ProtectedAdmin } from "@/components/protected-admin";

export const metadata: Metadata = { title: "Painel administrativo", robots: { index: false, follow: false, nocache: true } };

export default function AdminPage() {
  return <ProtectedAdmin />;
}
