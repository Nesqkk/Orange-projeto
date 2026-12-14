import type { Metadata } from "next";
import SiteInfoPage from "@/components/site-info-page";

export const metadata: Metadata = {
  title: "Privacidade e dados pessoais",
  description: "Saiba quais dados o site Orange usa para contas, autenticação e atendimento.",
  alternates: { canonical: "/privacidade" },
  openGraph: {
    title: "Privacidade e dados pessoais — Orange",
    description: "Saiba quais dados o site Orange usa para contas, autenticação e atendimento.",
    url: "/privacidade",
    siteName: "Orange",
    locale: "pt_BR",
    type: "article",
  },
};

export default function PrivacyPage() {
  return (
    <SiteInfoPage eyebrow="PRIVACIDADE" title="Seus dados, com clareza." intro="Esta página descreve os dados usados pelas funções de conta e atendimento disponíveis neste projeto.">
      <section>
        <h2>Dados utilizados</h2>
        <p>Ao criar uma conta, o sistema recebe seu e-mail e, se informado, seu nome. A senha é armazenada como um hash protegido, não em texto aberto. Se você usar o suporte, o sistema guarda o assunto e o conteúdo das mensagens da solicitação.</p>
        <p>Para autenticação e recuperação de acesso, o sistema mantém registros de sessão, desafios de autenticação multifator e tokens de redefinição. A configuração MFA pode armazenar um segredo criptografado e hashes dos códigos de recuperação.</p>
      </section>
      <section>
        <h2>Como são usados</h2>
        <p>Essas informações são usadas para criar e proteger contas, autenticar o acesso, permitir a recuperação de senha e responder solicitações de suporte. Os dados são processados pela infraestrutura técnica necessária para operar o site, o banco de dados e o envio de e-mails de recuperação, quando habilitado.</p>
      </section>
      <section>
        <h2>Cookies e armazenamento no navegador</h2>
        <p>A área de conta usa cookies de sessão HTTP-only para manter o acesso e concluir a verificação MFA. A sessão expira após 12 horas; o desafio MFA expira após 5 minutos. O site também guarda sua preferência de tema e a sua resposta ao aviso de cookies no armazenamento local do navegador, nas chaves <code>orange-tema</code> e <code>orange-consent</code>.</p>
        <p>Para medir visitas e saber quais campanhas trazem cadastros e compras, o site pode usar o Pixel da Meta (Facebook/Instagram) e o Google Analytics. Essas ferramentas gravam cookies e identificadores no navegador e enviam à Meta e ao Google dados de navegação, como páginas visitadas, dispositivo e eventos de cadastro ou compra, sem senha nem conteúdo de mensagens. <strong>Elas só são carregadas se você aceitar no aviso de cookies</strong>; recusar não limita nada no site, e você pode mudar a escolha a qualquer momento na <a href="/cookies">Política de Cookies</a>.</p>
        <p>Guardamos ainda, no seu navegador por 30 dias, os parâmetros <code>utm_*</code> do link pelo qual você chegou e o site de origem (chave <code>orange:lead-source</code>). Essa informação é enviada à Orange apenas junto do cadastro, se você criar uma conta, para sabermos qual divulgação trouxe você; não é compartilhada com a Meta nem com o Google.</p>
        <p>A lista completa dos cookies, com finalidade e prazo de cada um, está na <a href="/cookies">Política de Cookies</a>.</p>
      </section>
      <section>
        <h2>Pedidos sobre seus dados</h2>
        <p>Você pode solicitar confirmação e acesso, correção, informação sobre o uso, portabilidade ou eliminação quando aplicável. Envie seu pedido para <a href="mailto:oi@orange.com.br?subject=Privacidade">oi@orange.com.br</a>. A equipe poderá pedir informações razoáveis para confirmar que está falando com a pessoa titular dos dados.</p>
        <p><strong>Para apagar sua conta você não precisa pedir a ninguém.</strong> Em <a href="/central-de-operacoes">Minha conta</a> há o botão <em>Apagar minha conta</em>: ele confirma sua senha (e o código de duas etapas, se você usa) e marca a exclusão para <strong>30 dias depois</strong>. Nesse prazo a conta continua funcionando e você pode cancelar na mesma tela — é assim que você percebe e desfaz, caso o pedido não tenha partido de você. Avisamos por e-mail no pedido e no cancelamento.</p>
        <p>Na data marcada apagamos sua conta, seus atendimentos e as mensagens que você escreveu. <strong>Pedidos já feitos continuam registrados</strong>, porque a lei fiscal exige, mas sem seu nome, e-mail ou telefone — ficam apenas os valores e as datas da venda. Se você pediu para não receber nossos e-mails, o endereço continua na nossa lista de bloqueio, justamente para que um envio futuro não alcance você de novo.</p>
        <p>Veja também a página da <a href="https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados-1/direito-dos-titulares" rel="noreferrer">ANPD sobre direitos dos titulares</a>.</p>
      </section>
      <section>
        <h2>Atualizações</h2>
        <p>Esta descrição acompanha as funções de conta e atendimento atualmente disponíveis. Revisões importantes serão publicadas nesta página.</p>
        <p>Atualizada em 13 de dezembro de 2026.</p>
      </section>
    </SiteInfoPage>
  );
}
