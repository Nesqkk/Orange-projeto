-- Alinha o banco de produção com o schema.sql ANTES das migrations do painel (01 em diante).
-- O banco de produção veio do backend antigo (Prisma) e nunca recebeu a confirmação de e-mail nem o limite
-- de tentativas no banco: faltam users.emailVerified e as tabelas email_verification_tokens e api_rate_limits.
-- Sem isso, a migration 01 falha (ela usa AFTER `emailVerified`) e a API nova não deixa ninguém entrar.
-- Rode no phpMyAdmin, no banco da API, DEPOIS de um backup. Rodar duas vezes dá erro de coluna duplicada
-- no ALTER e não muda nada (as tabelas usam IF NOT EXISTS).

ALTER TABLE `users`
  ADD COLUMN `emailVerified` BOOLEAN NOT NULL DEFAULT false AFTER `mfaBackupCodes`;

-- Contas que já existiam foram criadas antes da confirmação de e-mail: ficam confirmadas,
-- senão a API nova recusaria o login de todo mundo (clientes e equipe).
UPDATE `users` SET `emailVerified` = true;

CREATE TABLE IF NOT EXISTS `email_verification_tokens` (
  `id` VARCHAR(191) NOT NULL,
  `tokenHash` CHAR(64) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `usedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY `email_verification_tokens_tokenHash_key` (`tokenHash`),
  KEY `email_verification_tokens_userId_idx` (`userId`),
  KEY `email_verification_tokens_expiresAt_idx` (`expiresAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `email_verification_tokens_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `api_rate_limits` (
  `bucket` VARCHAR(191) NOT NULL,
  `windowStart` BIGINT NOT NULL,
  `hits` INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (`bucket`, `windowStart`),
  KEY `api_rate_limits_windowStart_idx` (`windowStart`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
