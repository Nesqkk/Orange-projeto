"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AdminDashboard } from "@/components/admin-dashboard";
import { apiFetch } from "@/lib/api";

type Admin = { id: string; email: string; name: string | null; role: string; mfaEnabled: boolean; adminLevel?: string; permissions?: string[]; securityPending?: string[] };

/** O que muda o menu: nível, permissões e pendências de segurança. */
function accessKey(user: Admin) {
  return JSON.stringify([user.adminLevel, [...(user.permissions ?? [])].sort(), [...(user.securityPending ?? [])].sort(), user.mfaEnabled]);
}

export function ProtectedAdmin() {
  const router = useRouter();
  const [admin, setAdmin] = useState<Admin | null>(null);
  const [error, setError] = useState("");
  const [accessChanged, setAccessChanged] = useState(false);
  const current = useRef<string | null>(null);

  useEffect(() => {
    let active = true;

    async function load(first: boolean) {
      try {
        const response = await apiFetch("/api/auth/me", { cache: "no-store" });
        if (response.status === 401 || response.status === 403) {
          router.replace("/login");
          return;
        }
        if (!response.ok) throw new Error("Não foi possível verificar sua sessão.");
        const user = await response.json() as Admin;
        if (!active) return;
        if (user.role !== "ADMIN") {
          router.replace("/central-de-operacoes");
          return;
        }
        const key = accessKey(user);
        // O dono mudou o acesso desta conta: o menu acompanha sem precisar recarregar a página.
        if (current.current !== key) {
          if (!first) setAccessChanged(true);
          current.current = key;
          setAdmin(user);
        }
      } catch (cause) {
        if (active && first) setError(cause instanceof Error ? cause.message : "Não foi possível verificar sua sessão.");
      }
    }

    void load(true);
    const timer = setInterval(() => { if (!document.hidden) void load(false); }, 60000);
    const wake = () => { if (!document.hidden) void load(false); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
    };
  }, [router]);

  if (error) return <p role="alert">{error}</p>;
  if (!admin) return <main aria-busy="true" />;
  return <>
    {accessChanged && <div className="access-changed-toast" role="status">
      <span>Seu acesso ao painel foi atualizado pelo dono da conta.</span>
      <button type="button" onClick={() => setAccessChanged(false)}>Ok</button>
    </div>}
    {/* key: quando as pendências de segurança mudam, o painel recomeça na tela certa. */}
    <AdminDashboard key={(admin.securityPending ?? []).join(",")} adminId={admin.id} adminName={admin.name} adminEmail={admin.email} mfaEnabled={admin.mfaEnabled} adminLevel={admin.adminLevel} permissions={admin.permissions} securityPending={admin.securityPending} />
  </>;
}
