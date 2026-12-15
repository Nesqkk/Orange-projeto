/**
 * Novidades do site (patch notes), como dado e não como texto solto.
 *
 * Fica aqui, e não num CMS, porque cada entrada nasce junto com o commit que ela descreve:
 * quem mexe no código escreve a linha. A página /novidades, o rascunho do e-mail em
 * Comunicados e a mensagem do WhatsApp saem todos daqui — assim o mesmo texto não é
 * reescrito em três lugares e não há versão que discorde da outra.
 *
 * `importante` é a única coisa que decide se vale avisar alguém. Mudança de layout,
 * correção de CSS e ajuste de texto NÃO são importantes: avisar a cada uma delas é o jeito
 * mais rápido de treinar as pessoas a ignorar nossos avisos. Importante é o que muda o que
 * a pessoa pode fazer, o que a gente guarda sobre ela, ou como ela fala com a Orange.
 */

export type Novidade = {
  /** Estável, usado como âncora na página e como id do rascunho. */
  id: string;
  /** AAAA-MM-DD, a data em que foi para o ar. */
  data: string;
  titulo: string;
  /** Uma linha. Vira o assunto do e-mail e a primeira frase no WhatsApp. */
  resumo: string;
  itens: string[];
  /** Só as importantes podem ser enviadas. Ver o comentário no topo do arquivo. */
  importante: boolean;
};

/** Mais recente primeiro. Entrada nova vai no topo. */
export const novidades: Novidade[] = [
  {
    id: "2026-12-15-area-do-cliente",
    data: "2026-12-15",
    titulo: "Área do cliente mais fácil de usar",
    resumo: "Quem entra na conta agora vê primeiro o que precisa de atenção e três caminhos claros: falar com a equipe, ver pedidos e cuidar da conta.",
    itens: [
      "Uma tela de início mostra mensagem nova, pedido esperando pagamento e pedido pronto para retirar, com o botão que resolve cada um.",
      "No celular, o menu fica fixo na parte de baixo da tela.",
      "Minha conta virou uma lista: toque em um item para ver ou mudar.",
      "Cada pedido diz em uma frase qual é o próximo passo.",
      "Corrigimos as garrafas 3D da página inicial, que não apareciam.",
    ],
    importante: false,
  },
  {
    id: "2026-12-14-conta-mais-organizada",
    data: "2026-12-14",
    titulo: "Conta e atendimento mais organizados",
    resumo: "A tela da conta virou três grupos, a fila de atendimento separa o que espera resposta, e as duas garrafas voltaram para a home.",
    itens: [
      "Minha conta agora tem três grupos: seus dados, entrada e segurança, e privacidade e dados. O passo que falta no topo leva direto ao painel que resolve ele.",
      "No atendimento, seus chamados em aberto ficam sempre acima dos encerrados.",
      "As duas garrafas, a PET de 300 ml e a de vidro de 500 ml, voltaram a encher na página inicial.",
      "Compras passaram a contar na medição do site, para quem aceitou os cookies de medição — é o que a Política de cookies já descrevia, e quem recusou segue sem nenhum script de análise.",
    ],
    importante: false,
  },
  {
    id: "2026-12-13-conta-nas-suas-maos",
    data: "2026-12-13",
    titulo: "Sua conta, nas suas mãos",
    resumo: "Agora você baixa seus dados, troca seu e-mail e vê onde sua conta está aberta — sem pedir para ninguém.",
    itens: [
      "Baixar meus dados: um arquivo com sua conta, pedidos, atendimentos, cupons e os e-mails que enviamos.",
      "Trocar o e-mail de entrada, confirmando no endereço novo.",
      "Ver os aparelhos conectados e tirar a conta dos outros com um clique.",
      "Escolher receber as novidades no WhatsApp: uma caixa nova em Minha conta, desligada. Seu número segue servindo só para pedidos e atendimento até você ligar isso.",
      "Esta página de novidades, com tudo que muda no site e a data de cada mudança.",
      "Nosso e-mail de contato mudou para orange@bebaorange.com — o anterior não chegava até a gente.",
    ],
    importante: true,
  },
  {
    id: "2026-12-13-home",
    data: "2026-12-13",
    titulo: "Ajustes na página inicial",
    resumo: "A seção de depoimentos agora deixa claro que são exemplos, e os planos aparecem mesmo em celular lento.",
    itens: [
      "Tiramos nomes e notas inventados da seção de depoimentos: ainda não temos clientes para avaliar.",
      "A seção de planos não depende mais da animação para aparecer.",
    ],
    importante: false,
  },
  {
    id: "2026-12-08-apagar-conta",
    data: "2026-12-08",
    titulo: "Apagar a conta sem pedir a ninguém",
    resumo: "Você pode apagar sua conta pela própria tela, com 30 dias para desistir.",
    itens: [
      "Botão Apagar minha conta em Minha conta, com senha e confirmação.",
      "A exclusão fica marcada para 30 dias depois: nesse prazo a conta funciona e você pode cancelar.",
      "O cadastro passou a pedir o aceite dos Termos e da Política de privacidade.",
    ],
    importante: true,
  },
  {
    id: "2026-12-05-cookies-e-conta",
    data: "2026-12-05",
    titulo: "Aviso de cookies e área da conta",
    resumo: "Você escolhe o que aceita de cookies, e a área da conta reúne pedidos, atendimento e segurança.",
    itens: [
      "Aviso de cookies com escolha de verdade: recusar não limita nada no site.",
      "Minha conta com seus dados, troca de senha e duas etapas (MFA).",
      "Página inicial mais leve no celular.",
    ],
    importante: true,
  },
];

export const novidadesImportantes = novidades.filter((item) => item.importante);

/** "13 de dezembro de 2026" a partir do AAAA-MM-DD, sem depender do fuso do aparelho. */
export function dataPorExtenso(data: string) {
  const [ano, mes, dia] = data.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long", year: "numeric" })
    .format(new Date(Date.UTC(ano, mes - 1, dia)));
}

const SITE = "https://app.bebaorange.com";

/**
 * Mensagem pronta para o WhatsApp.
 *
 * Texto puro, com `*negrito*` do WhatsApp e um item por linha: é assim que se lê numa
 * conversa. Sem link encurtado, para a pessoa ver para onde está indo antes de tocar.
 */
export function mensagemWhatsapp(novidade: Novidade) {
  const itens = novidade.itens.map((item) => `• ${item}`).join("\n");
  return [
    `*Orange — ${novidade.titulo}*`,
    "",
    novidade.resumo,
    "",
    itens,
    "",
    `Tudo isso está em Minha conta: ${SITE}/central-de-operacoes`,
    "",
    "Se preferir não receber mais novidades por aqui, é só responder *SAIR* — a gente tira na hora.",
  ].join("\n");
}

/** Rascunho para o compositor de Comunicados, já na categoria de atualização. */
export function rascunhoDeEmail(novidade: Novidade) {
  return {
    subject: `Orange: ${novidade.titulo}`,
    category: "UPDATE" as const,
    layout: "LETTER" as const,
    headline: novidade.titulo,
    highlight: dataPorExtenso(novidade.data),
    body: [novidade.resumo, "", ...novidade.itens.map((item) => `- ${item}`)].join("\n"),
    imageUrl: "",
    ctaLabel: "Abrir minha conta",
    ctaUrl: `${SITE}/central-de-operacoes`,
    customHtml: "",
  };
}
