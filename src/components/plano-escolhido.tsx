"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Check, ChevronDown } from "lucide-react";
import styles from "@/app/login/login.module.css";
import { guardarPlanoEscolhido, planoPorSlug, planos } from "@/lib/planos";

/**
 * Resumo do plano escolhido, no alto do cadastro.
 *
 * A home manda para /cadastro?plano=<slug>. Antes o botão do plano abria o app de
 * e-mail — no celular isso costuma travar ou abrir o cliente errado, e a escolha
 * se perdia. Aqui a pessoa continua no site e vê que o plano veio junto.
 *
 * Mostra o que está incluído, e não só nome e preço: quem clicou num card da home
 * rolou para longe dele, e conferir o que vem no plano não deveria custar voltar e
 * perder o que já foi digitado. Por isso também dá para trocar de plano aqui mesmo.
 *
 * Slug ausente ou desconhecido não mostra nada: o cadastro segue normal.
 */
export default function PlanoEscolhido() {
  const daUrl = planoPorSlug(useSearchParams().get("plano"));
  // Começa pelo da URL e passa a seguir a escolha feita aqui, se houver.
  const [slug, setSlug] = useState<string | null>(null);
  const [trocando, setTrocando] = useState(false);
  const plano = planoPorSlug(slug) ?? daUrl;

  // Guarda a escolha no aparelho para a área do cliente lembrar depois do cadastro.
  useEffect(() => { if (plano) guardarPlanoEscolhido(plano.slug); }, [plano]);

  if (!plano) return null;

  const outros = planos.filter((item) => item.slug !== plano.slug);

  return (
    <section className={styles.planCard} aria-labelledby="plano-escolhido-nome">
      <div className={styles.planCardTop}>
        <span className={styles.planBannerIcon} aria-hidden="true"><Check size={14} /></span>
        <div className={styles.planCardNames}>
          <span className={styles.planCardKicker}>PLANO ESCOLHIDO</span>
          <strong id="plano-escolhido-nome">{plano.name}</strong>
          <span className={styles.planCardDesc}>{plano.description}</span>
        </div>
        <p className={styles.planCardPrice}>
          <strong>{plano.amount}</strong>
          <span>{plano.detail}</span>
        </p>
      </div>

      <ul className={styles.planCardPerks}>
        {plano.perks.map((perk) => (
          <li key={perk}><Check size={12} aria-hidden="true" />{perk}</li>
        ))}
      </ul>

      <p className={styles.planCardNote}>
        Criar a conta <strong>não cobra nada agora</strong>. A Orange ainda não abriu as vendas:
        quando abrir, você escolhe a forma de pagamento e confirma. Dá para trocar ou sair do plano
        depois, na sua conta.
      </p>

      {outros.length > 0 && (
        <div className={styles.planCardSwap}>
          <button
            type="button"
            className={styles.planCardSwapButton}
            aria-expanded={trocando}
            onClick={() => setTrocando((valor) => !valor)}
          >
            Trocar de plano
            <ChevronDown size={13} aria-hidden="true" className={trocando ? styles.planCardChevronOpen : undefined} />
          </button>
          {trocando && (
            <ul className={styles.planCardOptions}>
              {outros.map((item) => (
                <li key={item.slug}>
                  <button type="button" onClick={() => { setSlug(item.slug); setTrocando(false); }}>
                    <span>{item.name}</span>
                    <span className={styles.planCardOptionPrice}>{item.amount} {item.detail}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
