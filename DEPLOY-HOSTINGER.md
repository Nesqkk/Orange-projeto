# Deploy da Orange na Hostinger

São dois sites na hospedagem compartilhada, **sem Node.js em produção**:

| Site | O que vai | Origem |
|---|---|---|
| `api-app.bebaorange.com` | API em PHP 8.3 | pasta `backend-php/` + pasta `email/` (imagens dos e-mails) |
| `app.bebaorange.com` | site estático | pasta `out/`, gerada por `npm run build` |

> [!CAUTION]
> As pastas `backend/` (NestJS + Prisma) e `frontend/` do repositório são do **backend antigo** e não vão mais para a produção.
> O banco dele (`u734493256_D0vHv`) aparece ligado ao domínio da API no hPanel, mas **a API usa `u734493256_orangeofc`**
> (confira sempre o `DB_NAME` no `orange-config.php`, que fica acima do `public_html`).

## Ordem de um deploy

1. **Checagens locais**
   ```powershell
   npx tsc --noEmit
   npm run build
   php backend-php/tests/self-test.php
   Get-ChildItem backend-php -Filter *.php -Recurse | ForEach-Object { php -l $_.FullName }
   ```
   No Windows, se o PHP local não carregar as extensões, rode o teste com
   `php -d extension_dir="<pasta do php>\ext" -d extension=openssl -d extension=mbstring backend-php/tests/self-test.php`.

2. **Backup do banco** no phpMyAdmin (`u734493256_orangeofc` → Exportar).

3. **Migrations novas**, no mesmo banco, **antes** de publicar a API. O código novo lê as colunas novas em toda sessão: sem elas, o login cai.
   - Rode na ordem do nome do arquivo (`backend-php/migrations/`), só as que ainda não rodaram.
   - Importe o arquivo inteiro ou cole tudo na aba **SQL**. Os arquivos usam `IF NOT EXISTS`/`INSERT IGNORE` e podem rodar de novo sem estragar nada.
   - Se a importação parar no meio, rode de novo o arquivo inteiro.

4. **Pacote da API**, montado em `.deploy/api/` (fora do Git, em `.git/info/exclude`; o deploy da Hostinger recusa pastas em `AppData`):
   ```powershell
   Remove-Item -Recurse -Force .deploy\api -ErrorAction SilentlyContinue
   New-Item -ItemType Directory -Force .deploy\api | Out-Null
   git archive HEAD backend-php | tar -x -C .deploy\api --strip-components=1
   ```
   Copie para `.deploy\api\email\` as imagens `poster-boas-vindas.jpg` e `gomo-acenando.png`
   (estão no deploy anterior ou em `https://api-app.bebaorange.com/email/`). O deploy **substitui o site inteiro**: sem essa pasta, os e-mails ficam sem imagem.
   `git archive HEAD` publica só o que tem commit: alteração sem commit não vai.

5. **Publicar a API** (`.deploy/api` em `api-app.bebaorange.com`) e conferir:
   - `GET https://api-app.bebaorange.com/api/health` → `{"status":"ok","database":"connected"}`
   - `GET /api/auth/me` com cookie `orange_session` falso → `401`. Se vier `DB42S22`, falta coluna (migration não rodou nesse banco).
   - `GET /api/support/info` → `200` com `botName`. `DB42S02` = falta tabela.

6. **Publicar o site**: conteúdo de `out/` em `app.bebaorange.com`. Conferir `/`, `/login`, `/central-de-operacoes` e `/admin`.

## Configuração privada da API

`orange-config.php` fica **acima** do `public_html` (nunca no repositório). Modelo em `backend-php/config.example.php`.
Não troque a senha do banco no hPanel sem atualizar `DB_PASSWORD` nesse arquivo: a API cai com `DB1045`.

## Migrations até agora

| Arquivo | O que faz |
|---|---|
| `2026-11-28-00` | só para banco criado pelo backend antigo (o arquivo explica como conferir) |
| `2026-11-28-01` | níveis da equipe, permissões e auditoria |
| `2026-11-28-03` · `04` · `05` · `07` · `09` | cupons · origem dos cadastros · pedidos · histórico de e-mails · pontos de retirada |
| `2026-11-29-10` | produtos e checkout do Kit Founders |
| `2026-11-29-11` | atendimento ao vivo, bot, respostas rápidas e configurações do suporte |
| `2026-11-29-12` | segurança da equipe (senha provisória, MFA obrigatório, confirmação de senha), protocolo e WhatsApp nos chamados |
| `2026-11-29-13` | aviso por e-mail ao cliente quando a equipe responde (presença na conversa e controle de repetição) |

Uma instalação nova usa só o `schema.sql`, que já inclui todas.

## Depois de publicar o atendimento (11 e 12)

- O bot começa **desligado**: revise as respostas em Painel › Atendimento › Bot e ligue.
- Contas da equipe que já existiam não foram obrigadas a nada. Para exigir as 2 etapas delas, use Equipe › Editar, ou no phpMyAdmin:
  `UPDATE users SET mfaRequired = true WHERE role = 'ADMIN' AND adminLevel IN ('MANAGER', 'STAFF');`
- Gerentes com permissões já salvas não ganham "Configurar atendimento" sozinhos: libere em Equipe.
