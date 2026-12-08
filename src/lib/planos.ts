// Catálogo dos planos, em um só lugar: a home monta os cards com ele e o cadastro
// usa o mesmo dado para mostrar qual plano a pessoa escolheu antes de criar a conta
// (/cadastro?plano=<slug>). Os valores são fictícios e servem como exemplo visual.

export type Plano = {
  slug: string;
  name: string;
  amount: string;
  detail: string;
  description: string;
  perks: string[];
  featured: boolean;
};

export const planos: Plano[] = [
  {
    slug: "gominho",
    name: "Gominho",
    amount: "R$ 19,90",
    detail: "/ mês",
    description: "Pra começar no ritmo da laranja.",
    perks: ["2 sucos por mês", "15% de cashback", "Suco 100% natural"],
    featured: false,
  },
  {
    slug: "orange-mais",
    name: "Orange+",
    amount: "R$ 49,90",
    detail: "/ mês",
    description: "O máximo de Orange na sua rotina.",
    perks: ["Até 11 refis por mês", "15% de cashback nas compras", "Garrafa retornável"],
    featured: true,
  },
  {
    slug: "citrus",
    name: "Citrus",
    amount: "R$ 39,90",
    detail: "/ mês",
    description: "Frescor toda semana, sem pensar.",
    perks: ["Até 7 refis por mês", "15% de cashback nas compras", "Garrafa retornável"],
    featured: false,
  },
];

/** Plano pelo slug da URL. Devolve undefined para slug ausente ou desconhecido. */
export function planoPorSlug(slug: string | null | undefined): Plano | undefined {
  if (!slug) return undefined;
  return planos.find((plano) => plano.slug === slug);
}

// O plano escolhido fica só no aparelho: a assinatura ainda não existe no banco
// (a Orange não abriu as vendas), então não há o que salvar na conta. Guardar aqui
// é o bastante para a área do cliente lembrar o que a pessoa veio buscar.
const CHAVE_PLANO = "orange-plano";

export function guardarPlanoEscolhido(slug: string) {
  // localStorage pode estar bloqueado (navegação privada, cookies desligados): não é erro.
  try { window.localStorage.setItem(CHAVE_PLANO, slug); } catch { /* segue sem guardar */ }
}

export function planoEscolhidoSalvo(): Plano | undefined {
  try { return planoPorSlug(window.localStorage.getItem(CHAVE_PLANO)); } catch { return undefined; }
}
