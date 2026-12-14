-- Troca do e-mail da conta, exportação de dados e lista de sessões abertas.
--
-- Rodar ANTES de publicar a API desta versão: orange_auth_user passa a ler
-- u.pendingEmail em toda requisição autenticada, e orange_create_session passa a
-- gravar userAgent/ip/lastSeenAt. Publicar a API antes disto quebra o login de todo
-- mundo. Idempotente: pode rodar de novo sem efeito.

-- Endereço novo esperando confirmação. Fonte única da verdade: o token em
-- email_change_tokens só prova que a pessoa abre a caixa nova, não guarda o endereço.
ALTER TABLE `users`
  ADD COLUMN IF NOT EXISTS `pendingEmail` VARCHAR(191) NULL AFTER `emailVerified`;

-- Tabela própria, e não uma coluna em email_verification_tokens, para que um link de
-- troca nunca possa ser usado como link de confirmação do cadastro (e vice-versa).
CREATE TABLE IF NOT EXISTS `email_change_tokens` (
  `id` VARCHAR(191) NOT NULL,
  `tokenHash` CHAR(64) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `usedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY `email_change_tokens_tokenHash_key` (`tokenHash`),
  KEY `email_change_tokens_userId_idx` (`userId`),
  KEY `email_change_tokens_expiresAt_idx` (`expiresAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `email_change_tokens_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Para a pessoa reconhecer os aparelhos conectados. userAgent entra cortado em 255 e
-- o ip serve para ela responder "fui eu?" — os dois somem junto com a sessão (12 h).
ALTER TABLE `auth_sessions`
  ADD COLUMN IF NOT EXISTS `userAgent` VARCHAR(255) NULL AFTER `elevatedUntil`,
  ADD COLUMN IF NOT EXISTS `ip` VARCHAR(45) NULL AFTER `userAgent`,
  ADD COLUMN IF NOT EXISTS `lastSeenAt` DATETIME(3) NULL AFTER `ip`;
