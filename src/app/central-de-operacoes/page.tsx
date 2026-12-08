import type { Metadata } from "next";
import { ProtectedCustomer } from "@/components/protected-customer";

export const metadata: Metadata = { title: "Central de operações", robots: { index: false, follow: false, nocache: true } };

export default function CustomerOperationsPage() {
  return <ProtectedCustomer />;
}
