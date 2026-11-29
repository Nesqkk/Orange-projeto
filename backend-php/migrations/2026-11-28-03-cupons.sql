-- Cupons de desconto (agente "cupons e pedidos").
-- Rode no phpMyAdmin, no banco da API, DEPOIS de um backup. Pode rodar de novo: usa IF NOT EXISTS.
-- `coupons`: um código por linha. userId preenchido = cupom pessoal (só aquele cliente usa).
-- batch preenchido = cupom gerado em lote (ex.: 'boas-vindas-10'); o índice único (batch, userId)
-- impede gerar dois cupons do mesmo lote para o mesmo cliente.
-- `coupon_redemptions`: cada uso confirmado (pedido pago). O total de usos sai daqui, não de um contador.
-- Pedidos (tabela `orders`, migration 05) apontam para `coupons`.`id` pela coluna `couponId`, sem FOREIGN KEY.

CREATE TABLE IF NOT EXISTS `coupons` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(40) NOT NULL,
  `description` VARCHAR(160) NULL,
  `percentOff` TINYINT UNSIGNED NOT NULL,
  `validFrom` DATETIME(3) NULL,
  `validUntil` DATETIME(3) NULL,
  -- NULL = sem limite de usos.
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
  -- Um pedido conta uma vez só para o mesmo cupom (o webhook pode chegar repetido).
  UNIQUE KEY `coupon_redemptions_order_key` (`couponId`, `orderId`),
  KEY `coupon_redemptions_coupon_idx` (`couponId`, `createdAt`),
  KEY `coupon_redemptions_user_idx` (`userId`),
  CONSTRAINT `coupon_redemptions_couponId_fkey` FOREIGN KEY (`couponId`) REFERENCES `coupons` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
