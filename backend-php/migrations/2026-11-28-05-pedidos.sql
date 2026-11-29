-- Pedidos da pré-venda do Kit Founders e eventos de pagamento (agente "cupons e pedidos").
-- Rode no phpMyAdmin, no banco da API, DEPOIS de um backup e DEPOIS da migration 03 (cupons).
-- Pode rodar de novo: usa IF NOT EXISTS.
-- Valores em centavos (INTEGER) para não perder precisão. Itens e endereço ficam em JSON (TEXT).
-- `pickupPointId` aponta para `pickup_points`.`id` (migration 09) e `couponId` para `coupons`.`id`,
-- sem FOREIGN KEY de propósito: as migrations podem rodar em qualquer ordem e o ponto pode ser desativado.

CREATE TABLE IF NOT EXISTS `orders` (
  `id` VARCHAR(191) NOT NULL,
  -- Código curto que o cliente vê (ex.: KF-7H3K9Q).
  `code` VARCHAR(16) NOT NULL,
  `userId` VARCHAR(191) NULL,
  `customerName` VARCHAR(120) NULL,
  `customerEmail` VARCHAR(254) NOT NULL,
  `customerPhone` VARCHAR(30) NULL,
  -- JSON: [{"sku":"KIT-FOUNDERS","name":"Kit Founders","quantity":1,"unitCents":19900}]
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
  `paidAt` DATETIME(3) NULL,
  `fulfillment` ENUM('DELIVERY', 'PICKUP') NOT NULL DEFAULT 'PICKUP',
  `pickupPointId` VARCHAR(191) NULL,
  -- JSON: {"cep":"70000-000","street":"...","number":"...","complement":"...","neighborhood":"...","city":"Brasília","uf":"DF"}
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
  KEY `orders_customerEmail_idx` (`customerEmail`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Cada notificação de pagamento recebida (já com assinatura conferida). O índice único (gateway, eventId)
-- deixa o webhook idempotente: a mesma notificação repetida não é aplicada duas vezes.
CREATE TABLE IF NOT EXISTS `payment_events` (
  `id` VARCHAR(191) NOT NULL,
  `gateway` VARCHAR(30) NOT NULL,
  `eventId` VARCHAR(191) NOT NULL,
  `eventType` VARCHAR(60) NULL,
  `externalId` VARCHAR(120) NULL,
  `orderId` VARCHAR(191) NULL,
  `paymentStatus` VARCHAR(20) NULL,
  -- applied, unchanged, ignored, no_order, amount_mismatch, error...
  `result` VARCHAR(40) NULL,
  `message` VARCHAR(300) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `processedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `payment_events_event_key` (`gateway`, `eventId`),
  KEY `payment_events_order_idx` (`orderId`, `createdAt`),
  KEY `payment_events_createdAt_idx` (`createdAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
