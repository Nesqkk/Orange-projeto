/**
 * Tipos e formatadores da área do cliente (central de operações).
 *
 * Fica fora dos componentes porque três telas usam os mesmos dados: o atendimento,
 * "Meus pedidos" e "Minha conta". O que a API devolve está em
 * backend-php/src/common.php (orange_identity) e em products.php (orange_orders_mine).
 */

/** O que `GET /api/auth/me` devolve para um cliente. Campos novos vêm opcionais: a API antiga não os mandava. */
export type Identidade = {
  id?: string;
  email: string;
  name?: string | null;
  role: string;
  mfaEnabled: boolean;
  whatsapp?: string | null;
  whatsappLabel?: string | null;
  /** Aceite para receber as novidades do site no WhatsApp. Começa desligado. */
  whatsappNews?: boolean;
  emailVerified?: boolean;
  /** Endereço novo esperando confirmação no link que foi enviado para ele. */
  pendingEmail?: string | null;
  createdAt?: string | null;
  /** Quando a pessoa aceitou os Termos e a Privacidade. Null nas contas criadas antes do aceite. */
  termsAcceptedAt?: string | null;
  /** Exclusão pedida pela própria pessoa: data marcada e quanto falta. Null quando não há pedido. */
  deletionScheduledAt?: string | null;
  deletionDaysLeft?: number;
};

export type PedidoItem = {
  sku: string | null;
  name: string;
  quantity: number;
  unitCents: number;
  totalCents: number;
};

export type Pedido = {
  id: string;
  code: string;
  items: PedidoItem[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  couponCode: string | null;
  paymentStatus: string;
  paymentLabel: string;
  deliveryStatus: string;
  deliveryLabel: string;
  /** Só vem preenchido enquanto o link do Mercado Pago ainda vale. */
  checkoutUrl: string | null;
  pickupPoint: { name: string; address: string } | null;
  createdAt: string | null;
  paidAt: string | null;
  deliveredAt: string | null;
  foundersNumber: number | null;
};

/** (61) 99999-9999 enquanto a pessoa digita; a API valida e normaliza de novo. */
export function mascararTelefone(value: string) {
  const digits = value.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "").slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  const split = digits.length === 11 ? 7 : 6;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, split)}-${digits.slice(split)}`;
}

/** Só os dígitos, para comparar o que está na tela com o que já está salvo. */
export function telefoneDigitos(value: string | null | undefined) {
  return (value ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
}

export function formatarReais(cents: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}

/** Data curta ("5 de dez. de 2026"). Devolve "" quando a API manda null. */
export function formatarData(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", year: "numeric" }).format(date);
}

/** Primeiro nome, para cumprimentar sem ocupar a linha toda no celular. */
export function primeiroNome(name: string | null | undefined) {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return "";
  return trimmed.split(/\s+/)[0];
}

/**
 * Traduz pagamento e entrega para os data-status que o .status do portal já colore:
 * RESOLVED (verde) pronto, OPEN (laranja) esperando, FAILED (vermelho) deu errado,
 * IN_PROGRESS (azul) andando. Os estados vêm de backend-php/src/orders.php.
 */
export function tomDoPagamento(status: string) {
  if (status === "PAID") return "RESOLVED";
  if (status === "PENDING") return "OPEN";
  if (status === "FAILED") return "FAILED";
  return "IN_PROGRESS"; // REFUNDED
}

/** Uma frase dizendo em que pé o pedido está e o que a pessoa faz agora. Sem prometer prazo. */
export function proximoPasso(pedido: Pedido) {
  if (pedido.deliveryStatus === "CANCELLED") return "Este pedido foi cancelado.";
  if (pedido.paymentStatus === "REFUNDED") return "O valor deste pedido foi devolvido.";
  if (pedido.paymentStatus === "FAILED") return "O pagamento não foi aprovado. Se precisar de ajuda, abra um chamado.";
  if (pedido.paymentStatus === "PENDING") return pedido.checkoutUrl ? "Falta o pagamento. Pague para garantir o seu pedido." : "";
  if (pedido.deliveryStatus === "DELIVERED") return "Pedido entregue. Aproveite!";
  if (pedido.deliveryStatus === "READY") return "Pronto! Já dá para buscar no ponto de retirada abaixo.";
  if (pedido.deliveryStatus === "SHIPPED") return "Seu pedido está a caminho.";
  if (pedido.deliveryStatus === "PREPARING") return "Estamos separando seu pedido.";
  return "Pagamento confirmado. O próximo passo é a separação do seu pedido.";
}

export function tomDaEntrega(status: string) {
  if (status === "DELIVERED" || status === "READY") return "RESOLVED";
  if (status === "PENDING") return "OPEN";
  if (status === "CANCELLED") return "FAILED";
  return "IN_PROGRESS"; // PREPARING, SHIPPED
}
