ALTER TABLE `support_tickets`
  ADD COLUMN IF NOT EXISTS `assignedTo` VARCHAR(191) NULL AFTER `status`,
  ADD COLUMN IF NOT EXISTS `botState` ENUM('ACTIVE', 'HANDOFF', 'OFF') NOT NULL DEFAULT 'OFF' AFTER `assignedTo`,
  ADD COLUMN IF NOT EXISTS `changedAt` DATETIME(3) NULL AFTER `updatedAt`,
  ADD COLUMN IF NOT EXISTS `firstResponseAt` DATETIME(3) NULL AFTER `changedAt`,
  ADD COLUMN IF NOT EXISTS `lastCustomerMessageAt` DATETIME(3) NULL AFTER `firstResponseAt`,
  ADD COLUMN IF NOT EXISTS `customerReadAt` DATETIME(3) NULL AFTER `lastCustomerMessageAt`,
  ADD COLUMN IF NOT EXISTS `staffReadAt` DATETIME(3) NULL AFTER `customerReadAt`,
  ADD COLUMN IF NOT EXISTS `customerTypingAt` DATETIME(3) NULL AFTER `staffReadAt`,
  ADD COLUMN IF NOT EXISTS `staffTypingAt` DATETIME(3) NULL AFTER `customerTypingAt`,
  ADD COLUMN IF NOT EXISTS `staffTypingName` VARCHAR(120) NULL AFTER `staffTypingAt`;

UPDATE `support_tickets` SET `changedAt` = `updatedAt` WHERE `changedAt` IS NULL;
UPDATE `support_tickets` SET `customerReadAt` = `updatedAt` WHERE `customerReadAt` IS NULL;
UPDATE `support_tickets` SET `staffReadAt` = `updatedAt` WHERE `staffReadAt` IS NULL;
UPDATE `support_tickets` t SET `firstResponseAt` = (
  SELECT MIN(m.createdAt) FROM `ticket_messages` m JOIN `users` u ON u.id = m.authorId
  WHERE m.ticketId = t.id AND u.role = 'ADMIN'
) WHERE `firstResponseAt` IS NULL;
UPDATE `support_tickets` t SET `lastCustomerMessageAt` = (
  SELECT MAX(m.createdAt) FROM `ticket_messages` m WHERE m.ticketId = t.id AND m.authorId = t.userId
) WHERE `lastCustomerMessageAt` IS NULL;

ALTER TABLE `support_tickets`
  ADD KEY IF NOT EXISTS `support_tickets_changedAt_idx` (`changedAt`),
  ADD KEY IF NOT EXISTS `support_tickets_userId_changedAt_idx` (`userId`, `changedAt`),
  ADD KEY IF NOT EXISTS `support_tickets_assignedTo_idx` (`assignedTo`);

ALTER TABLE `ticket_messages`
  MODIFY `authorId` VARCHAR(191) NULL,
  ADD COLUMN IF NOT EXISTS `kind` ENUM('USER', 'BOT', 'NOTE', 'SYSTEM') NOT NULL DEFAULT 'USER' AFTER `authorId`;

CREATE TABLE IF NOT EXISTS `support_settings` (
  `key` VARCHAR(60) NOT NULL,
  `value` TEXT NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedBy` VARCHAR(191) NULL,
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `support_bot_intents` (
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

CREATE TABLE IF NOT EXISTS `support_quick_replies` (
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

INSERT IGNORE INTO `support_bot_intents` (`id`, `title`, `keywords`, `answer`, `active`, `sortOrder`) VALUES
('6f1d2b10-0000-4000-8000-000000000001', 'Quando começa a venda', 'quando, lancamento, lançamento, comecar a vender, começar a vender, abrir, disponivel, disponível, comprar', 'A Orange ainda está na pré-venda. Quem está cadastrado fica sabendo antes de todo mundo quando as vendas abrirem, por e-mail e aqui na Central.', true, 10),
('6f1d2b10-0000-4000-8000-000000000002', 'Cupom de 10%', 'cupom, desconto, 10%, codigo, código, primeira compra', 'O cupom de 10% na primeira compra é seu por ter se cadastrado. O código chega por e-mail quando a Orange abrir as vendas. Confirme seu e-mail para não perder.', true, 20),
('6f1d2b10-0000-4000-8000-000000000003', 'Kit Founders e pedido', 'kit, founders, pedido, pagamento, pix, cartao, cartão, paguei', 'Você acompanha o pedido do Kit Founders em app.bebaorange.com/kit-founders/pedido, com a situação do pagamento e da retirada.', true, 30),
('6f1d2b10-0000-4000-8000-000000000004', 'Onde retirar', 'retirar, retirada, onde, endereco, endereço, maquina, máquina, geladeira, ponto', 'Os pontos de retirada ficam em Brasília. Você escolhe o seu na página do Kit Founders (app.bebaorange.com/kit-founders), que mostra endereço e horário de cada um. Se tiver dúvida sobre um ponto específico, me conte qual.', true, 40);
