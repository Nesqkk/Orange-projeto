import type { Metadata } from "next";
import SiteInfoPage from "@/components/site-info-page";

export const metadata: Metadata = {
  title: "Termos de uso",
  description: "Condições de uso do site e das contas Orange: uso permitido, cookies, pré-venda, propriedade intelectual e limites de responsabilidade.",
  alternates: { canonical: "/termos" },
  openGraph: {
    title: "Termos de uso — Orange",
    description: "Condições de uso do site e das contas Orange.",
    url: "/termos",
    siteName: "Orange",
    locale: "pt_BR",
    type: "article",
  },
};

export default function TermsPage() {
  return (
    <SiteInfoPage eyebrow="TERMOS DE USO" title="Como usar este site." intro="Ao navegar ou criar uma conta, use as páginas e os canais Orange de forma lícita e respeitosa.">
      <section>
        <h2>Conteúdo e ofertas</h2>
        <p>O site apresenta o conceito Orange. Os preços, planos e depoimentos da página inicial são demonstrações de layout: não são preços vigentes, promessas de entrega ou avaliações reais. A página não conclui compras nem pagamentos.</p>
        <p>Informações definitivas de produto, ingredientes, conservação, composição nutricional e regras de devolução serão publicadas quando estiverem confirmadas.</p>
      </section>
      <section>
        <h2>Contas e suporte</h2>
        <p>Informe dados corretos ao criar sua conta, proteja suas credenciais e use a conta para solicitações legítimas. A Central de Operações permite abrir e acompanhar solicitações de suporte.</p>
        <p>Se notar acesso indevido ou não conseguir entrar, fale com <a href="mailto:orange@bebaorange.com">orange@bebaorange.com</a>.</p>
      </section>
      <section>
        <h2>Uso permitido</h2>
        <p>Você pode navegar, ler e compartilhar as páginas públicas. Não é permitido tentar burlar a autenticação, acessar contas, pedidos ou solicitações de outras pessoas, sobrecarregar os servidores com requisições automatizadas, extrair dados em massa, inserir código ou conteúdo malicioso, nem usar os canais de atendimento para spam ou material ilícito.</p>
        <p>O endpoint público de leitura para agentes (<code>/mcp</code>) e os arquivos <code>/llms.txt</code> e <code>/markdown/home</code> podem ser consultados livremente, respeitando os limites de requisição do servidor e o sinal declarado em <code>/robots.txt</code>.</p>
      </section>
      <section>
        <h2>Pré-venda do Kit Founders</h2>
        <p>A pré-venda é uma compra de verdade: você paga no momento do pedido, pelo Mercado Pago, e retira o kit num ponto da Orange. O preço, o número de parcelas, o limite de unidades e a disponibilidade são os exibidos na página do kit no momento do pedido, e a confirmação chega por e-mail com o código do pedido e o número da edição.</p>
        <p>Como é uma compra à distância, você pode desistir em até 7 dias corridos contados do pagamento ou da retirada, com devolução integral do valor, conforme o art. 49 do Código de Defesa do Consumidor. Para desistir, escreva para <a href="mailto:orange@bebaorange.com?subject=Desist%C3%AAncia%20Kit%20Founders">orange@bebaorange.com</a> com o código do pedido. Se o kit não puder ser entregue, devolvemos o valor pago.</p>
        <p>Produto alimentício: depois de retirado e com a embalagem aberta, a devolução por simples arrependimento não se aplica; problemas de qualidade, prazo ou integridade são resolvidos conforme o Código de Defesa do Consumidor.</p>
      </section>
      <section>
        <h2>Cookies</h2>
        <p>Ao usar a área de conta, o site grava cookies estritamente necessários para manter sua sessão e concluir a verificação em duas etapas. Os cookies de medição (Pixel da Meta e Google Analytics) só são carregados se você aceitar no aviso, e você pode mudar a escolha quando quiser.</p>
        <p>A lista completa, com finalidade e prazo de cada item, está na <a href="/cookies">Política de Cookies</a>, que faz parte destes termos. O tratamento dos dados pessoais está descrito na página de <a href="/privacidade">Privacidade</a>.</p>
      </section>
      <section>
        <h2>Propriedade intelectual</h2>
        <p>A marca Orange, o nome, o logotipo, os textos, as imagens, os modelos 3D e o layout deste site pertencem aos responsáveis pelo projeto. Reproduzir o conteúdo em outro lugar, ou usar a marca de modo que sugira vínculo ou patrocínio, exige autorização por escrito. Citações com indicação da fonte e link para a página original são bem-vindas.</p>
      </section>
      <section>
        <h2>Limites de responsabilidade</h2>
        <p>O site é oferecido no estado em que se encontra. Não garantimos operação ininterrupta nem ausência de falhas, e as informações marcadas como demonstrativas não geram obrigação de preço, entrega ou disponibilidade. Mantenha cópias próprias do que enviar pelos canais de atendimento.</p>
        <p>Nada nestes termos afasta os direitos que a legislação de consumo e de proteção de dados garante a você.</p>
      </section>
      <section>
        <h2>Disponibilidade e alterações</h2>
        <p>As páginas e funções podem ser atualizadas para corrigir informações, manter a segurança ou melhorar o serviço. Uma atualização desta página passa a valer a partir da publicação; se a mudança for relevante para quem tem conta ou pedido em aberto, avisamos pelos canais da conta.</p>
        <p>Podemos suspender o acesso de uma conta usada em desacordo com estes termos ou com a lei.</p>
      </section>
      <section>
        <h2>Lei aplicável</h2>
        <p>Estes termos seguem a legislação brasileira, incluindo o Marco Civil da Internet (Lei nº 12.965/2014), o Código de Defesa do Consumidor (Lei nº 8.078/1990) e a Lei Geral de Proteção de Dados (Lei nº 13.709/2018).</p>
      </section>
      <section>
        <h2>Contato</h2>
        <p>Dúvidas sobre estes termos podem ser enviadas para <a href="mailto:orange@bebaorange.com?subject=Termos%20de%20uso">orange@bebaorange.com</a>.</p>
        <p>Atualizado em 5 de dezembro de 2026.</p>
      </section>
    </SiteInfoPage>
  );
}
