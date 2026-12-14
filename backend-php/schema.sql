-- users: adminLevel, permissions, disabledAt e createdBy vêm da migration 2026-11-28-01 (equipe e bloqueio);
-- utmSource, utmMedium, utmCampaign, signupReferrer e signupMethod, da 2026-11-28-04 (origem do cadastro).
CREATE TABLE `users` (
  `id` VARCHAR(191) NOT NULL,
  `email` VARCHAR(254) NOT NULL,
  `name` VARCHAR(120) NULL,
  `whatsapp` VARCHAR(20) NULL,
  `whatsappNews` BOOLEAN NOT NULL DEFAULT false,
  `passwordHash` VARCHAR(191) NOT NULL,
  `role` ENUM('ADMIN', 'CUSTOMER') NOT NULL DEFAULT 'CUSTOMER',
  `adminLevel` ENUM('OWNER', 'MANAGER', 'STAFF') NULL,
  `permissions` TEXT NULL,
  `mustChangePassword` BOOLEAN NOT NULL DEFAULT false,
  `mfaRequired` BOOLEAN NOT NULL DEFAULT false,
  `passwordChangedAt` DATETIME(3) NULL,
  `mfaEnabled` BOOLEAN NOT NULL DEFAULT false,
  `mfaSecret` TEXT NULL,
  `mfaPendingSecret` TEXT NULL,
  `mfaBackupCodes` TEXT NULL,
  `emailVerified` BOOLEAN NOT NULL DEFAULT false,
  `pendingEmail` VARCHAR(191) NULL,
  `termsAcceptedAt` DATETIME(3) NULL,
  `termsVersion` VARCHAR(20) NULL,
  `utmSource` VARCHAR(100) NULL,
  `utmMedium` VARCHAR(100) NULL,
  `utmCampaign` VARCHAR(150) NULL,
  `signupReferrer` VARCHAR(255) NULL,
  `signupMethod` VARCHAR(10) NULL,
  `disabledAt` DATETIME(3) NULL,
  `deletionRequestedAt` DATETIME(3) NULL,
  `deletionScheduledAt` DATETIME(3) NULL,
  `createdBy` VARCHAR(191) NULL,
  `lastLoginAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE KEY `users_email_key` (`email`),
  KEY `users_role_createdAt_idx` (`role`, `createdAt`),
  KEY `users_utmSource_idx` (`utmSource`),
  KEY `users_deletionScheduledAt_idx` (`deletionScheduledAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `oauth_accounts` (
  `id` VARCHAR(191) NOT NULL,
  `provider` VARCHAR(16) NOT NULL,
  `subject` VARCHAR(191) NOT NULL,
  `providerEmail` VARCHAR(254) NULL,
  `userId` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY `oauth_accounts_provider_subject_key` (`provider`, `subject`),
  KEY `oauth_accounts_userId_idx` (`userId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `oauth_accounts_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `auth_sessions` (
  `id` VARCHAR(191) NOT NULL,
  `tokenHash` CHAR(64) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `elevatedUntil` DATETIME(3) NULL,
  `userAgent` VARCHAR(255) NULL,
  `ip` VARCHAR(45) NULL,
  `lastSeenAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY `auth_sessions_tokenHash_key` (`tokenHash`),
  KEY `auth_sessions_userId_idx` (`userId`),
  KEY `auth_sessions_expiresAt_idx` (`expiresAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `auth_sessions_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `auth_challenges` (
  `id` VARCHAR(191) NOT NULL,
  `tokenHash` CHAR(64) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY `auth_challenges_tokenHash_key` (`tokenHash`),
  KEY `auth_challenges_userId_idx` (`userId`),
  KEY `auth_challenges_expiresAt_idx` (`expiresAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `auth_challenges_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `password_reset_tokens` (
  `id` VARCHAR(191) NOT NULL,
  `tokenHash` CHAR(64) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `usedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY `password_reset_tokens_tokenHash_key` (`tokenHash`),
  KEY `password_reset_tokens_userId_idx` (`userId`),
  KEY `password_reset_tokens_expiresAt_idx` (`expiresAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `password_reset_tokens_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `email_verification_tokens` (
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

-- Troca do e-mail de entrada. Tabela separada de email_verification_tokens de propósito:
-- um link de troca nunca pode servir como confirmação do cadastro, nem o contrário.
CREATE TABLE `email_change_tokens` (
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
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `support_tickets` (
  `id` VARCHAR(191) NOT NULL,
  `protocol` VARCHAR(20) NULL,
  `userId` VARCHAR(191) NOT NULL,
  `subject` VARCHAR(160) NOT NULL,
  `status` ENUM('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED') NOT NULL DEFAULT 'OPEN',
  `assignedTo` VARCHAR(191) NULL,
  `botState` ENUM('ACTIVE', 'HANDOFF', 'OFF') NOT NULL DEFAULT 'OFF',
  `whatsapp` VARCHAR(20) NULL,
  `contactPreference` ENUM('CHAT', 'WHATSAPP') NOT NULL DEFAULT 'CHAT',
  `whatsappContactedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  `changedAt` DATETIME(3) NULL,
  `firstResponseAt` DATETIME(3) NULL,
  `lastCustomerMessageAt` DATETIME(3) NULL,
  `customerReadAt` DATETIME(3) NULL,
  `customerSeenAt` DATETIME(3) NULL,
  `customerNotifiedAt` DATETIME(3) NULL,
  `staffReadAt` DATETIME(3) NULL,
  `customerTypingAt` DATETIME(3) NULL,
  `staffTypingAt` DATETIME(3) NULL,
  `staffTypingName` VARCHAR(120) NULL,
  KEY `support_tickets_userId_updatedAt_idx` (`userId`, `updatedAt`),
  KEY `support_tickets_status_updatedAt_idx` (`status`, `updatedAt`),
  KEY `support_tickets_changedAt_idx` (`changedAt`),
  KEY `support_tickets_userId_changedAt_idx` (`userId`, `changedAt`),
  KEY `support_tickets_assignedTo_idx` (`assignedTo`),
  UNIQUE KEY `support_tickets_protocol_key` (`protocol`),
  PRIMARY KEY (`id`),
  CONSTRAINT `support_tickets_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ticket_messages` (
  `id` VARCHAR(191) NOT NULL,
  `ticketId` VARCHAR(191) NOT NULL,
  `authorId` VARCHAR(191) NULL,
  `kind` ENUM('USER', 'BOT', 'NOTE', 'SYSTEM') NOT NULL DEFAULT 'USER',
  `content` TEXT NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY `ticket_messages_ticketId_createdAt_idx` (`ticketId`, `createdAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `ticket_messages_ticketId_fkey` FOREIGN KEY (`ticketId`) REFERENCES `support_tickets` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ticket_messages_authorId_fkey` FOREIGN KEY (`authorId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Atendimento: configurações (chave => JSON), respostas do bot e respostas rápidas da equipe.
CREATE TABLE `support_settings` (
  `key` VARCHAR(60) NOT NULL,
  `value` TEXT NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedBy` VARCHAR(191) NULL,
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `support_bot_intents` (
  `id` VARCHAR(191) NOT NULL,
  `title` VARCHAR(120) NOT NULL,
  `keywords` TEXT NOT NULL,
  `answer` TEXT NOT NULL,
  `active` BOOLEAN NOT NULL DEFAULT true,
  `sortOrder` INTEGER NOT NULL DEFAULT 0,
  `hits` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `support_bot_intents_active_idx` (`active`, `sortOrder`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `support_quick_replies` (
  `id` VARCHAR(191) NOT NULL,
  `title` VARCHAR(80) NOT NULL,
  `shortcut` VARCHAR(30) NULL,
  `content` TEXT NOT NULL,
  `sortOrder` INTEGER NOT NULL DEFAULT 0,
  `createdBy` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `support_quick_replies_sort_idx` (`sortOrder`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `plans` (
  `id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `priceInCents` INTEGER NOT NULL,
  `interval` ENUM('MONTHLY', 'YEARLY', 'ONCE') NOT NULL,
  `active` BOOLEAN NOT NULL DEFAULT true,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE KEY `plans_name_key` (`name`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `api_rate_limits` (
  `bucket` VARCHAR(191) NOT NULL,
  `windowStart` BIGINT NOT NULL,
  `hits` INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (`bucket`, `windowStart`),
  KEY `api_rate_limits_windowStart_idx` (`windowStart`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `broadcasts` (
  `id` VARCHAR(191) NOT NULL,
  `subject` VARCHAR(160) NOT NULL,
  `category` ENUM('NEWS', 'PROMO', 'NOTICE', 'UPDATE') NOT NULL,
  `layout` ENUM('HIGHLIGHT', 'LETTER', 'OFFER') NOT NULL,
  `headline` VARCHAR(120) NOT NULL,
  `highlight` VARCHAR(80) NULL,
  `body` TEXT NOT NULL,
  `imageUrl` VARCHAR(500) NULL,
  `ctaLabel` VARCHAR(60) NULL,
  `ctaUrl` VARCHAR(500) NULL,
  `customHtml` MEDIUMTEXT NULL,
  `status` ENUM('SENDING', 'SENT', 'CANCELLED') NOT NULL DEFAULT 'SENDING',
  `total` INTEGER NOT NULL DEFAULT 0,
  `createdBy` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `finishedAt` DATETIME(3) NULL,
  KEY `broadcasts_createdAt_idx` (`createdAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `broadcast_recipients` (
  `broadcastId` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `email` VARCHAR(254) NOT NULL,
  `name` VARCHAR(120) NULL,
  `status` ENUM('PENDING', 'CLAIMED', 'SENT', 'FAILED') NOT NULL DEFAULT 'PENDING',
  `claimToken` CHAR(32) NULL,
  `claimedAt` DATETIME(3) NULL,
  `sentAt` DATETIME(3) NULL,
  PRIMARY KEY (`broadcastId`, `userId`),
  KEY `broadcast_recipients_status_idx` (`broadcastId`, `status`),
  CONSTRAINT `broadcast_recipients_broadcastId_fkey` FOREIGN KEY (`broadcastId`) REFERENCES `broadcasts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `email_unsubscribes` (
  `email` VARCHAR(254) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`email`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- ---------- Painel adm (migrations 2026-11-28-01 a 09): auditoria, cupons, pedidos, e-mails e retirada.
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

CREATE TABLE IF NOT EXISTS `coupons` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(40) NOT NULL,
  `description` VARCHAR(160) NULL,
  `percentOff` TINYINT UNSIGNED NOT NULL,
  `validFrom` DATETIME(3) NULL,
  `validUntil` DATETIME(3) NULL,
  `maxUses` INTEGER NULL,
  `userId` VARCHAR(191) NULL,
  `batch` VARCHAR(40) NULL,
  `active` BOOLEAN NOT NULL DEFAULT true,
  `createdBy` VARCHAR(191) NULL,
  `createdByEmail` VARCHAR(254) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `coupons_code_key` (`code`),
  UNIQUE KEY `coupons_batch_user_key` (`batch`, `userId`),
  KEY `coupons_userId_idx` (`userId`),
  KEY `coupons_active_idx` (`active`, `createdAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `coupon_redemptions` (
  `id` VARCHAR(191) NOT NULL,
  `couponId` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NULL,
  `email` VARCHAR(254) NULL,
  `orderId` VARCHAR(191) NULL,
  `amountOffCents` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `coupon_redemptions_order_key` (`couponId`, `orderId`),
  KEY `coupon_redemptions_coupon_idx` (`couponId`, `createdAt`),
  KEY `coupon_redemptions_user_idx` (`userId`),
  CONSTRAINT `coupon_redemptions_couponId_fkey` FOREIGN KEY (`couponId`) REFERENCES `coupons` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `orders` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(16) NOT NULL,
  `userId` VARCHAR(191) NULL,
  `customerName` VARCHAR(120) NULL,
  `customerEmail` VARCHAR(254) NOT NULL,
  `customerPhone` VARCHAR(30) NULL,
  `items` TEXT NOT NULL,
  `subtotalCents` INTEGER NOT NULL DEFAULT 0,
  `discountCents` INTEGER NOT NULL DEFAULT 0,
  `shippingCents` INTEGER NOT NULL DEFAULT 0,
  `totalCents` INTEGER NOT NULL DEFAULT 0,
  `currency` CHAR(3) NOT NULL DEFAULT 'BRL',
  `couponId` VARCHAR(191) NULL,
  `couponCode` VARCHAR(40) NULL,
  `paymentStatus` ENUM('PENDING', 'PAID', 'FAILED', 'REFUNDED') NOT NULL DEFAULT 'PENDING',
  `paymentGateway` VARCHAR(30) NULL,
  `paymentExternalId` VARCHAR(120) NULL,
  `checkoutUrl` VARCHAR(500) NULL,
  `paidAt` DATETIME(3) NULL,
  `foundersNumber` INTEGER NULL,
  `fulfillment` ENUM('DELIVERY', 'PICKUP') NOT NULL DEFAULT 'PICKUP',
  `pickupPointId` VARCHAR(191) NULL,
  `shippingAddress` TEXT NULL,
  `deliveryStatus` ENUM('PENDING', 'PREPARING', 'READY', 'SHIPPED', 'DELIVERED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
  `deliveredAt` DATETIME(3) NULL,
  `deliveredByEmail` VARCHAR(254) NULL,
  `notes` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `orders_code_key` (`code`),
  UNIQUE KEY `orders_payment_external_key` (`paymentGateway`, `paymentExternalId`),
  KEY `orders_createdAt_idx` (`createdAt`),
  KEY `orders_payment_idx` (`paymentStatus`, `createdAt`),
  KEY `orders_delivery_idx` (`deliveryStatus`, `createdAt`),
  KEY `orders_pickupPointId_idx` (`pickupPointId`),
  KEY `orders_userId_idx` (`userId`),
  KEY `orders_customerEmail_idx` (`customerEmail`),
  KEY `orders_user_created_idx` (`userId`, `createdAt`),
  UNIQUE KEY `orders_founders_number_key` (`foundersNumber`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `payment_events` (
  `id` VARCHAR(191) NOT NULL,
  `gateway` VARCHAR(30) NOT NULL,
  `eventId` VARCHAR(191) NOT NULL,
  `eventType` VARCHAR(60) NULL,
  `externalId` VARCHAR(120) NULL,
  `orderId` VARCHAR(191) NULL,
  `paymentStatus` VARCHAR(20) NULL,
  `result` VARCHAR(40) NULL,
  `message` VARCHAR(300) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `processedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `payment_events_event_key` (`gateway`, `eventId`),
  KEY `payment_events_order_idx` (`orderId`, `createdAt`),
  KEY `payment_events_createdAt_idx` (`createdAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `email_log` (
  `id` VARCHAR(191) NOT NULL,
  `toEmail` VARCHAR(254) NOT NULL,
  `subject` VARCHAR(250) NOT NULL,
  `kind` VARCHAR(40) NOT NULL DEFAULT 'other',
  `status` ENUM('SENT', 'FAILED') NOT NULL,
  `errorStage` VARCHAR(40) NULL,
  `errorMessage` VARCHAR(300) NULL,
  `userId` VARCHAR(191) NULL,
  `relatedId` VARCHAR(191) NULL,
  `durationMs` INT NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `email_log_createdAt_idx` (`createdAt`),
  KEY `email_log_toEmail_idx` (`toEmail`),
  KEY `email_log_status_idx` (`status`, `createdAt`),
  KEY `email_log_kind_idx` (`kind`, `createdAt`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `pickup_points` (
  `id` VARCHAR(191) NOT NULL,
  `slug` VARCHAR(80) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `kind` ENUM('MACHINE', 'PARTNER', 'STORE', 'CAMPUS') NOT NULL DEFAULT 'MACHINE',
  `address` VARCHAR(240) NOT NULL,
  `neighborhood` VARCHAR(80) NOT NULL,
  `city` VARCHAR(80) NOT NULL DEFAULT 'Brasília',
  `uf` CHAR(2) NOT NULL DEFAULT 'DF',
  `cep` VARCHAR(9) NULL,
  `lat` DECIMAL(9,6) NULL,
  `lng` DECIMAL(9,6) NULL,
  `hours` TEXT NULL,
  `notes` TEXT NULL,
  `photoUrl` VARCHAR(500) NULL,
  `active` BOOLEAN NOT NULL DEFAULT true,
  `publicVisible` BOOLEAN NOT NULL DEFAULT true,
  `sortOrder` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `pickup_points_slug_key` (`slug`),
  KEY `pickup_points_public_idx` (`active`, `publicVisible`, `sortOrder`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `machines` (
  `id` VARCHAR(191) NOT NULL,
  `pickupPointId` VARCHAR(191) NOT NULL,
  `label` VARCHAR(80) NOT NULL,
  `serial` VARCHAR(80) NULL,
  `capacity` INTEGER NOT NULL DEFAULT 0,
  `stock` INTEGER NOT NULL DEFAULT 0,
  `temperatureC` DECIMAL(4,1) NULL,
  `status` ENUM('ONLINE', 'OFFLINE', 'MAINTENANCE') NOT NULL DEFAULT 'ONLINE',
  `lastSeenAt` DATETIME(3) NULL,
  `lastRestockAt` DATETIME(3) NULL,
  `notes` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `machines_pickupPointId_idx` (`pickupPointId`),
  CONSTRAINT `machines_pickupPointId_fkey` FOREIGN KEY (`pickupPointId`) REFERENCES `pickup_points` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `machine_restocks` (
  `id` VARCHAR(191) NOT NULL,
  `machineId` VARCHAR(191) NOT NULL,
  `quantity` INTEGER NOT NULL,
  `actorEmail` VARCHAR(254) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `machine_restocks_machine_idx` (`machineId`, `createdAt`),
  CONSTRAINT `machine_restocks_machineId_fkey` FOREIGN KEY (`machineId`) REFERENCES `machines` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;


-- ---------- Loja (migration 2026-11-29-10): produtos editáveis no painel. O Kit Founders começa fora de venda.
CREATE TABLE IF NOT EXISTS `products` (
  `id` VARCHAR(191) NOT NULL,
  `sku` VARCHAR(40) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `description` TEXT NULL,
  `priceCents` INTEGER NOT NULL,
  `maxInstallments` TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `active` BOOLEAN NOT NULL DEFAULT false,
  `stockLimit` INTEGER NULL,
  `imageData` MEDIUMBLOB NULL,
  `imageType` VARCHAR(20) NULL,
  `imageUpdatedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `products_sku_key` (`sku`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT IGNORE INTO `products` (`id`, `sku`, `name`, `description`, `priceCents`, `maxInstallments`, `active`, `stockLimit`)
VALUES ('6f1c2a90-0b7e-4f4a-9c1d-6b0a3c5e8f21', 'KIT-FOUNDERS', 'Kit Founders',
  'Edição numerada para os primeiros 1.000 apoiadores da Orange. Retirada em um dos pontos da Orange.', 18900, 2, false, 1000);
