-- Histórico de e-mails (agente 07): cada tentativa de envio pelo orange_send_email vira uma linha.
-- Serve para responder "não recebi o e-mail" sem abrir o servidor. Sem senha e sem conteúdo do e-mail:
-- só destinatário, assunto, tipo, resultado e a resposta do SMTP quando falha.
-- Registros com mais de 180 dias são apagados automaticamente pela API (de vez em quando, na gravação).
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
