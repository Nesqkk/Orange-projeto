import type { Metadata } from "next";
import SiteInfoPage from "@/components/site-info-page";
import { dataPorExtenso, novidades } from "@/lib/novidades";

export const metadata: Metadata = {
  title: "Novidades do site",
  description: "O que mudou no site e na conta Orange, com data.",
  alternates: { canonical: "/novidades" },
  openGraph: {
    title: "Novidades do site — Orange",
    description: "O que mudou no site e na conta Orange, com data.",
    url: "/novidades",
    siteName: "Orange",
    locale: "pt_BR",
    type: "article",
  },
};

/**
 * Página pública das novidades. É para onde os avisos (e-mail e WhatsApp) apontam, e serve
 * de registro: quem recebe um aviso consegue conferir o que mudou e quando, sem depender da
 * mensagem que chegou. O conteúdo vem de src/lib/novidades.ts, a mesma fonte dos avisos.
 */
export default function NovidadesPage() {
  return (
    <SiteInfoPage
      eyebrow="NOVIDADES"
      title="O que mudou por aqui."
      intro="Cada mudança no site e na sua conta, com a data em que entrou no ar. As marcadas como importantes são as que avisamos por e-mail."
    >
      {novidades.map((novidade) => (
        <section key={novidade.id} id={novidade.id}>
          <h2>{novidade.titulo}</h2>
          <p>
            <strong>{dataPorExtenso(novidade.data)}</strong>
            {novidade.importante ? " · avisamos quem é cadastrado" : " · ajuste menor, sem aviso"}
          </p>
          <p>{novidade.resumo}</p>
          <ul>
            {novidade.itens.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </section>
      ))}
      <section>
        <h2>Quer receber os avisos?</h2>
        <p>Quem tem conta recebe por e-mail as novidades marcadas como importantes, e pode sair da lista pelo link no rodapé de qualquer mensagem. Em <a href="/central-de-operacoes">Minha conta</a> também dá para escolher receber no WhatsApp, se você tiver um número cadastrado — essa opção começa desligada e você liga se quiser.</p>
      </section>
    </SiteInfoPage>
  );
}
