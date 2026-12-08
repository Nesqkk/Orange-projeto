import type { Metadata } from "next";
import { AccountForm } from "@/components/account-form";

export const metadata: Metadata = {
  title: "Recuperar acesso",
  robots: { index: false, follow: false, nocache: true },
};

export default function ForgotPasswordPage() {
  return <AccountForm mode="forgot" />;
}
