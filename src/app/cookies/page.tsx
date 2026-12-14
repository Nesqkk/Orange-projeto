import type { Metadata } from "next";
import SiteInfoPage from "@/components/site-info-page";
import CookiePreferences from "@/components/cookie-preferences";

export const metadata: Metadata = {
  title: "Política de Cookies",
  description: "Quais cookies o site Orange usa, para que servem, quanto tempo duram e como permitir ou recusar a medição de visitas.",
  alternates: { canonical: "/cookies" },
  openGraph: {
    title: "Política de Cookies — Orange",
    description: "Quais cookies o site Orange usa, para que servem e como recusar a medição.",
    url: "/cookies",
    siteName: "Orange",
    locale: "pt_BR",
    type: "article",
  },
};

export default function CookiesPage() {
  return (
    <SiteInfoPage
      eyebrow="POLÍTICA DE COOKIES"
      title="O que guardamos no seu navegador."
      intro="Esta página lista tudo o que o site da Orange grava no seu navegador: para que serve, quanto tempo fica e o que você pode recusar."
    >
      <section>
        <h2>Resumo</h2>
        <p>
          Dividimos em duas partes. Os cookies <strong>necessários</strong> fazem o login e a verificação em
          duas etapas funcionarem: sem eles não existe área de conta, então não dependem de permissão. Os de{" "}
          <strong>medição</strong> (Pixel da Meta e Google Analytics) servem para entender quais campanhas
          trazem gente nova, e <strong>só são carregados se você aceitar</strong> no aviso que aparece na
          primeira visita. Recusar não limita nada no site.
        </p>
        <p>
          Quem só navega pelas páginas públicas e recusa a medição não recebe nenhum cookie.
        </p>
      </section>

      <section>
        <h2>Sua escolha agora</h2>
        <CookiePreferences />
        <p>
          A escolha fica guardada no seu navegador por 12 meses. Depois disso perguntamos de novo. Limpar os
          dados do site também apaga a resposta e faz o aviso voltar.
        </p>
      </section>

      <section>
        <h2>Cookies necessários</h2>
        <p>
          São cookies próprios, do domínio <code>bebaorange.com</code>, com as marcações <code>HttpOnly</code>{" "}
          (nenhum script da página consegue lê-los), <code>SameSite=Lax</code> e <code>Secure</code> em
          produção. Criados apenas quando você entra na conta.
        </p>
        <table>
          <thead>
            <tr>
              <th>Cookie</th>
              <th>Para que serve</th>
              <th>Duração</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><code>orange_session</code></td>
              <td>Mantém você conectado depois do login, para não pedir a senha em cada página.</td>
              <td>12 horas, ou até sair da conta</td>
            </tr>
            <tr>
              <td><code>orange_mfa_challenge</code></td>
              <td>Liga o pedido de login ao código da verificação em duas etapas.</td>
              <td>Alguns minutos, até concluir a verificação</td>
            </tr>
            <tr>
              <td><code>orange_oauth_google</code></td>
              <td>Protege o login com Google contra pedidos falsificados (guarda o <em>state</em>, o <em>nonce</em> e o verificador PKCE da tentativa em andamento).</td>
              <td>Alguns minutos, até o login terminar</td>
            </tr>
          </tbody>
        </table>
        <p>
          Recusá-los só é possível pelo navegador, e isso impede o login — a navegação nas páginas públicas
          continua funcionando.
        </p>
      </section>

      <section>
        <h2>Cookies de medição (precisam da sua permissão)</h2>
        <p>
          Entram apenas depois de você aceitar. São de terceiros: a Meta e o Google recebem dados de
          navegação, como páginas visitadas, dispositivo, endereço IP e os eventos de cadastro e de compra.
          Nunca enviamos sua senha, o conteúdo das suas mensagens de atendimento nem os dados de pagamento.
        </p>
        <table>
          <thead>
            <tr>
              <th>Cookie</th>
              <th>Quem grava</th>
              <th>Para que serve</th>
              <th>Duração</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><code>_ga</code>, <code>_ga_&lt;id&gt;</code></td>
              <td>Google Analytics 4</td>
              <td>Distingue visitantes e sessões para contar visitas e conversões.</td>
              <td>Até 2 anos</td>
            </tr>
            <tr>
              <td><code>_gid</code></td>
              <td>Google Analytics 4</td>
              <td>Distingue visitantes no curto prazo.</td>
              <td>24 horas</td>
            </tr>
            <tr>
              <td><code>_fbp</code></td>
              <td>Meta (Facebook/Instagram)</td>
              <td>Liga a visita às campanhas da Meta e mede cadastros e compras.</td>
              <td>Até 3 meses</td>
            </tr>
          </tbody>
        </table>
        <p>
          Ao recusar, apagamos os cookies de medição deste domínio que ainda estiverem no seu navegador.
          Cookies gravados pela Meta ou pelo Google em domínios deles só podem ser removidos nas
          configurações do navegador ou nas contas dessas empresas.
        </p>
        <p>
          Políticas de quem recebe esses dados:{" "}
          <a href="https://policies.google.com/privacy?hl=pt-BR" rel="noreferrer">Google</a> e{" "}
          <a href="https://www.facebook.com/privacy/policy/" rel="noreferrer">Meta</a>. Você também pode
          ajustar anúncios em <a href="https://myadcenter.google.com/" rel="noreferrer">Meu Centro de Anúncios</a>{" "}
          e nas preferências de anúncios da sua conta Meta.
        </p>
      </section>

      <section>
        <h2>Armazenamento local do navegador</h2>
        <p>
          Além dos cookies, o site guarda algumas informações no armazenamento local. Elas ficam no seu
          aparelho e, exceto quando indicado, não são enviadas a ninguém.
        </p>
        <table>
          <thead>
            <tr>
              <th>Chave</th>
              <th>Para que serve</th>
              <th>Duração</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><code>orange-tema</code></td>
              <td>Lembra se você escolheu o tema claro ou escuro.</td>
              <td>Até limpar os dados do site</td>
            </tr>
            <tr>
              <td><code>orange-consent</code></td>
              <td>Guarda sua resposta ao aviso de cookies, para não repetir a pergunta.</td>
              <td>12 meses</td>
            </tr>
            <tr>
              <td><code>orange:lead-source</code></td>
              <td>
                Guarda os parâmetros <code>utm_*</code> do link pelo qual você chegou e o site de origem.
                É medição de primeira parte: fica no aparelho e só é enviada à Orange junto do cadastro, se
                você criar uma conta, para sabermos qual divulgação trouxe você. Não vai para a Meta nem
                para o Google.
              </td>
              <td>30 dias</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section>
        <h2>Pagamento e outros serviços</h2>
        <p>
          O pagamento da pré-venda acontece no <strong>Mercado Pago</strong>: ao continuar para o pagamento
          você sai do nosso site e passa a valer a política de cookies deles. A Orange não recebe nem guarda
          o número do seu cartão.
        </p>
        <p>
          O login com Google acontece no site do Google, sob a política dele; de volta, a Orange recebe
          apenas a identificação da conta, o e-mail e, quando disponível, o nome. As fontes tipográficas são
          servidas pelo nosso próprio domínio, então nenhum pedido vai ao Google Fonts durante a navegação.
        </p>
      </section>

      <section>
        <h2>Como apagar o que já está guardado</h2>
        <ul>
          <li><strong>Chrome:</strong> Configurações → Privacidade e segurança → Cookies e dados de sites.</li>
          <li><strong>Firefox:</strong> Configurações → Privacidade e Segurança → Cookies e dados de sites.</li>
          <li><strong>Safari:</strong> Ajustes → Safari → Avançado → Dados de sites.</li>
          <li><strong>Edge:</strong> Configurações → Cookies e permissões do site → Gerenciar e excluir cookies.</li>
        </ul>
        <p>
          Limpar os dados de <code>bebaorange.com</code> remove de uma vez os cookies e as informações
          locais listadas aqui. Sair da conta pelo botão de logout apaga os cookies de sessão e invalida a
          sessão também no servidor.
        </p>
      </section>

      <section>
        <h2>Base legal</h2>
        <p>
          Os cookies de sessão, de verificação em duas etapas e de login social são necessários para
          executar o serviço que você pediu ao criar a conta e entrar (LGPD, Lei nº 13.709/2018, art. 7º,
          incisos V e IX), e por isso não dependem de consentimento prévio.
        </p>
        <p>
          Os cookies de medição dependem do seu <strong>consentimento</strong> (art. 7º, inciso I), que você
          dá no aviso, pode recusar sem prejuízo e pode retirar a qualquer momento nesta página.
        </p>
      </section>

      <section>
        <h2>Contato e atualizações</h2>
        <p>
          Dúvidas e pedidos sobre cookies e dados pessoais:{" "}
          <a href="mailto:orange@bebaorange.com?subject=Pol%C3%ADtica%20de%20Cookies">orange@bebaorange.com</a>. Veja
          também a página de <a href="/privacidade">Privacidade</a> e os <a href="/termos">Termos de uso</a>.
        </p>
        <p>
          Mudanças nesta política passam a valer a partir da publicação aqui. Se passarmos a usar cookies de
          finalidade nova, pediremos sua permissão novamente antes. Atualizada em 5 de dezembro de 2026.
        </p>
      </section>
    </SiteInfoPage>
  );
}
