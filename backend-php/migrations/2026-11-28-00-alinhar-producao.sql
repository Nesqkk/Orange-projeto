-- SÓ PARA BANCO CRIADO PELO BACKEND ANTIGO (Prisma/NestJS, tem a tabela `_prisma_migrations`).
-- O banco que a API PHP usa foi criado pelo schema.sql e já tem tudo isto: NÃO rode nele.
--
-- Como saber: no banco que está em DB_NAME no orange-config.php do servidor, rode
--   SHOW COLUMNS FROM `users` LIKE 'emailVerified';
-- Voltou uma linha = não precisa desta migration. Voltou vazio = rode esta antes da 01.
--
-- O que faz: o backend antigo nunca recebeu a confirmação de e-mail nem o limite de tentativas no banco
-- (faltam users.emailVerified e as tabelas email_verification_tokens e api_rate_limits). Sem isso a 01 falha
-- (ela usa AFTER `emailVerified`) e a API não deixa ninguém entrar. As contas existentes ficam confirmadas.
-- Rode no phpMyAdmin DEPOIS de um backup. NÃO rode duas vezes: o UPDATE confirmaria cadastros novos
-- que ainda não confirmaram o e-mail.

ALTER TABLE `users`
  ADD COLUMN `emailVerified` BOOLEAN NOT NULL DEFAULT false AFTER `mfaBackupCodes`;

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
