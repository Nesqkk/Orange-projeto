-- Painel adm: níveis de acesso da equipe, permissões por módulo, bloqueio de contas e auditoria.
-- Rode no phpMyAdmin, no banco da API, DEPOIS de um backup. Rodar duas vezes dá erro de coluna/tabela
-- duplicada e não muda nada.

-- Nível da conta da equipe. OWNER = dono, acesso total e único que gerencia a equipe.
-- MANAGER e STAFF usam a lista de permissões em `permissions` (JSON com as chaves de ORANGE_PERMISSIONS).
ALTER TABLE `users`
  ADD COLUMN `adminLevel` ENUM('OWNER', 'MANAGER', 'STAFF') NULL AFTER `role`,
  ADD COLUMN `permissions` TEXT NULL AFTER `adminLevel`,
  ADD COLUMN `disabledAt` DATETIME(3) NULL AFTER `emailVerified`,
  ADD COLUMN `createdBy` VARCHAR(191) NULL AFTER `disabledAt`;

-- Quem já é admin hoje vira dono (mantém o acesso total que já tinha).
UPDATE `users` SET `adminLevel` = 'OWNER' WHERE `role` = 'ADMIN' AND `adminLevel` IS NULL;

CREATE TABLE IF NOT EXISTS `audit_log` (
  `id` VARCHAR(191) NOT NULL,
  `actorId` VARCHAR(191) NULL,
  `actorEmail` VARCHAR(254) NULL,
  `action` VARCHAR(80) NOT NULL,
  `targetType` VARCHAR(40) NULL,
  `targetId` VARCHAR(191) NULL,
  `details` TEXT NULL,
  `ip` VARCHAR(64) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `audit_log_createdAt_idx` (`createdAt`),
  KEY `audit_log_actor_idx` (`actorId`),
  KEY `audit_log_target_idx` (`targetType`, `targetId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
