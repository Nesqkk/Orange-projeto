-- Aceite das políticas no cadastro e exclusão de conta pedida pelo próprio cliente.
--
-- termsAcceptedAt/termsVersion: prova de qual texto a pessoa aceitou e quando. Fica
-- NULL nas contas criadas antes desta mudança — é assim que a API sabe que ainda não
-- há aceite registrado, em vez de inventar uma data que ninguém confirmou.
--
-- deletionRequestedAt/deletionScheduledAt: pedido de exclusão com prazo de carência.
-- A conta continua funcionando até a data marcada, justamente para a pessoa poder
-- cancelar; quem roda a exclusão de verdade é backend-php/tools/purgar-contas.php.
ALTER TABLE `users`
  ADD COLUMN IF NOT EXISTS `termsAcceptedAt` DATETIME(3) NULL AFTER `emailVerified`,
  ADD COLUMN IF NOT EXISTS `termsVersion` VARCHAR(20) NULL AFTER `termsAcceptedAt`,
  ADD COLUMN IF NOT EXISTS `deletionRequestedAt` DATETIME(3) NULL AFTER `disabledAt`,
  ADD COLUMN IF NOT EXISTS `deletionScheduledAt` DATETIME(3) NULL AFTER `deletionRequestedAt`;

-- O purgador varre por esta coluna; sem índice ele lê a tabela inteira a cada passada.
CREATE INDEX IF NOT EXISTS `users_deletionScheduledAt_idx` ON `users` (`deletionScheduledAt`);
