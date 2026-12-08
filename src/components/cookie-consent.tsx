"use client";

import { useEffect, useState } from "react";
import { analyticsEnabled } from "@/lib/analytics";
import { CONSENT_EVENT, clearMeasurementCookies, consentChoice, setConsent } from "@/lib/consent";

/**
 * Aviso de cookies com escolha real.
 *
 * Os cookies de conta (sessão, MFA, OAuth) são estritamente necessários e não
 * dependem de permissão. O que este aviso controla é a **medição**: o Pixel da
 * Meta e o GA4 só são carregados depois de "Aceitar" (ver src/lib/consent.ts e
 * src/components/analytics.tsx). Recusar não limita nada no site.
 *
 * Só aparece quando o build tem algum ID de medição configurado: sem Pixel nem
 * GA4, não há nada a consentir e o aviso seria ruído.
 */
export default function CookieConsent() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!analyticsEnabled) return;
    const sync = () => setVisible(consentChoice() === null);
    sync();
    window.addEventListener(CONSENT_EVENT, sync);
    return () => window.removeEventListener(CONSENT_EVENT, sync);
  }, []);

  function accept() {
    setConsent("granted");
    setVisible(false);
  }

  function decline() {
    setConsent("denied");
    // Se algum cookie de medição já existia (visita anterior, outra aba), sai agora.
    clearMeasurementCookies();
    setVisible(false);
  }

  if (!visible) return null;

  // Região, não diálogo: o aviso não prende o foco nem bloqueia a leitura da
  // página, então anunciá-lo como dialog enganaria o leitor de tela.
  return (
    <div className="cookie-consent" role="region" aria-labelledby="cookie-consent-title">
      <div className="cookie-consent-text">
        <strong id="cookie-consent-title">Pode medir sua visita?</strong>
        <p>
          Usamos cookies necessários para manter seu login — esses não dá para desligar. Queremos usar
          também o Pixel da Meta e o Google Analytics para saber quais campanhas trazem gente nova.
          Eles só entram se você aceitar, e recusar não muda nada no site. Detalhes na{" "}
          <a href="/cookies">Política de Cookies</a>.
        </p>
      </div>
      <div className="cookie-consent-actions">
        <button type="button" className="cookie-consent-decline" onClick={decline}>
          Recusar
        </button>
        <button type="button" className="cookie-consent-accept" onClick={accept}>
          Aceitar
        </button>
      </div>
    </div>
  );
}
