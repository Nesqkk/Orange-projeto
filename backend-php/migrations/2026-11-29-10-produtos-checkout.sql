-- Loja da pré-venda: produtos editáveis no painel (preço, parcelas, à venda, limite e imagem) e o link de pagamento
-- de cada pedido. Rode no phpMyAdmin, no banco que está em DB_NAME no orange-config.php, DEPOIS de um backup e
-- ANTES de publicar a API nova. Pode rodar de novo: tudo usa IF NOT EXISTS / INSERT IGNORE (MariaDB).
-- A imagem fica no banco (e não em arquivo) porque cada deploy substitui o site inteiro e apagaria o arquivo.
-- O Kit Founders começa FORA de venda: o dono confere preço, imagem e texto no painel e liga "à venda".
-- foundersNumber: o número da Founders Edition (0001 a 1000), dado na ordem em que os pagamentos são confirmados.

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

ALTER TABLE `orders`
  ADD COLUMN IF NOT EXISTS `checkoutUrl` VARCHAR(500) NULL AFTER `paymentExternalId`,
  ADD COLUMN IF NOT EXISTS `foundersNumber` INTEGER NULL AFTER `paidAt`,
  ADD UNIQUE KEY IF NOT EXISTS `orders_founders_number_key` (`foundersNumber`),
  ADD KEY IF NOT EXISTS `orders_user_created_idx` (`userId`, `createdAt`);
