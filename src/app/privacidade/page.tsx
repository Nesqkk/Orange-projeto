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
        <p>O WhatsApp que você cadastra é usado para falar sobre <strong>seus pedidos e seus atendimentos</strong>, e só isso. Para receber também as <a href="/novidades">novidades do site</a> por lá existe uma caixa à parte em <a href="/central-de-operacoes">Minha conta</a>, que <strong>começa desligada</strong>: enquanto você não marcar, seu número não entra em nenhum aviso de novidade. Você pode desmarcar quando quiser, ou responder <strong>SAIR</strong> na conversa; apagar o número da conta também desliga o aceite. Quem já pediu para não receber nossos e-mails fica de fora dos avisos nos dois canais.</p>
      </section>
      <section>
        <h2>Como são usados</h2>
        <p>Essas informações são usadas para criar e proteger contas, autenticar o acesso, permitir a recuperação de senha, responder solicitações de suporte e avisar sobre mudanças importantes no site — nunca para vender sua informação a terceiros. Os dados são processados pela infraestrutura técnica necessária para operar o site, o banco de dados e o envio de e-mails de recuperação, quando habilitado.</p>
      </section>
      <section>
        <h2>Cookies e armazenamento no navegador</h2>
        <p>A área de conta usa cookies de sessão HTTP-only para manter o acesso e concluir a verificação MFA. A sessão expira após 12 horas; o desafio MFA expira após 5 minutos. Enquanto a sessão existe, guardamos junto dela o navegador e o sistema informados pelo seu aparelho e o endereço IP da conexão, só para você reconhecer os aparelhos conectados em <a href="/central-de-operacoes">Minha conta</a> e poder desconectar os outros; esses dados somem junto com a sessão. O site também guarda sua preferência de tema e a sua resposta ao aviso de cookies no armazenamento local do navegador, nas chaves <code>orange-tema</code> e <code>orange-consent</code>.</p>
        <p>Para medir visitas e saber quais campanhas trazem cadastros e compras, o site pode usar o Pixel da Meta (Facebook/Instagram) e o Google Analytics. Essas ferramentas gravam cookies e identificadores no navegador e enviam à Meta e ao Google dados de navegação, como páginas visitadas, dispositivo e eventos de cadastro ou compra, sem senha nem conteúdo de mensagens. <strong>Elas só são carregadas se você aceitar no aviso de cookies</strong>; recusar não limita nada no site, e você pode mudar a escolha a qualquer momento na <a href="/cookies">Política de Cookies</a>.</p>
        <p>Guardamos ainda, no seu navegador por 30 dias, os parâmetros <code>utm_*</code> do link pelo qual você chegou e o site de origem (chave <code>orange:lead-source</code>). Essa informação é enviada à Orange apenas junto do cadastro, se você criar uma conta, para sabermos qual divulgação trouxe você; não é compartilhada com a Meta nem com o Google.</p>
        <p>A lista completa dos cookies, com finalidade e prazo de cada um, está na <a href="/cookies">Política de Cookies</a>.</p>
      </section>
      <section>
        <h2>Pedidos sobre seus dados</h2>
        <p>Você pode solicitar confirmação e acesso, correção, informação sobre o uso, portabilidade ou eliminação quando aplicável. Envie seu pedido para <a href="mailto:orange@bebaorange.com?subject=Privacidade">orange@bebaorange.com</a>. A equipe poderá pedir informações razoáveis para confirmar que está falando com a pessoa titular dos dados.</p>
        <p><strong>Para baixar uma cópia dos seus dados você também não precisa pedir a ninguém.</strong> Em <a href="/central-de-operacoes">Minha conta</a>, em <em>Privacidade e dados</em>, o botão <em>Baixar meus dados</em> confirma sua senha e gera na hora um arquivo <code>.json</code> com sua conta, seus pedidos, seus atendimentos (inclusive as respostas da equipe), os cupons que você usou, os e-mails que enviamos e os aparelhos conectados. Sua senha, o segredo do MFA e os códigos de recuperação <strong>não</strong> entram no arquivo: são credenciais de acesso, não teriam utilidade para você e só criariam risco num arquivo guardado na pasta de downloads.</p>
        <p><strong>Para apagar sua conta você não precisa pedir a ninguém.</strong> Em <a href="/central-de-operacoes">Minha conta</a> há o botão <em>Apagar minha conta</em>: ele confirma sua senha (e o código de duas etapas, se você usa) e marca a exclusão para <strong>30 dias depois</strong>. Nesse prazo a conta continua funcionando e você pode cancelar na mesma tela — é assim que você percebe e desfaz, caso o pedido não tenha partido de você. Avisamos por e-mail no pedido e no cancelamento.</p>
        <p>Na data marcada apagamos sua conta, seus atendimentos e as mensagens que você escreveu. <strong>Pedidos já feitos continuam registrados</strong>, porque a lei fiscal exige, mas sem seu nome, e-mail ou telefone — ficam apenas os valores e as datas da venda. Se você pediu para não receber nossos e-mails, o endereço continua na nossa lista de bloqueio, justamente para que um envio futuro não alcance você de novo.</p>
        <p>O e-mail de entrada também é trocado por você, na mesma tela. O endereço novo fica guardado como pendente até que você confirme o link enviado <em>para ele</em>; o endereço atual recebe um aviso do pedido, e nada muda enquanto a confirmação não acontece. Ao confirmar, todos os aparelhos saem da conta. Se você cancelar, o endereço pendente é descartado.</p>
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
