import type { Metadata, Viewport } from "next";
import { Archivo_Black, DM_Mono, Fraunces } from "next/font/google";
import "./globals.css";
import { Analytics } from "@/components/analytics";
import CookieConsent from "@/components/cookie-consent";

const archivoBlack = Archivo_Black({ weight: "400", subsets: ["latin"], display: "swap", variable: "--font-archivo-black" });
const dmMono = DM_Mono({ weight: ["400", "500"], subsets: ["latin"], display: "swap", variable: "--font-dm-mono" });
const fraunces = Fraunces({ subsets: ["latin"], axes: ["opsz"], display: "swap", variable: "--font-fraunces" });

const site = "https://app.bebaorange.com";

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: {
    default: "Orange — O lado mais vivo da sua rotina",
    // As páginas internas declaram só o próprio nome; a marca entra por aqui.
    template: "%s — Orange",
  },
  description: "Suco de laranja 100% natural, uma experiência mais consciente e um jeito novo de sentir o frescor.",
  applicationName: "Orange",
  authors: [{ name: "Orange" }],
  creator: "Orange",
  publisher: "Orange",
  category: "Alimentos e bebidas",
  keywords: [
    "suco de laranja com colágeno",
    "suco de laranja natural",
    "garrafa retornável",
    "cashback na devolução",
    "assinatura de suco",
    "suco gelado Brasília",
    "Orange",
  ],
  // Evita que o Safari transforme números da página em links de telefone.
  formatDetection: { telephone: false, address: false, email: false },
  alternates: {
    canonical: "/",
    types: {
      "text/markdown": "/markdown/home",
      "text/plain": "/llms.txt",
    },
  },
  icons: {
    icon: [
      { url: "/orange-logo-96.png", sizes: "96x96", type: "image/png" },
      { url: "/orange-logo-512.png", sizes: "512x512", type: "image/png" },
    ],
    shortcut: ["/orange-logo-96.png"],
    apple: [{ url: "/orange-logo-512.png", sizes: "512x512" }],
  },
  openGraph: {
    title: "Orange — O lado mais vivo da sua rotina",
    description: "Suco de laranja 100% natural, em garrafa retornável com cashback.",
    url: `${site}/`,
    siteName: "Orange",
    locale: "pt_BR",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Orange — O lado mais vivo da sua rotina",
    description: "Suco de laranja 100% natural, em garrafa retornável com cashback.",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 },
  },
};

// Cor da barra do navegador no celular, acompanhando o tema do aparelho.
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#070707" },
    { media: "(prefers-color-scheme: light)", color: "#f4f1e9" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${site}/#organization`,
        name: "Orange",
        url: `${site}/`,
        logo: {
          "@type": "ImageObject",
          "@id": `${site}/#logo`,
          url: `${site}/orange-logo-512.png`,
          contentUrl: `${site}/orange-logo-512.png`,
          width: 512,
          height: 512,
          caption: "Orange",
        },
        image: { "@id": `${site}/#logo` },
        email: "orange@bebaorange.com",
        description: "Projeto de marca de bebidas de laranja. O site apresenta conceitos e preços ilustrativos.",
        areaServed: { "@type": "City", name: "Brasília", address: { "@type": "PostalAddress", addressRegion: "DF", addressCountry: "BR" } },
        sameAs: ["https://github.com/Nesqkk/Orange-projeto"],
        contactPoint: {
          "@type": "ContactPoint",
          contactType: "Atendimento ao cliente",
          url: `${site}/contato`,
          email: "orange@bebaorange.com",
          availableLanguage: ["pt-BR"],
        },
      },
      {
        "@type": "WebSite",
        "@id": `${site}/#website`,
        url: `${site}/`,
        name: "Orange",
        inLanguage: "pt-BR",
        description: "Suco de laranja 100% natural, em garrafa retornável com cashback.",
        publisher: { "@id": `${site}/#organization` },
      },
      {
        "@type": "ItemList",
        "@id": `${site}/#main-navigation`,
        name: "Páginas institucionais Orange",
        itemListElement: [
          { "@type": "SiteNavigationElement", position: 1, name: "Sobre", url: `${site}/sobre` },
          { "@type": "SiteNavigationElement", position: 2, name: "Contato", url: `${site}/contato` },
          { "@type": "SiteNavigationElement", position: 3, name: "Termos", url: `${site}/termos` },
          { "@type": "SiteNavigationElement", position: 4, name: "Privacidade", url: `${site}/privacidade` },
          { "@type": "SiteNavigationElement", position: 5, name: "Cookies", url: `${site}/cookies` },
        ],
      },
    ],
  };

  return (
    <html lang="pt-BR" className={`${archivoBlack.variable} ${dmMono.variable} ${fraunces.variable}`}>
      <head>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      </head>
      <body>
        {children}
        <Analytics />
        <CookieConsent />
      </body>
    </html>
  );
}
