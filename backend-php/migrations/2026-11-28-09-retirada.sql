-- Pontos de retirada (máquinas/geladeiras, parceiros, loja, campus) e as máquinas de cada ponto.
-- Rode no phpMyAdmin, no banco da API, DEPOIS de um backup. Pode rodar de novo: usa IF NOT EXISTS.
-- Pedidos (tabela `orders`, se existir) apontam para `pickup_points`.`id` pela coluna `pickupPointId`;
-- de propósito não há FOREIGN KEY daqui para lá, porque a tabela de pedidos é criada por outra migration.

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
  -- JSON: {"mon":{"open":"08:00","close":"18:00"},"tue":"24h","sun":null,...}; null = fechado.
  -- close menor que open = atravessa a meia-noite (ex.: 18:00 às 02:00).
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
