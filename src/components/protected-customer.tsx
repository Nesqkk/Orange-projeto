"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CustomerOperations } from "@/components/customer-operations";
import { apiFetch } from "@/lib/api";
import { pegarDepoisDoLogin } from "@/lib/depois-do-login";
import type { Identidade } from "@/lib/conta";

export function ProtectedCustomer() {
  const router = useRouter();
  const [customer, setCustomer] = useState<Identidade | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    apiFetch("/api/auth/me", { cache: "no-store" })
      .then(async (response) => {
        if (response.status === 401) {
          router.replace("/login");
          return;
        }
        if (!response.ok) throw new Error("Não foi possível verificar sua sessão.");
        const user = await response.json() as Identidade;
        if (!active) return;
        if (user.role === "ADMIN") {
          router.replace("/admin");
          return;
        }
        // O login com Google sempre termina aqui: se o cliente veio do checkout, volta para ele.
        const voltar = pegarDepoisDoLogin();
        if (voltar) {
          router.replace(voltar);
          return;
        }
        setCustomer(user);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Não foi possível verificar sua sessão.");
      });
    return () => { active = false; };
  }, [router]);

  if (error) return <p role="alert">{error}</p>;
  if (!customer) return <main aria-busy="true" />;
  // A identidade fica aqui porque "Minha conta" a atualiza (nome, WhatsApp, MFA) e o
  // cabeçalho precisa mostrar o valor novo na hora, sem recarregar a página.
  return <CustomerOperations identity={customer} onIdentity={setCustomer} />;
}
