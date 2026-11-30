ALTER TABLE `support_tickets`
  ADD COLUMN IF NOT EXISTS `customerSeenAt` DATETIME(3) NULL AFTER `customerReadAt`,
  ADD COLUMN IF NOT EXISTS `customerNotifiedAt` DATETIME(3) NULL AFTER `customerSeenAt`;
