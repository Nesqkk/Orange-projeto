"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { Check } from "lucide-react";
import styles from "@/app/login/login.module.css";
import { guardarPlanoEscolhido, planoPorSlug } from "@/lib/planos";

/**
 * Aviso no cadastro com o plano escolhido na home.
 *
 * A home manda para /cadastro?plano=<slug>. Antes o botão do plano abria o app de
 * e-mail — no celular isso costuma travar ou abrir o cliente errado, e a escolha
 * se perdia. Aqui a pessoa continua no site e vê que o plano veio junto.
 *
 * Slug ausente ou desconhecido não mostra nada: o cadastro segue normal.
 */
export default function PlanoEscolhido() {
  const plano = planoPorSlug(useSearchParams().get("plano"));

  // Guarda a escolha no aparelho para a área do cliente lembrar depois do cadastro.
  useEffect(() => { if (plano) guardarPlanoEscolhido(plano.slug); }, [plano]);

  if (!plano) return null;

  return (
    <div className={styles.planBanner} role="status">
      <span className={styles.planBannerIcon} aria-hidden="true"><Check size={14} /></span>
      <span>
        Plano escolhido: <strong>{plano.name}</strong> · {plano.amount} {plano.detail}
        <small>Crie sua conta para continuar. A assinatura só começa quando a Orange abrir as vendas.</small>
      </span>
    </div>
  );
}
