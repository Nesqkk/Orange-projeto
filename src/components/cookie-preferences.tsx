"use client";

import { useEffect, useState } from "react";
import { analyticsEnabled } from "@/lib/analytics";
import { CONSENT_EVENT, type ConsentChoice, clearMeasurementCookies, consentChoice, setConsent } from "@/lib/consent";

/** Controle da página /cookies: mostra a escolha atual e permite mudar a qualquer momento. */
export default function CookiePreferences() {
  const [choice, setChoice] = useState<ConsentChoice | null | "loading">("loading");

  useEffect(() => {
    const sync = () => setChoice(consentChoice());
    sync();
    window.addEventListener(CONSENT_EVENT, sync);
    return () => window.removeEventListener(CONSENT_EVENT, sync);
  }, []);

  if (!analyticsEnabled) {
    return (
      <p>
        Nenhuma ferramenta de medição está ativa nesta versão do site: não há Pixel da Meta nem Google
        Analytics carregados, então não há nada para permitir ou recusar aqui.
      </p>
    );
  }

  const label = choice === "granted"
    ? "Você permitiu a medição de visitas."
    : choice === "denied"
      ? "Você recusou a medição de visitas. Nenhum script de medição é carregado."
      : choice === null
        ? "Você ainda não respondeu ao aviso. Enquanto isso, a medição fica desligada."
        : "Carregando sua escolha…";

  return (
    <>
      <p role="status">{label}</p>
      {choice !== "loading" && (
        <div className="cookie-preferences-actions">
          <button
            type="button"
            className="cookie-consent-accept"
            onClick={() => setConsent("granted")}
            disabled={choice === "granted"}
          >
            Permitir medição
          </button>
          <button
            type="button"
            className="cookie-consent-decline"
            onClick={() => { setConsent("denied"); clearMeasurementCookies(); }}
            disabled={choice === "denied"}
          >
            Recusar medição
          </button>
        </div>
      )}
    </>
  );
}
