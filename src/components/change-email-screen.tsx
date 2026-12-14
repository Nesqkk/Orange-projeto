"use client";

import { useSearchParams } from "next/navigation";
import { EmailChange } from "@/components/email-change";

export function ChangeEmailScreen() {
  const searchParams = useSearchParams();
  return <EmailChange token={searchParams.get("token") ?? ""} />;
}
