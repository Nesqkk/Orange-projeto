-- Origem dos leads: de onde veio cada cadastro (UTM da campanha, site que indicou e se foi por e-mail ou Google).
-- Rode no phpMyAdmin, no banco da API, DEPOIS de um backup. Rodar duas vezes dá erro de coluna/índice
-- duplicado e não muda nada.
-- Enquanto esta migration não rodar, o cadastro continua funcionando normalmente (a API só não grava a
-- origem) e a tela "Métricas" do painel avisa que falta rodá-la.
-- Cadastros antigos ficam com tudo NULL: aparecem como "Sem origem" e o método é deduzido pelo vínculo Google.

ALTER TABLE `users`
  ADD COLUMN `utmSource` VARCHAR(100) NULL AFTER `emailVerified`,
  ADD COLUMN `utmMedium` VARCHAR(100) NULL AFTER `utmSource`,
  ADD COLUMN `utmCampaign` VARCHAR(150) NULL AFTER `utmMedium`,
  -- Só o domínio do site que trouxe a pessoa (ex.: instagram.com), nunca o endereço completo.
  ADD COLUMN `signupReferrer` VARCHAR(255) NULL AFTER `utmCampaign`,
  -- EMAIL ou GOOGLE.
  ADD COLUMN `signupMethod` VARCHAR(10) NULL AFTER `signupReferrer`,
  ADD KEY `users_role_createdAt_idx` (`role`, `createdAt`),
  ADD KEY `users_utmSource_idx` (`utmSource`);
