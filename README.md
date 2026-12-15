<div align="center">

<img src="public/orange-logo-512.png" alt="Orange" width="112">

# Orange

**Suco de laranja com colágeno, gelado, em Brasília: na garrafa que volta pra você.**

Site, contas de cliente, painel administrativo e API da Orange.

[![Site](https://img.shields.io/badge/site-app.bebaorange.com-FF6A00?style=for-the-badge)](https://app.bebaorange.com)
[![API](https://img.shields.io/badge/api-online-1A1410?style=for-the-badge)](https://api-app.bebaorange.com/api/health)

![Next.js](https://img.shields.io/badge/Next.js_15-000?logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React_19-20232A?logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![PHP](https://img.shields.io/badge/PHP_8.3-777BB4?logo=php&logoColor=white)
![MariaDB](https://img.shields.io/badge/MariaDB-003545?logo=mariadb&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-000?logo=threedotjs&logoColor=white)
![Hostinger](https://img.shields.io/badge/Hostinger-673DE6?logo=hostinger&logoColor=white)

[Visão geral](#-visão-geral) ·
[Novidades](#-novidades) ·
[Rodando local](#-rodando-local) ·
[API](#-api) ·
[Deploy](#-deploy) ·
[Roadmap](#-roadmap)

</div>

---

## 🍊 Visão geral

Um **site estático em Next.js** e uma **API em PHP**, feitos para rodar em hospedagem compartilhada, sem Node.js em produção.

```mermaid
flowchart LR
    U(["📱 Cliente / equipe"]) -->|HTTPS| F["🌐 Site Next.js estático<br/>app.bebaorange.com"]
    F -->|"fetch /api/* (cookies)"| A["⚙️ API PHP<br/>api-app.bebaorange.com"]
    A --> D[("🗄️ MariaDB")]
    A -->|SMTP| E["✉️ E-mails<br/>confirmação · boas-vindas · comunicados"]
    A -->|OAuth + PKCE| G["🔐 Google"]
    F -.->|"opcional, no build"| M["📈 Meta Pixel / GA4"]
```

| | O que tem |
|---|---|
| **Site** | Página inicial com garrafa 3D, Sobre, Contato, Privacidade e Termos, servidor MCP público |
| **Contas** | Cadastro com confirmação por e-mail, login com Google, recuperação de senha, MFA (TOTP) opcional |
| **Central do cliente** | Dados da conta, chamados e mensagens com a equipe |
| **Painel adm** | Clientes, planos, chamados, comunicados por e-mail (modelos prontos ou **HTML próprio** com prévia e envio de teste) e teste de SMTP |
| **E-mails** | Confirmação com **cupom de 10%**, boas-vindas, redefinição de senha e descadastro em um clique |

---

## ✨ Novidades

### Dezembro de 2026

- **Planos lado a lado no celular.** A grade dos planos virou carrossel com rolagem nativa (scroll-snap) e indicador: os cards ficam um ao lado do outro e o próximo aparece pela borda, em vez de três cards empilhados. O catálogo saiu da página e virou [`src/lib/planos.ts`](src/lib/planos.ts).
- **"Assinar" leva para o cadastro.** O botão do plano abria o app de e-mail; agora vai para `/cadastro?plano=<slug>` e a tela de cadastro mostra o plano escolhido. A escolha fica guardada no aparelho e reaparece na área do cliente.
- **Área do cliente em três abas.** Atendimento, **Meus pedidos** (`GET /api/orders/mine`) e **Minha conta** (nome e WhatsApp em `PATCH /api/auth/me`, troca de senha, MFA, reenvio da confirmação de e-mail e um resumo do que falta para a conta ficar completa). No celular a lista de chamados e a conversa se alternam, como num app de mensagens.
- **Sem o suco derramando no celular.** A camada laranja que cobre a tela inteira antes dos planos agora só roda em tela grande, e ganhou uma trava de tempo para nunca deixar a seção invisível se os eventos da animação não vierem.
- **Cookies e LGPD.** Página [`/cookies`](src/app/cookies/page.tsx) com as tabelas por categoria, aviso de consentimento e preferências. O GA4 e o Pixel da Meta só carregam depois do aceite.
- **Cabeçalhos de segurança e SEO.** CSP, HSTS, COOP e `noindex` nas páginas de conta no [`public/.htaccess`](public/.htaccess); `title` com modelo, Open Graph por página e imagem de compartilhamento gerada no build.

### Novembro de 2026

- **E-mails dentro das regras da ANVISA.** O pôster de boas-vindas foi refeito e os textos dos e-mails não dizem mais "sem açúcar", "100% suco natural" nem "sem conservante", porque o produto tem colágeno. O HTML que gera o pôster fica em [`backend-php/email-assets/`](backend-php/email-assets/).
- **Cupom para quem entra com Google.** Contas criadas ou confirmadas pelo Google agora recebem o e-mail de boas-vindas com os 10% OFF, como no cadastro por e-mail.
- **MFA opcional.** Clientes que entram com Google vão direto para a Central, e o MFA continua disponível para quem quiser ativar.
- **Comunicados em HTML.** No painel dá para colar um layout HTML próprio, ver a prévia e mandar um teste para si mesmo antes de disparar.
- **Medição pronta.** O Pixel da Meta e o GA4 entram com eventos de `cadastro` e `compra`. Ficam desligados até os IDs serem definidos no build.
- **Repositório igual à produção.** Os e-mails que tinham sido editados direto no servidor agora estão no Git.

---

## 🗂️ Estrutura

```text
orange-site/
├── src/                  # 🌐 Site Next.js (o que vai para produção)
│   ├── app/              #    páginas: início, cadastro, login, central, admin…
│   ├── components/       #    interface, painéis, hero 3D, medição
│   ├── lib/              #    API client, analytics, hooks
│   └── styles/
├── public/               # imagens, modelos 3D (.glb), app web (Expo)
├── backend-php/          # ⚙️ API de produção
│   ├── src/              #    auth, OAuth, admin, suporte, comunicados, mailer
│   ├── email-assets/     #    fonte do pôster de e-mail (HTML → JPG)
│   ├── migrations/       #    SQL incremental
│   ├── tests/self-test.php
│   └── schema.sql
├── frontend/  backend/   # 🗃️ versões antigas (Node/NestJS), só como referência
└── out/                  # export estático gerado pelo build
```

> [!NOTE]
> Em produção, use apenas **`src/` + `public/`** (site) e **`backend-php/`** (API). As pastas `frontend/` e `backend/` são legado.

---

## 🚀 Rodando local

**Requisitos:** Node.js 20+, PHP 8.3+ com `pdo_mysql`, `openssl` e `mbstring`, e um MariaDB/MySQL local para testar a API completa.

```powershell
# Site
npm ci
npm run dev                      # http://localhost:3000

# API
cd backend-php
php -S localhost:4000            # o site usa essa porta em dev
```

### Build de produção

```powershell
$env:NEXT_PUBLIC_BACKEND_URL = "https://api-app.bebaorange.com"
npm run build                    # gera out/
```

<details>
<summary><b>📈 Medição: Meta Pixel e GA4</b></summary>

Como o site é estático, os IDs são lidos **no momento do build** e não pelo painel da Hostinger. Sem IDs, nenhum script externo é carregado.

```powershell
$env:NEXT_PUBLIC_META_PIXEL_ID = "123456789012345"
$env:NEXT_PUBLIC_GA_ID         = "G-XXXXXXXXXX"
npm run build
```

Também dá para usar `.env.production.local` (modelo em [`.env.example`](.env.example)).

| Evento | Quando | Meta | GA4 |
|---|---|---|---|
| `page_view` | toda troca de página | `PageView` | `page_view` |
| `cadastro` | cadastro por e-mail concluído | `CompleteRegistration` | `sign_up` |
| `compra` | pedido aparece **pago** em `/kit-founders/pedido/` (volta do Mercado Pago) | `Purchase` | `purchase` |

A compra é medida em [`src/components/kit-founders-orders.tsx`](src/components/kit-founders-orders.tsx), e não no retorno do checkout: o retorno não prova pagamento nenhum — quem marca `PAID` é o webhook. O `trackCompra` guarda o código do pedido no `localStorage`, então a tela recarregando a cada 8 s não conta a mesma compra duas vezes.

Sem ID, nada é coletado **em silêncio**: por isso a tela de Métricas do painel avisa quando o build saiu sem os IDs.

> No GA4, em *Fluxos de dados › Medição otimizada*, desligue **"Mudanças de página com base no histórico do navegador"**. Se ficar ligada, as visualizações contam em dobro.

Código: [`src/lib/analytics.ts`](src/lib/analytics.ts) e [`src/components/analytics.tsx`](src/components/analytics.tsx).

</details>

<details>
<summary><b>🔧 Configuração privada da API</b></summary>

O PHP não lê `.env`. Copie [`backend-php/config.example.php`](backend-php/config.example.php) para **`orange-config.php` fora do `public_html`** e preencha:

```text
DB_HOST / DB_PORT / DB_NAME / DB_USER / DB_PASSWORD
FRONTEND_URL=https://app.bebaorange.com
COOKIE_DOMAIN=.bebaorange.com
API_URL=https://api-app.bebaorange.com
SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASSWORD / SMTP_FROM
GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET
MFA_ENCRYPTION_KEY   # 32 bytes, nunca troque com MFA ativo
NODE_ENV=production
```

**Administrador inicial:** defina `SEED_ADMIN_USERS` (JSON) no arquivo privado, rode `php backend-php/seed-admin.php` uma vez e depois apague as credenciais.

**Google Cloud:** origem `https://app.bebaorange.com` e redirect `https://api-app.bebaorange.com/api/auth/oauth/google/callback`.

</details>

---

## 🔌 API

Base: `https://api-app.bebaorange.com`

<details>
<summary><b>Ver endpoints</b></summary>

| Método | Rota | Para quê |
|---|---|---|
| `GET` | `/api/health` | Saúde da API e do banco |
| `POST` | `/api/auth/register` | Cadastro (manda o e-mail de confirmação) |
| `POST` | `/api/auth/email/verify` · `/email/resend` | Confirmar e-mail / reenviar link |
| `POST` | `/api/auth/login` · `/logout` | Entrar / sair |
| `GET` | `/api/auth/me` | Sessão atual |
| `PATCH` | `/api/auth/me` | Cliente edita o próprio nome e WhatsApp (tela "Minha conta") |
| `POST` | `/api/auth/password/forgot` · `/reset` | Redefinir senha |
| `POST` | `/api/auth/password/change` | Trocar a senha com a sessão aberta (derruba as outras sessões) |
| `POST` | `/api/auth/account/delete` · `/delete/cancel` | Cliente marca ou cancela a exclusão da própria conta (pede senha + MFA e a palavra `APAGAR`) |
| `POST` | `/api/auth/account/export` | Cópia dos dados da própria conta em JSON (pede senha + MFA) |
| `POST` | `/api/auth/email/change` · `/change/confirm` · `/change/cancel` | Troca do e-mail de entrada. `confirm` é a única sem sessão: o link abre na caixa nova |
| `GET` `POST` | `/api/auth/sessions` · `/sessions/revoke-others` | Aparelhos conectados e "sair dos outros" |
| `GET` | `/api/admin/broadcasts/whatsapp-audience` | Quem aceitou receber novidades no WhatsApp (nome e número, para o painel montar o `wa.me`) |
| `POST` | `/api/auth/mfa/setup` · `/enable` · `/disable` · `/verify-login` | MFA |
| `GET` | `/api/auth/oauth/providers` · `/oauth/google` | Login com Google |
| `GET` `POST` | `/api/support/tickets` | Chamados do cliente |
| `GET` `PATCH` | `/api/admin/customers` | Clientes 🔒 |
| `GET` `POST` `PATCH` `DELETE` | `/api/admin/plans` | Planos 🔒 |
| `GET` `PATCH` | `/api/admin/operations/tickets` | Atendimento 🔒 |
| `GET` `POST` | `/api/admin/broadcasts` · `/preview` · `/test` · `/:id/send` | Comunicados 🔒 |
| `GET` | `/api/admin/smtp-check` | Diagnóstico de e-mail 🔒 (botão em *E-mails › Testar o servidor de e-mail*) |
| `GET` | `/api/products/kit-founders` · `/image` | Produto da pré-venda (preço, parcelas, foto, vendidos) |
| `POST` | `/api/checkout` | Compra do Kit Founders: cria o pedido e devolve o link do Mercado Pago (exige conta de cliente) |
| `GET` | `/api/orders/mine` | Pedidos do cliente logado |
| `POST` | `/api/payments/webhook?gateway=mercadopago` | Notificação de pagamento do Mercado Pago (assinada) |
| `GET` `PATCH` `POST` `DELETE` | `/api/admin/products/kit-founders` · `/image` | Preço, parcelas, à venda, limite e foto do kit 🔒 |
| `POST` | `/mcp` | Servidor MCP público (só leitura) |

🔒 = exige sessão de administrador.

</details>

**Segurança:** senhas com `password_hash`, sessão em cookie `HttpOnly` com `SameSite=Lax`, CORS limitado ao site, limite de tentativas por IP no banco, OAuth com state, nonce e PKCE, e `src/`, `logs/`, `tests/`, `migrations/` e `tools/` bloqueados na web. A API também manda HSTS, `nosniff`, `X-Frame-Options: DENY` e `Referrer-Policy: no-referrer` em toda resposta (no `.htaccess`, para valer também nos 403).

`POST`, `PATCH` e `DELETE` exigem o cabeçalho `Origin` igual a `FRONTEND_URL` — **ausente também é recusado** (403 `Origem não autorizada`). Como a API fica em outro subdomínio, todo pedido do site é cross-origin e o navegador sempre manda o cabeçalho. Duas rotas ficam fora, porque não vêm de navegador e se autenticam sozinhas: `POST /api/payments/webhook` (assinatura HMAC do gateway) e `/api/email/unsubscribe` (token assinado no link). Ao integrar um novo gateway ou chamar a API por script, mande `Origin` ou acrescente a rota a essa lista em `index.php`.

Resposta de erro 500 traz só um código aleatório (`código 19802C`). O motivo real — linha do arquivo, código do MySQL, mensagem do PDO — fica no log privado em `orange-api-logs/`, acima do `public_html`, na mesma linha daquele código. Peça o código à pessoa e procure por ele no log.

### Aceite das políticas e exclusão de conta

`POST /api/auth/register` exige `acceptedTerms: true` e guarda `termsAcceptedAt` e `termsVersion` (`ORANGE_TERMS_VERSION` em `src/account.php`). O cadastro pelo Google registra o mesmo aceite: a tela só libera aquele botão depois da caixa marcada. **Ao publicar uma versão nova dos Termos, mude a constante** — as contas antigas continuam com a versão que aceitaram, que é o motivo de guardar isso.

A exclusão de conta é um direito da LGPD e por isso não depende de abrir chamado. Ela **não apaga na hora**: marca a data para 30 dias à frente (`ORANGE_ACCOUNT_DELETION_DAYS`) e manda um e-mail. Durante o prazo a conta funciona normalmente e a pessoa pode cancelar na própria tela — é assim que quem não pediu a exclusão descobre e desfaz.

Quem apaga de verdade é `tools/purgar-contas.php`, só CLI, feito para o cron do servidor (uma vez por dia):

```
/opt/alt/php83/usr/bin/php /home/<usuario>/domains/api-app.bebaorange.com/public_html/tools/purgar-contas.php
```

O login e a leitura de sessão também apagam a conta vencida ao encontrá-la, então a exclusão acontece mesmo se o cron parar. Rodar duas vezes no mesmo dia não faz diferença.

A purga apaga a conta e, pela chave estrangeira, as sessões, os tokens, as contas do Google ligadas, os chamados e as mensagens. **Pedidos e cupons usados ficam**, por obrigação fiscal, com `userId` nulo e nome, e-mail e telefone substituídos por um marcador derivado do id (aleatório, não do e-mail — não há como voltar atrás). `email_unsubscribes` não é tocada de propósito: se o endereço saísse de lá, um comunicado futuro poderia alcançar de novo quem pediu para sair.

### Exportar os dados, trocar o e-mail e ver os aparelhos

As três ficam em `src/account.php`, ao lado da exclusão, e **todas pedem a senha de novo** no mesmo pedido (`orange_confirm_password`) — não uma sessão elevada por minutos. O motivo está escrito lá: assim não existe janela em que um clique num aparelho destravado entrega a conta.

**Exportar** (`POST /api/auth/account/export`) devolve conta, pedidos, atendimentos com as mensagens, cupons, e-mails enviados e sessões. Ficam de fora, de propósito: `passwordHash`, `mfaSecret`, `mfaPendingSecret`, `mfaBackupCodes` (credenciais) e as mensagens `kind = NOTE` (nota interna da equipe, não é dado da pessoa). O navegador transforma a resposta em arquivo; a API não monta download.

**Trocar o e-mail** tem três rotas porque são três momentos. `change` guarda o endereço em `users.pendingEmail` e manda o link **para o endereço novo**, mais um aviso para o antigo — é esse aviso que denuncia uma troca que a pessoa não pediu, que é como se rouba uma conta. `change/confirm` **não exige sessão** (o link abre na caixa nova, talvez em outro aparelho), confere de novo se o endereço continua livre, troca, e **derruba todas as sessões**. `change/cancel` descarta o pendente. Os tokens ficam em `email_change_tokens`, tabela separada de `email_verification_tokens` para que um link de troca nunca sirva como confirmação de cadastro.

**Aparelhos conectados** lê `auth_sessions`, que agora guarda `userAgent`, `ip` e `lastSeenAt`. O `userAgent` é texto que o cliente manda: só sai pela API através de `orange_session_device`, que devolve rótulos de uma lista fixa ("Chrome no Android"), nunca o texto recebido. `lastSeenAt` só é gravado quando passa de 5 minutos, para não virar um `UPDATE` em toda requisição autenticada. O `tokenHash` nunca sai da API: ele equivale à senha da sessão.

### Novidades do site (patch notes)

As entradas ficam em `src/lib/novidades.ts`, como dado — nascem junto com o commit que descrevem. De lá saem os três usos, sem reescrever o texto: a página pública `/novidades`, o rascunho do e-mail em **Comunicados** (`rascunhoDeEmail`) e a mensagem do WhatsApp (`mensagemWhatsapp`).

`importante: true` é a única coisa que decide se vale avisar alguém, e só as importantes aparecem no painel. **Ajuste de layout, correção de CSS e troca de texto não são importantes** — avisar a cada um treina as pessoas a ignorar nossos avisos. Importante é o que muda o que a pessoa pode fazer, o que guardamos sobre ela, ou como ela fala com a Orange.

O e-mail reaproveita os Comunicados inteiros (fila, lotes, descadastro): o botão só preenche o rascunho na categoria `UPDATE`, e o envio continua passando por prévia, teste e confirmação.

O WhatsApp **não tem API**: o painel monta o texto e o link `wa.me`, e uma pessoa abre cada conversa — o mesmo que o atendimento já faz em `support.php`. Quem aparece na lista é só quem marcou `users.whatsappNews`, que **começa desligado**. Ter o número não basta, e isso é deliberado: o número é pedido para falar de pedidos e atendimento, é o que a tela da conta promete, e usar a base inteira para novidade quebraria essa promessa. Apagar o número desliga o aceite junto, e quem pediu para sair da lista de e-mail fica de fora dos dois canais.

---

## 📦 Deploy

Os dois sites ficam na **Hostinger** (hospedagem compartilhada).

| Destino | O que publicar | Depois |
|---|---|---|
| `app.bebaorange.com` | conteúdo de **`out/`** (após `npm run build`) | abrir `/`, `/cadastro` e `/login` |
| `api-app.bebaorange.com` | conteúdo de **`backend-php/`** + pasta `email/` (imagens dos e-mails) | `GET /api/health` → `{"status":"ok"}` |

> [!WARNING]
> - O deploy **substitui o site inteiro**. Na API, leve junto a pasta `email/` com `poster-boas-vindas.jpg` e `gomo-acenando.png`.
> - Migrations rodam **à mão**, no phpMyAdmin, **depois de um backup**. A API nunca altera o banco sozinha. Em alternativa, `tools/migrar.php <arquivo.sql> <tabela[.coluna],...>` roda uma migration de `migrations/` pelo cron do servidor (só CLI, bloqueada na web, resumo numa linha em `orange-api-logs/migrar.log`) — útil quando a migration só acrescenta coluna ou tabela com `IF NOT EXISTS`. O segundo argumento lista o que precisa existir depois, e o resumo sai como `INCOMPLETA` se faltar algum: sem ele a saída diria `OK` mesmo que o `ALTER` tivesse passado batido.
> - Rode as migrations **no banco que está em `DB_NAME`** no `orange-config.php` do servidor. A conta tem outros bancos (inclusive o do backend antigo), e o que aparece ligado ao domínio no hPanel não é necessariamente o da API.
> - Publique a API **só depois** das migrations: o código novo lê as colunas novas em toda sessão e, sem elas, o login cai. Vale para `2026-12-08-14` (`users.termsAcceptedAt` e companhia) para `2026-12-13-01` (`users.pendingEmail`, `email_change_tokens`, `auth_sessions.userAgent/ip/lastSeenAt`) e para `2026-12-13-02` (`users.whatsappNews`). Quando a migration só pode rodar a partir do servidor, publique antes uma cópia da API **atual** com `tools/migrar.php` dentro (`git archive <commit-publicado> backend-php`), rode a migration, e só então publique o código novo — assim não existe janela com o login quebrado.
> - Se a importação de um `.sql` parar no meio, cole o SQL na aba **SQL** em vez de importar o arquivo, e confira na API (as rotas públicas `/api/pickup-points` e `/api/coupons/validate` dão `DB42S02` enquanto falta tabela).

<details>
<summary><b>🗄️ Migrations do painel adm e da loja</b></summary>

Ordem: `2026-11-28-01` permissões e auditoria · `03` cupons · `04` origem dos cadastros (UTM) · `05` pedidos · `07` histórico de e-mails · `09` pontos de retirada · `2026-11-29-10` produtos e checkout · `11` atendimento ao vivo e bot · `12` segurança da equipe, protocolo e WhatsApp · `13` aviso por e-mail da resposta do atendimento (todas podem rodar de novo sem erro). Passo a passo completo em [DEPLOY-HOSTINGER.md](DEPLOY-HOSTINGER.md).

**Pagamento (Mercado Pago):** no `orange-config.php` do servidor, `MERCADOPAGO_ACCESS_TOKEN` (Suas integrações › Credenciais de produção) e `MERCADOPAGO_WEBHOOK_SECRET` (Suas integrações › Webhooks, cadastrando `https://api-app.bebaorange.com/api/payments/webhook?gateway=mercadopago` com o evento *Pagamentos*). Sem o token, a página do kit avisa que o pagamento não está disponível; sem o segredo, o pedido não muda para pago sozinho. O Kit Founders começa **fora de venda**: ligue em Painel › Kit Founders depois de conferir preço e foto.

A `00` é só para um banco criado pelo backend antigo (sem `users.emailVerified`); o próprio arquivo explica como conferir. Uma instalação nova usa só o `schema.sql`, que já inclui tudo.

Para conferir depois (deve voltar **sem nenhuma linha**):

```sql
SELECT t.nome FROM (SELECT 'audit_log' nome UNION ALL SELECT 'coupons' UNION ALL SELECT 'coupon_redemptions'
  UNION ALL SELECT 'orders' UNION ALL SELECT 'payment_events' UNION ALL SELECT 'email_log'
  UNION ALL SELECT 'pickup_points' UNION ALL SELECT 'machines' UNION ALL SELECT 'machine_restocks') t
WHERE NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = t.nome);
```

</details>
> - Não edite arquivos direto no servidor. Mude no Git e publique, para produção e repositório não se separarem.

<details>
<summary><b>🧪 Checagens antes de publicar</b></summary>

```powershell
npx tsc --noEmit
npm run build
php backend-php/tests/self-test.php
Get-ChildItem backend-php -Filter *.php -Recurse | ForEach-Object { php -l $_.FullName }
```

</details>

---

## 🗺️ Roadmap

As prioridades ficam no Notion, em **Orange · Prioridades de programação**, ordenadas pelo impacto em vender logo.

- [ ] Erro do site ao abrir no celular — conferir no aparelho depois dos ajustes de celular (planos em carrossel, suco derramando desligado no celular, títulos que não cortam mais) e, se ainda houver erro, anotar o que aparece no console
- [ ] Textos do site e planos novos (Campus, Plano 8, Plano 12, avulso) sem termos proibidos
- [ ] Pré-venda do Kit Founders com Pix/cartão
- [ ] Ativar Meta Pixel e GA4 com os IDs reais e aviso de cookies
- [ ] API do app (PHP): login por celular, assinatura, carteira e pagamentos
- [ ] Painel adm: cupons, exportar CSV, métricas de origem dos leads e pedidos da pré-venda
- [x] E-mails sem termos proibidos pela ANVISA
- [x] Cupom de boas-vindas para quem entra com Google
- [x] Comunicados com HTML próprio, prévia e teste

---

<div align="center">

Feito em Brasília 🍊 · © Orange. Consulte o proprietário antes de redistribuir ou usar comercialmente este código.

</div>
