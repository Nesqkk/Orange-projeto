ALTER TABLE `users`
  ADD COLUMN IF NOT EXISTS `whatsapp` VARCHAR(20) NULL AFTER `name`,
  ADD COLUMN IF NOT EXISTS `mustChangePassword` BOOLEAN NOT NULL DEFAULT false AFTER `permissions`,
  ADD COLUMN IF NOT EXISTS `mfaRequired` BOOLEAN NOT NULL DEFAULT false AFTER `mustChangePassword`,
  ADD COLUMN IF NOT EXISTS `passwordChangedAt` DATETIME(3) NULL AFTER `mfaRequired`,
  ADD COLUMN IF NOT EXISTS `lastLoginAt` DATETIME(3) NULL AFTER `createdBy`;

ALTER TABLE `auth_sessions`
  ADD COLUMN IF NOT EXISTS `elevatedUntil` DATETIME(3) NULL AFTER `expiresAt`;

ALTER TABLE `support_tickets`
  ADD COLUMN IF NOT EXISTS `protocol` VARCHAR(20) NULL AFTER `id`,
  ADD COLUMN IF NOT EXISTS `whatsapp` VARCHAR(20) NULL AFTER `botState`,
  ADD COLUMN IF NOT EXISTS `contactPreference` ENUM('CHAT', 'WHATSAPP') NOT NULL DEFAULT 'CHAT' AFTER `whatsapp`,
  ADD COLUMN IF NOT EXISTS `whatsappContactedAt` DATETIME(3) NULL AFTER `contactPreference`;

UPDATE `support_tickets`
SET `protocol` = CONCAT('AT-', DATE_FORMAT(`createdAt`, '%y%m%d'), '-', UPPER(SUBSTRING(REPLACE(`id`, '-', ''), 1, 6)))
WHERE `protocol` IS NULL;

ALTER TABLE `support_tickets`
  ADD UNIQUE KEY IF NOT EXISTS `support_tickets_protocol_key` (`protocol`);
