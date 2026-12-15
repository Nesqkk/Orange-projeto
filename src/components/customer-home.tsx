"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { ArrowRight, CircleCheck, CreditCard, LifeBuoy, MailWarning, MessageCircle, Package, PackageCheck, TriangleAlert, UserRound } from "lucide-react";
import styles from "@/app/central-de-operacoes/portal.module.css";
import { apiFetch } from "@/lib/api";
import { formatarData, formatarReais, type Identidade, type Pedido } from "@/lib/conta";
import type { Ticket } from "@/lib/support";

export type Aba = "inicio" | "atendimento" | "pedidos" | "conta";

type Aviso = {
  id: string;
  icone: typeof LifeBuoy;
  titulo: string;
  texto: string;
  acao: string;
  /** Link externo (pagamento) ou uma tela da própria área. */
  href?: string;
  abrir?: () => void;
};

/**
 * Primeira tela depois do login. Responde duas perguntas, nesta ordem:
 * "tem algo me esperando?" e "onde eu resolvo o que vim fazer?".
 */
export function CustomerHome({ identity, tickets, carregando, irPara, abrirChamado, novoChamado }: {
  identity: Identidade;
  tickets: Ticket[];
  carregando: boolean;
  irPara: (aba: Aba) => void;
  abrirChamado: (id: string) => void;
  novoChamado: () => void;
}) {
  // null = ainda buscando; "erro" = não deu para saber (e a tela não pode dizer "tudo em dia").
  const [pedidos, setPedidos] = useState<Pedido[] | "erro" | null>(null);

  useEffect(() => {
    let ativo = true;
    apiFetch("/api/orders/mine", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const data = await response.json() as { orders?: Pedido[] };
        if (ativo) setPedidos(data.orders ?? []);
      })
      .catch(() => { if (ativo) setPedidos("erro"); });
    return () => { ativo = false; };
  }, []);

  const lista = Array.isArray(pedidos) ? pedidos : [];
  const abertos = tickets.filter((ticket) => ticket.status !== "CLOSED").length;
  const naoLidas = tickets.reduce((soma, ticket) => soma + ticket.unread, 0);
  const comMensagem = tickets.find((ticket) => ticket.unread > 0);

  const avisos: Aviso[] = [];
  if (identity.deletionScheduledAt) avisos.push({
    id: "exclusao", icone: TriangleAlert, titulo: "Sua conta está marcada para ser apagada",
    texto: `Vai acontecer em ${formatarData(identity.deletionScheduledAt)}. Dá para cancelar até lá.`,
    acao: "Ver ou cancelar", abrir: () => irPara("conta"),
  });
  if (comMensagem) avisos.push({
    id: "mensagem", icone: MessageCircle,
    titulo: naoLidas === 1 ? "Você tem 1 mensagem nova" : `Você tem ${naoLidas} mensagens novas`,
    texto: `No chamado “${comMensagem.subject}”.`,
    acao: "Ler agora", abrir: () => abrirChamado(comMensagem.id),
  });
  for (const pedido of lista) {
    if (pedido.paymentStatus === "PENDING" && pedido.checkoutUrl) avisos.push({
      id: `pagar-${pedido.id}`, icone: CreditCard, titulo: `Falta pagar o pedido ${pedido.code}`,
      texto: `Total de ${formatarReais(pedido.totalCents)}, pelo site do Mercado Pago.`,
      acao: "Pagar agora", href: pedido.checkoutUrl,
    });
    if (pedido.paymentStatus === "PAID" && pedido.deliveryStatus === "READY") avisos.push({
      id: `retirar-${pedido.id}`, icone: PackageCheck, titulo: `Pedido ${pedido.code} pronto para retirar`,
      texto: pedido.pickupPoint ? `Em ${pedido.pickupPoint.name}.` : "Veja os detalhes no pedido.",
      acao: "Ver o pedido", abrir: () => irPara("pedidos"),
    });
  }
  if (identity.emailVerified === false) avisos.push({
    id: "email", icone: MailWarning, titulo: "Confirme seu e-mail",
    texto: `Enviamos um link para ${identity.email}.`,
    acao: "Resolver", abrir: () => irPara("conta"),
  });

  const buscando = carregando || pedidos === null;

  const caminhos: { aba: Aba; icone: typeof LifeBuoy; titulo: string; texto: string; estado: string }[] = [
    {
      aba: "atendimento", icone: LifeBuoy, titulo: "Falar com a equipe",
      texto: "Tire uma dúvida ou conte um problema. A resposta chega aqui mesmo.",
      estado: carregando ? "Carregando…" : abertos === 0 ? "Nenhum chamado em aberto" : `${abertos} ${abertos === 1 ? "chamado" : "chamados"} em aberto`,
    },
    {
      aba: "pedidos", icone: Package, titulo: "Ver meus pedidos",
      texto: "Acompanhe o pagamento e saiba quando e onde retirar.",
      estado: pedidos === null ? "Carregando…" : pedidos === "erro" ? "Toque para ver" : lista.length === 0 ? "Nenhum pedido ainda" : `${lista.length} ${lista.length === 1 ? "pedido" : "pedidos"}`,
    },
    {
      aba: "conta", icone: UserRound, titulo: "Cuidar da minha conta",
      texto: "Mude seu nome, WhatsApp, e-mail ou senha.",
      estado: identity.mfaEnabled ? "Duas etapas ativas" : "Duas etapas desligadas",
    },
  ];

  function navegar(event: MouseEvent<HTMLAnchorElement>, aba: Aba) {
    // Ctrl/Cmd + clique segue abrindo em outra aba do navegador.
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    irPara(aba);
  }

  return (
    <div className={styles.tabPanel}>
      <section aria-labelledby="inicio-avisos" className={styles.homeBlock}>
        <h2 id="inicio-avisos" className={styles.homeTitle}>{avisos.length > 0 ? "Precisa de você" : "Sua situação"}</h2>
        {avisos.length > 0 ? <ul className={styles.noticeList}>
          {avisos.map(({ id, icone: Icone, titulo, texto, acao, href, abrir }) => (
            <li key={id}>
              <Icone size={20} aria-hidden="true" />
              <div><strong>{titulo}</strong><p>{texto}</p></div>
              {href
                ? <a className={styles.primaryButton} href={href} rel="noopener">{acao}</a>
                : <button type="button" className={styles.primaryButton} onClick={abrir}>{acao}</button>}
            </li>
          ))}
        </ul> : <p className={styles.allGood} role="status">
          {buscando ? "Verificando…" : pedidos === "erro" ? "Não deu para consultar seus pedidos agora. Abra Meus pedidos para tentar de novo."
            : <><CircleCheck size={18} aria-hidden="true" /> Tudo em dia. Nada esperando por você.</>}
        </p>}
      </section>

      <section aria-labelledby="inicio-caminhos" className={styles.homeBlock}>
        <h2 id="inicio-caminhos" className={styles.homeTitle}>O que você quer fazer?</h2>
        <div className={styles.pathGrid}>
          {caminhos.map(({ aba, icone: Icone, titulo, texto, estado }) => (
            <a key={aba} className={styles.pathCard} href={`?aba=${aba}`} onClick={(event) => navegar(event, aba)}>
              <Icone size={24} aria-hidden="true" />
              <strong>{titulo}</strong>
              <span>{texto}</span>
              <small>{estado} <ArrowRight size={15} aria-hidden="true" /></small>
            </a>
          ))}
        </div>
        <p className={styles.homeHelp}>
          Não achou o que precisa? <button type="button" onClick={novoChamado}>Abra um chamado</button> e a equipe ajuda.
        </p>
      </section>

      <section className={styles.welcomeCard} aria-label="Seu presente de boas-vindas">
        <div className={styles.welcomeCopy}>
          <h2>Valeu por se cadastrar!</h2>
          <p>Agora você tá na lista. Quando a Orange começar a vender, você fica sabendo antes de todo mundo.</p>
        </div>
        <div className={styles.welcomeCoupon} aria-label="10% de desconto na primeira compra">
          <small>Seu presente</small>
          <strong>10% OFF</strong>
          <span>na primeira compra</span>
          <small>O código chega quando a Orange abrir.</small>
        </div>
      </section>
    </div>
  );
}
