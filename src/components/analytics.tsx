"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { CADASTRO_EVENT, GA_ID, META_PIXEL_ID, analyticsEnabled, initAnalytics, isSensitivePath, trackCadastro, trackPageView } from "@/lib/analytics";
import { captureLeadSource } from "@/lib/lead-source";
import { CONSENT_EVENT, consentGranted } from "@/lib/consent";

// Carrega Meta Pixel e GA4 só quando há ID no build **e** consentimento explícito da
// pessoa (ver src/lib/consent.ts e o aviso em src/components/cookie-consent.tsx).
// Sem aceite, nenhum script externo entra na página e nenhum evento é enviado.
// Com aceite, os scripts entram em lazyOnload (depois do load, em tempo ocioso) para
// não competir com o conteúdo no celular; os eventos disparados antes ficam na fila
// do fbq/gtag.
export function Analytics() {
  const pathname = usePathname();
  const [allowed, setAllowed] = useState(false);
  // Páginas que recebem um token de uso único na URL (redefinir senha, confirmar e trocar e-mail) ficam sem Pixel
  // e sem GA: o endereço inteiro iria para o Google e para a Meta, e o token vale como senha até ser usado.
  const sensitive = isSensitivePath(pathname ?? "");

  // A escolha vive no localStorage: só pode ser lida depois da hidratação.
  useEffect(() => {
    const sync = () => setAllowed(consentGranted());
    sync();
    window.addEventListener(CONSENT_EVENT, sync);
    // Aceite feito em outra aba do site.
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CONSENT_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  useEffect(() => {
    // Origem do lead (UTM e site de origem): dado de primeira parte, fica no aparelho
    // e só viaja junto do cadastro que a pessoa escolhe fazer. Descrito em /cookies.
    captureLeadSource();
  }, []);

  useEffect(() => {
    if (!allowed || sensitive) return;
    initAnalytics();
    // Telas que não importam a lib avisam o cadastro com uma linha:
    // window.dispatchEvent(new CustomEvent("orange:cadastro", { detail: { method: "email" } }))
    const onCadastro = (event: Event) => trackCadastro((event as CustomEvent<{ method?: string } | null>).detail ?? {});
    window.addEventListener(CADASTRO_EVENT, onCadastro);
    return () => window.removeEventListener(CADASTRO_EVENT, onCadastro);
  }, [allowed, sensitive]);

  useEffect(() => {
    if (!allowed) return;
    trackPageView();
  }, [allowed, pathname]);

  if (!analyticsEnabled || !allowed || sensitive) return null;

  return (
    <>
      {GA_ID ? (
        <Script id="ga4" src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`} strategy="lazyOnload" />
      ) : null}
      {META_PIXEL_ID ? (
        <Script id="meta-pixel" src="https://connect.facebook.net/en_US/fbevents.js" strategy="lazyOnload" />
      ) : null}
    </>
  );
}
