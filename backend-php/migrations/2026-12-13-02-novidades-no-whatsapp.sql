-- Consentimento para receber novidades do site no WhatsApp.
--
-- Coluna própria, e não "tem número = pode receber": o número é pedido para falar de
-- pedidos e atendimento, e a tela da conta promete exatamente isso. Mandar novidade
-- para quem só deu o número por causa de um pedido quebraria essa promessa, então o
-- aceite é separado, explícito e começa desligado.
--
-- Rodar ANTES de publicar a API desta versão (orange_auth_user lê a coluna em toda
-- requisição autenticada). Idempotente.
ALTER TABLE `users`
  ADD COLUMN IF NOT EXISTS `whatsappNews` BOOLEAN NOT NULL DEFAULT false AFTER `whatsapp`;
