<?php

declare(strict_types=1);

function orange_token_hash(string $token): string
{
    return hash('sha256', $token);
}

function orange_random_token(): string
{
    return rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
}

function orange_verification_resend_allowed(?string $lastSentAt, int $now): bool
{
    return $lastSentAt === null || orange_timestamp($lastSentAt) <= $now - 60;
}

function orange_auth_rate(string $route, int $limit): void
{
    orange_rate_limit('auth:' . $route, $limit, 60);
}

function orange_get_user_by_email(string $email): ?array
{
    $statement = orange_db()->prepare('SELECT * FROM users WHERE email = ? LIMIT 1');
    $statement->execute([$email]);
    $user = $statement->fetch();
    return is_array($user) ? $user : null;
}

function orange_create_mfa_challenge(array $user): array
{
    $token = orange_random_token();
    $expires = time() + 5 * 60;
    $db = orange_db();
    $delete = $db->prepare('DELETE FROM auth_challenges WHERE userId = ?');
    $delete->execute([$user['id']]);
    $insert = $db->prepare(
        'INSERT INTO auth_challenges (id, tokenHash, userId, expiresAt) VALUES (?, ?, ?, ?)',
    );
    $insert->execute([
        orange_uuid(),
        orange_token_hash($token),
        $user['id'],
        gmdate('Y-m-d H:i:s', $expires),
    ]);
    orange_set_cookie('orange_mfa_challenge', $token, $expires);
    return ['mfaRequired' => true];
}

function orange_register(array $body): never
{
    orange_auth_rate('register', 5);
    $email = strtolower(orange_string($body, 'email'));
    $name = orange_string($body, 'name');
    $password = is_string($body['password'] ?? null) ? $body['password'] : '';
    if (!orange_validate_email($email)) {
        orange_fail(400, 'Informe um endereço de e-mail válido.');
    }
    if (isset($body['name']) && (!is_string($body['name']) || orange_text_length($name) < 2 || orange_text_length($name) > 120)) {
        orange_fail(400, 'O nome precisa ter entre 2 e 120 caracteres.');
    }
    if (!orange_validate_password($password)) {
        orange_fail(400, 'A senha precisa ter entre 12 e 128 caracteres.');
    }
    // Aceite dos Termos e da Privacidade: obrigatório, e guardado com data e versão
    // (src/account.php). Checado antes do SMTP para a recusa não depender do e-mail.
    orange_require_terms($body);
    // Origem do lead (UTM e site que indicou), opcional; validada em src/metrics.php.
    $leadSource = orange_lead_source_from_body($body);
    if (!orange_smtp_configured()) {
        orange_fail(503, 'O envio de e-mail ainda não está configurado. Tente novamente mais tarde.');
    }

    $db = orange_db();
    $userId = orange_uuid();
    $token = orange_random_token();
    $now = orange_now();
    try {
        $db->beginTransaction();
        $insertUser = $db->prepare(
            'INSERT INTO users (id, email, name, passwordHash, role, emailVerified, termsAcceptedAt, termsVersion, createdAt, updatedAt)
             VALUES (?, ?, ?, ?, \'CUSTOMER\', false, ?, ?, ?, ?)',
        );
        [$termsAt, $termsVersion] = orange_terms_accepted_columns($now);
        $insertUser->execute([
            $userId,
            $email,
            $name === '' ? null : $name,
            orange_hash_password($password),
            $termsAt,
            $termsVersion,
            $now,
            $now,
        ]);
        orange_lead_source_save($db, $userId, $leadSource, 'EMAIL');
        $insertToken = $db->prepare(
            'INSERT INTO email_verification_tokens (id, tokenHash, userId, expiresAt)
             VALUES (?, ?, ?, ?)',
        );
        $insertToken->execute([
            orange_uuid(),
            orange_token_hash($token),
            $userId,
            gmdate('Y-m-d H:i:s', time() + 24 * 60 * 60),
        ]);
        $site = orange_origin();
        try {
            orange_send_verification($email, $name, $site . '/confirmar-email?token=' . rawurlencode($token));
        } catch (OrangeApiError $mailError) {
            throw $mailError;
        } catch (Throwable $mailError) {
            // O motivo vai para o log do servidor (resposta do SMTP, sem senha); o cliente recebe um aviso claro.
            error_log('Orange register: e-mail de confirmação não enviado: ' . $mailError->getMessage());
            throw new OrangeApiError(503, 'Não conseguimos enviar o e-mail de confirmação agora. Tente novamente em alguns minutos.');
        }
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        if ($error instanceof PDOException && (string) $error->getCode() === '23000') {
            orange_fail(409, 'Já existe uma conta com este e-mail.');
        }
        throw $error;
    }
    orange_json(201, ['emailVerificationRequired' => true]);
}

function orange_verify_email(array $body): never
{
    orange_auth_rate('email-verify', 10);
    $token = orange_string($body, 'token');
    if (strlen($token) < 32 || strlen($token) > 128) {
        orange_fail(400, 'Link de confirmação inválido ou expirado.');
    }
    $db = orange_db();
    $db->beginTransaction();
    try {
        $statement = $db->prepare(
            'SELECT id, userId, usedAt FROM email_verification_tokens
             WHERE tokenHash = ? AND expiresAt > ? LIMIT 1',
        );
        $statement->execute([orange_token_hash($token), orange_now()]);
        $record = $statement->fetch();
        if (!$record) {
            orange_fail(401, 'Link de confirmação inválido ou expirado.');
        }
        $userLock = $db->prepare('SELECT id, email, emailVerified FROM users WHERE id = ? LIMIT 1 FOR UPDATE');
        $userLock->execute([$record['userId']]);
        $user = $userLock->fetch();
        if (!is_array($user)) {
            orange_fail(401, 'Link de confirmação inválido ou expirado.');
        }
        $now = orange_now();
        $email = strtolower((string) $user['email']);
        $welcomeEmailEligible = false;

        if ($record['usedAt'] === null && (int) $user['emailVerified'] !== 1) {
            $updateToken = $db->prepare(
                'UPDATE email_verification_tokens SET usedAt = ? WHERE id = ? AND usedAt IS NULL AND expiresAt > ?',
            );
            $updateToken->execute([$now, $record['id'], $now]);
            if ($updateToken->rowCount() !== 1) {
                orange_fail(401, 'Link de confirmação inválido ou expirado.');
            }
            $updateUser = $db->prepare('UPDATE users SET emailVerified = true, updatedAt = ? WHERE id = ?');
            $updateUser->execute([$now, $record['userId']]);

            $unsubscribeCheck = $db->prepare('SELECT 1 FROM email_unsubscribes WHERE email = ? LIMIT 1');
            $unsubscribeCheck->execute([$email]);
            $welcomeEmailEligible = !$unsubscribeCheck->fetchColumn();
        }
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
    $welcomeEmailSent = $welcomeEmailEligible ? orange_deliver_welcome_email($email) : null;
    orange_json(200, ['ok' => true, 'welcomeEmailSent' => $welcomeEmailSent]);
}

/** Envia as boas-vindas (cupom de 10%) sem derrubar o fluxo se o SMTP falhar. */
function orange_deliver_welcome_email(string $email): bool
{
    try {
        orange_send_welcome_email($email, orange_unsubscribe_url($email));
        return true;
    } catch (Throwable $error) {
        error_log('Orange welcome email delivery failed: ' . get_class($error));
        return false;
    }
}

/** Boas-vindas para conta que acabou de ser criada ou confirmada fora do link (ex.: Google). */
function orange_welcome_new_account(string $email): ?bool
{
    $email = strtolower($email);
    $unsubscribed = orange_db()->prepare('SELECT 1 FROM email_unsubscribes WHERE email = ? LIMIT 1');
    $unsubscribed->execute([$email]);
    return $unsubscribed->fetchColumn() ? null : orange_deliver_welcome_email($email);
}

function orange_resend_verification(array $body): never
{
    orange_auth_rate('email-resend', 3);
    $email = strtolower(orange_string($body, 'email'));
    if (!orange_validate_email($email)) {
        orange_fail(400, 'Informe um endereço de e-mail válido.');
    }
    if (!orange_smtp_configured()) {
        orange_fail(503, 'O envio de e-mail ainda não está configurado. Tente novamente mais tarde.');
    }

    $db = orange_db();
    $db->beginTransaction();
    try {
        $lookup = $db->prepare(
            'SELECT id, email, name, emailVerified FROM users WHERE email = ? LIMIT 1 FOR UPDATE',
        );
        $lookup->execute([$email]);
        $user = $lookup->fetch();
        if (is_array($user) && (int) $user['emailVerified'] !== 1) {
            $latestToken = $db->prepare(
                'SELECT createdAt FROM email_verification_tokens WHERE userId = ? ORDER BY createdAt DESC LIMIT 1',
            );
            $latestToken->execute([$user['id']]);
            $lastSentAt = $latestToken->fetchColumn();
            $lastSentAt = is_string($lastSentAt) ? $lastSentAt : null;

            if (orange_verification_resend_allowed($lastSentAt, time())) {
                $delete = $db->prepare('DELETE FROM email_verification_tokens WHERE userId = ? AND usedAt IS NULL');
                $delete->execute([$user['id']]);
                $token = orange_random_token();
                $insert = $db->prepare(
                    'INSERT INTO email_verification_tokens (id, tokenHash, userId, expiresAt)
                     VALUES (?, ?, ?, ?)',
                );
                $insert->execute([
                    orange_uuid(),
                    orange_token_hash($token),
                    $user['id'],
                    gmdate('Y-m-d H:i:s', time() + 24 * 60 * 60),
                ]);
                $name = is_string($user['name'] ?? null) ? $user['name'] : '';
                $site = orange_origin();
                try {
                    orange_send_verification(
                        $email,
                        $name,
                        $site . '/confirmar-email?token=' . rawurlencode($token),
                    );
                } catch (OrangeApiError $mailError) {
                    throw $mailError;
                } catch (Throwable $mailError) {
                    error_log('Orange resend: e-mail de confirmação não enviado: ' . $mailError->getMessage());
                    throw new OrangeApiError(503, 'Não conseguimos enviar o e-mail de confirmação agora. Tente novamente em alguns minutos.');
                }
            }
        }
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }

    orange_json(200, [
        'message' => 'Se a conta ainda precisar de confirmação, enviaremos um novo link. Se acabou de solicitar, aguarde um minuto antes de tentar novamente.',
    ]);
}

function orange_login(array $body): never
{
    orange_auth_rate('login', 5);
    $email = strtolower(orange_string($body, 'email'));
    $password = is_string($body['password'] ?? null) ? $body['password'] : '';
    if (!orange_validate_email($email) || !orange_validate_password($password)) {
        orange_fail(400, 'Informe um e-mail e uma senha válidos.');
    }
    $user = orange_get_user_by_email($email);
    // Conta com exclusão vencida: apaga aqui, antes de olhar a senha. Se o cron que varre
    // as exclusões parar, a conta ainda não volta a ser usada — a própria tentativa de
    // entrar cumpre o pedido, e a resposta é a mesma de um e-mail que não existe.
    if ($user && orange_account_deletion_due($user)) {
        orange_purge_account(orange_db(), (string) $user['id']);
        $user = null;
    }
    if (!$user) {
        password_verify($password, password_hash(bin2hex(random_bytes(16)), PASSWORD_DEFAULT));
        orange_fail(401, 'E-mail ou senha inválidos.');
    }
    if (!password_verify($password, (string) $user['passwordHash'])) {
        orange_fail(401, 'E-mail ou senha inválidos.');
    }
    if (!empty($user['disabledAt'])) {
        // Conta bloqueada pelo painel (clientes ou equipe).
        orange_fail(403, 'Esta conta está bloqueada. Fale com o atendimento.');
    }
    if ((int) $user['emailVerified'] !== 1) {
        orange_fail(403, 'Confirme seu e-mail pelo link enviado antes de entrar.');
    }
    if ((bool) $user['mfaEnabled']) {
        orange_json(200, orange_create_mfa_challenge($user));
    }
    orange_json(200, orange_create_session($user));
}

function orange_verify_mfa_login(array $body): never
{
    orange_auth_rate('mfa-login', 5);
    $token = orange_cookie('orange_mfa_challenge');
    $code = orange_string($body, 'code');
    if (orange_text_length($code) < 6 || orange_text_length($code) > 32) {
        orange_fail(400, 'Código MFA inválido.');
    }
    if ($token === null) {
        orange_fail(401, 'Desafio MFA ausente ou expirado.');
    }
    $db = orange_db();
    $statement = $db->prepare(
        'SELECT c.id AS challengeId, c.expiresAt, u.*
         FROM auth_challenges c JOIN users u ON u.id = c.userId
         WHERE c.tokenHash = ? LIMIT 1',
    );
    $statement->execute([orange_token_hash($token)]);
    $user = $statement->fetch();
    if (!$user || orange_timestamp((string) $user['expiresAt']) <= time() || !(bool) $user['mfaEnabled']
        || !empty($user['disabledAt'])) {
        if ($user) {
            $delete = $db->prepare('DELETE FROM auth_challenges WHERE id = ?');
            $delete->execute([$user['challengeId']]);
        }
        orange_clear_cookie('orange_mfa_challenge');
        orange_fail(401, 'Desafio MFA ausente ou expirado.');
    }
    if (!orange_verify_mfa($user, $code, true)) {
        orange_fail(401, 'Código MFA inválido.');
    }
    $delete = $db->prepare('DELETE FROM auth_challenges WHERE id = ? AND expiresAt > ?');
    $delete->execute([$user['challengeId'], orange_now()]);
    if ($delete->rowCount() !== 1) {
        orange_fail(401, 'Desafio MFA já utilizado ou expirado.');
    }
    orange_json(200, orange_create_session($user));
}

function orange_forgot_password(array $body): never
{
    orange_auth_rate('forgot-password', 3);
    $email = strtolower(orange_string($body, 'email'));
    if (!orange_validate_email($email)) {
        orange_fail(400, 'Informe um endereço de e-mail válido.');
    }
    if (orange_smtp_configured()) {
        $user = orange_get_user_by_email($email);
        if ($user) {
            $db = orange_db();
            $delete = $db->prepare('DELETE FROM password_reset_tokens WHERE userId = ? AND usedAt IS NULL');
            $delete->execute([$user['id']]);
            $token = orange_random_token();
            $insert = $db->prepare(
                'INSERT INTO password_reset_tokens (id, tokenHash, userId, expiresAt) VALUES (?, ?, ?, ?)',
            );
            $insert->execute([
                orange_uuid(),
                orange_token_hash($token),
                $user['id'],
                gmdate('Y-m-d H:i:s', time() + 30 * 60),
            ]);
            $site = orange_origin();
            try {
                $name = is_string($user['name'] ?? null) ? $user['name'] : '';
                orange_send_password_reset($email, $name, $site . '/redefinir-senha?token=' . rawurlencode($token));
            } catch (Throwable $error) {
                $remove = $db->prepare('DELETE FROM password_reset_tokens WHERE tokenHash = ?');
                $remove->execute([orange_token_hash($token)]);
                throw $error;
            }
        }
    }
    orange_json(200, ['message' => 'Se o e-mail estiver cadastrado, enviaremos um link para redefinir a senha.']);
}

function orange_reset_password(array $body): never
{
    orange_auth_rate('reset-password', 5);
    $token = orange_string($body, 'token');
    $password = is_string($body['password'] ?? null) ? $body['password'] : '';
    if (strlen($token) < 32 || strlen($token) > 128 || !orange_validate_password($password)) {
        orange_fail(400, 'Link inválido ou senha fora dos requisitos.');
    }
    $db = orange_db();
    $db->beginTransaction();
    try {
        $statement = $db->prepare(
            'SELECT id, userId FROM password_reset_tokens
             WHERE tokenHash = ? AND usedAt IS NULL AND expiresAt > ? LIMIT 1',
        );
        $statement->execute([orange_token_hash($token), orange_now()]);
        $record = $statement->fetch();
        if (!$record) {
            orange_fail(401, 'Link inválido ou expirado.');
        }
        $now = orange_now();
        $consume = $db->prepare(
            'UPDATE password_reset_tokens SET usedAt = ? WHERE id = ? AND usedAt IS NULL AND expiresAt > ?',
        );
        $consume->execute([$now, $record['id'], $now]);
        if ($consume->rowCount() !== 1) {
            orange_fail(401, 'Link inválido ou expirado.');
        }
        // Quem redefine pelo link do e-mail escolheu a própria senha: deixa de ser provisória.
        $update = $db->prepare('UPDATE users SET passwordHash = ?, mustChangePassword = false, passwordChangedAt = ?, updatedAt = ? WHERE id = ?');
        $update->execute([orange_hash_password($password), $now, $now, $record['userId']]);
        foreach (['auth_sessions', 'auth_challenges'] as $table) {
            $delete = $db->prepare("DELETE FROM {$table} WHERE userId = ?");
            $delete->execute([$record['userId']]);
        }
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
    orange_clear_cookie('orange_session');
    orange_clear_cookie('orange_mfa_challenge');
    orange_json(200, ['ok' => true]);
}

function orange_start_mfa_setup(array $user): never
{
    if ((bool) $user['mfaEnabled']) {
        orange_fail(409, 'MFA já está ativado nesta conta.');
    }
    $secret = orange_create_totp_secret();
    $encrypted = orange_encrypt_mfa($secret);
    $update = orange_db()->prepare('UPDATE users SET mfaPendingSecret = ?, updatedAt = ? WHERE id = ?');
    $update->execute([$encrypted, orange_now(), $user['id']]);
    $label = rawurlencode('Orange:' . $user['email']);
    $issuer = rawurlencode('Orange');
    orange_json(201, [
        'secret' => $secret,
        'otpauthUrl' => "otpauth://totp/{$label}?secret={$secret}&issuer={$issuer}&algorithm=SHA1&digits=6&period=30",
    ]);
}

function orange_enable_mfa(array $user, array $body): never
{
    $code = orange_string($body, 'code');
    if (orange_text_length($code) < 6 || orange_text_length($code) > 32) {
        orange_fail(400, 'Código MFA inválido.');
    }
    $statement = orange_db()->prepare('SELECT mfaPendingSecret FROM users WHERE id = ?');
    $statement->execute([$user['id']]);
    $pending = $statement->fetchColumn();
    if (!is_string($pending) || $pending === '') {
        orange_fail(409, 'Inicie a configuração MFA antes de confirmar.');
    }
    $secret = orange_decrypt_mfa($pending);
    if (!orange_verify_totp($secret, $code)) {
        orange_fail(401, 'Código MFA inválido.');
    }
    $backupCodes = [];
    $hashes = [];
    for ($index = 0; $index < 8; $index++) {
        $backup = strtoupper(bin2hex(random_bytes(6)));
        $code = substr($backup, 0, 6) . '-' . substr($backup, 6);
        $backupCodes[] = $code;
        $hashes[] = hash('sha256', orange_normalize_backup_code($code));
    }
    $update = orange_db()->prepare(
        'UPDATE users SET mfaEnabled = true, mfaSecret = ?, mfaPendingSecret = NULL, mfaBackupCodes = ?, updatedAt = ? WHERE id = ?',
    );
    $update->execute([
        orange_encrypt_mfa($secret),
        json_encode($hashes, JSON_THROW_ON_ERROR),
        orange_now(),
        $user['id'],
    ]);
    orange_json(200, ['enabled' => true, 'backupCodes' => $backupCodes]);
}

function orange_disable_mfa(array $user, array $body): never
{
    $code = orange_string($body, 'code');
    if (orange_text_length($code) < 6 || orange_text_length($code) > 32) {
        orange_fail(400, 'Código MFA inválido.');
    }
    $statement = orange_db()->prepare('SELECT * FROM users WHERE id = ?');
    $statement->execute([$user['id']]);
    $record = $statement->fetch();
    if (!$record || !(bool) $record['mfaEnabled'] || empty($record['mfaSecret'])) {
        orange_fail(409, 'MFA não está ativado.');
    }
    if ((bool) ($record['mfaRequired'] ?? false)) {
        orange_fail(403, 'O dono da conta exige a verificação em duas etapas nesta conta. Só ele pode tirar essa exigência.');
    }
    if (!orange_verify_mfa($record, $code, true)) {
        orange_fail(401, 'Código MFA inválido.');
    }
    $db = orange_db();
    $db->beginTransaction();
    try {
        $update = $db->prepare(
            'UPDATE users SET mfaEnabled = false, mfaSecret = NULL, mfaPendingSecret = NULL, mfaBackupCodes = NULL, updatedAt = ? WHERE id = ?',
        );
        $update->execute([orange_now(), $user['id']]);
        $delete = $db->prepare('DELETE FROM auth_challenges WHERE userId = ?');
        $delete->execute([$user['id']]);
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
    orange_json(200, ['enabled' => false]);
}

/** Troca de senha com a sessão aberta (obrigatória para quem está com a senha provisória). */
function orange_change_password(array $user, array $body): never
{
    orange_auth_rate('password-change', 5);
    $current = is_string($body['currentPassword'] ?? null) ? $body['currentPassword'] : '';
    $next = is_string($body['newPassword'] ?? null) ? $body['newPassword'] : '';
    $statement = orange_db()->prepare('SELECT passwordHash FROM users WHERE id = ? LIMIT 1');
    $statement->execute([$user['id']]);
    $hash = (string) $statement->fetchColumn();
    if ($current === '' || !password_verify($current, $hash)) {
        orange_fail(401, 'A senha atual não confere.');
    }
    if (!orange_validate_password($next)) {
        orange_fail(400, 'A nova senha precisa ter entre 12 e 128 caracteres.');
    }
    if (hash_equals($current, $next)) {
        orange_fail(400, 'A nova senha precisa ser diferente da atual.');
    }
    if ($user['role'] === 'ADMIN' && ($weak = orange_password_weakness($next, (string) $user['email'], $user['name'] ?? null)) !== null) {
        orange_fail(400, $weak);
    }
    $db = orange_db();
    $db->beginTransaction();
    try {
        $update = $db->prepare('UPDATE users SET passwordHash = ?, mustChangePassword = false, passwordChangedAt = ?, updatedAt = ? WHERE id = ?');
        $update->execute([orange_hash_password($next), orange_now(), orange_now(), $user['id']]);
        // Derruba as outras sessões abertas: quem tinha a senha antiga sai.
        $delete = $db->prepare('DELETE FROM auth_sessions WHERE userId = ? AND tokenHash <> ?');
        $delete->execute([$user['id'], orange_token_hash((string) orange_cookie('orange_session'))]);
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
    if ($user['role'] === 'ADMIN') {
        orange_audit($user, 'staff.password_change', 'user', $user['id'], ['provisoria' => $user['mustChangePassword'] ? 'sim' : 'não']);
    }
    $fresh = orange_auth_user();
    orange_json(200, orange_identity($fresh));
}

/** Confirma a senha (e o MFA, se ativo) e libera ações sensíveis nesta sessão por alguns minutos. */
function orange_elevate_session(array $user, array $body): never
{
    orange_auth_rate('elevate', 5);
    $password = is_string($body['password'] ?? null) ? $body['password'] : '';
    $statement = orange_db()->prepare('SELECT * FROM users WHERE id = ? LIMIT 1');
    $statement->execute([$user['id']]);
    $record = $statement->fetch();
    if (!$record || $password === '' || !password_verify($password, (string) $record['passwordHash'])) {
        orange_fail(401, 'Senha incorreta.');
    }
    if ((bool) $record['mfaEnabled']) {
        $code = orange_string($body, 'code');
        if ($code === '') {
            orange_fail(401, 'Informe também o código do app autenticador.', 'reauth_mfa');
        }
        if (!orange_verify_mfa($record, $code, false)) {
            orange_fail(401, 'Código do app autenticador inválido.', 'reauth_mfa');
        }
    }
    $until = gmdate('Y-m-d H:i:s', time() + ORANGE_ELEVATION_MINUTES * 60);
    $update = orange_db()->prepare('UPDATE auth_sessions SET elevatedUntil = ? WHERE tokenHash = ?');
    $update->execute([$until, orange_token_hash((string) orange_cookie('orange_session'))]);
    orange_audit($user, 'staff.reauth', 'user', $user['id']);
    orange_json(200, ['elevatedUntil' => orange_iso_date($until)]);
}

/**
 * Atualiza o que a própria pessoa pode mudar na conta: nome e WhatsApp.
 * E-mail e papel não entram aqui — trocar e-mail exige reconfirmação, e papel é do painel.
 * Enviar null em whatsapp apaga o número guardado.
 */
function orange_update_me(array $user, array $body): never
{
    orange_auth_rate('profile-update', 20);
    $allowed = ['name', 'whatsapp', 'whatsappNews'];
    foreach (array_keys($body) as $key) {
        if (!in_array($key, $allowed, true)) {
            orange_fail(400, 'Campo que não pode ser alterado por aqui: ' . $key . '.');
        }
    }
    if ($body === []) {
        orange_fail(400, 'Envie o nome ou o WhatsApp para atualizar.');
    }

    $sets = [];
    $params = [];
    if (array_key_exists('name', $body)) {
        // Nome em branco volta a conta para "sem nome": o site trata isso.
        $name = is_string($body['name']) ? trim($body['name']) : '';
        if ($name !== '') {
            $length = orange_text_length($name);
            if ($length < 2 || $length > 120) {
                orange_fail(400, 'O nome precisa ter entre 2 e 120 caracteres.');
            }
            // Sem caracteres de controle nem quebras de linha num campo de uma linha.
            $name = preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $name) ?? $name;
            $name = trim((string) preg_replace('/\s{2,}/u', ' ', $name));
        }
        $sets[] = 'name = ?';
        $params[] = $name === '' ? null : $name;
    }
    $numeroFinal = array_key_exists('whatsapp', $body)
        ? orange_whatsapp_normalize($body['whatsapp'])
        : ($user['whatsapp'] === null ? null : (string) $user['whatsapp']);
    if (array_key_exists('whatsapp', $body)) {
        $sets[] = 'whatsapp = ?';
        $params[] = $numeroFinal;
    }
    if (array_key_exists('whatsappNews', $body)) {
        if (!is_bool($body['whatsappNews'])) {
            orange_fail(400, 'O aceite para novidades no WhatsApp precisa ser verdadeiro ou falso.');
        }
        // Aceite sem número não existe: seria consentimento para um canal que não dá para
        // usar, e sobraria ligado se a pessoa cadastrasse um número depois, sem pedir.
        if ($body['whatsappNews'] === true && $numeroFinal === null) {
            orange_fail(400, 'Cadastre seu WhatsApp antes de aceitar receber novidades por lá.');
        }
        $sets[] = 'whatsappNews = ?';
        $params[] = $body['whatsappNews'] ? 1 : 0;
    }
    // Apagar o número desliga o aceite junto: o canal deixou de existir.
    if (array_key_exists('whatsapp', $body) && $numeroFinal === null && !array_key_exists('whatsappNews', $body)) {
        $sets[] = 'whatsappNews = ?';
        $params[] = 0;
    }

    $sets[] = 'updatedAt = ?';
    $params[] = orange_now();
    $params[] = $user['id'];
    orange_db()->prepare('UPDATE users SET ' . implode(', ', $sets) . ' WHERE id = ?')->execute($params);
    if ($user['role'] === 'ADMIN') {
        orange_audit($user, 'staff.profile_update', 'user', (string) $user['id'], ['campos' => array_keys($body)]);
    }
    orange_json(200, orange_identity(orange_auth_user()));
}

function orange_auth_route(string $method, string $path): bool
{
    if ($method === 'GET' && $path === '/api/auth/status') {
        orange_json(200, ['module' => 'auth', 'status' => 'ready', 'message' => 'Authentication API is available.']);
    }
    if ($method === 'GET' && $path === '/api/auth/oauth/providers') {
        orange_json(200, [
            'google' => orange_google_configured(),
            'apple' => false,
            'passwordReset' => orange_smtp_configured(),
        ]);
    }
    if ($method === 'GET' && $path === '/api/auth/oauth/google') {
        orange_auth_rate('oauth', 20);
        orange_google_start();
    }
    if ($method === 'GET' && $path === '/api/auth/oauth/google/callback') {
        orange_auth_rate('oauth', 20);
        orange_google_callback();
    }
    if (preg_match('#^/api/auth/oauth/apple(?:/callback)?$#', $path) === 1) {
        orange_auth_rate('oauth', 20);
        orange_fail(503, 'O login com Apple ainda não está habilitado.');
    }
    if ($method === 'POST' && $path === '/api/auth/register') {
        orange_register(orange_body());
    }
    if ($method === 'POST' && $path === '/api/auth/email/verify') {
        orange_verify_email(orange_body());
    }
    if ($method === 'POST' && $path === '/api/auth/email/resend') {
        orange_resend_verification(orange_body());
    }
    if ($method === 'POST' && $path === '/api/auth/login') {
        orange_login(orange_body());
    }
    if ($method === 'POST' && $path === '/api/auth/mfa/verify-login') {
        orange_verify_mfa_login(orange_body());
    }
    if ($method === 'GET' && $path === '/api/auth/me') {
        orange_json(200, orange_identity(orange_auth_user()));
    }
    if ($method === 'PATCH' && $path === '/api/auth/me') {
        orange_update_me(orange_auth_user(), orange_body());
    }
    if ($method === 'GET' && $path === '/api/auth/admin/me') {
        $user = orange_auth_user(true);
        orange_json(200, ['id' => $user['id'], 'email' => $user['email'], 'role' => 'ADMIN']);
    }
    if ($method === 'GET' && $path === '/api/auth/admin/access') {
        orange_json(200, orange_access_summary(orange_auth_user(true)));
    }
    if ($method === 'POST' && $path === '/api/auth/password/change') {
        orange_change_password(orange_auth_user(), orange_body());
    }
    if ($method === 'POST' && $path === '/api/auth/elevate') {
        orange_elevate_session(orange_auth_user(true), orange_body());
    }
    if ($method === 'POST' && $path === '/api/auth/password/forgot') {
        orange_forgot_password(orange_body());
    }
    if ($method === 'POST' && $path === '/api/auth/password/reset') {
        orange_reset_password(orange_body());
    }
    if ($method === 'POST' && $path === '/api/auth/mfa/setup') {
        orange_start_mfa_setup(orange_auth_user());
    }
    if ($method === 'POST' && $path === '/api/auth/mfa/enable') {
        orange_enable_mfa(orange_auth_user(), orange_body());
    }
    if ($method === 'POST' && $path === '/api/auth/mfa/disable') {
        orange_disable_mfa(orange_auth_user(), orange_body());
    }
    if ($method === 'POST' && $path === '/api/auth/logout') {
        $session = orange_cookie('orange_session');
        $challenge = orange_cookie('orange_mfa_challenge');
        if ($session !== null) {
            $delete = orange_db()->prepare('DELETE FROM auth_sessions WHERE tokenHash = ?');
            $delete->execute([orange_token_hash($session)]);
        }
        if ($challenge !== null) {
            $delete = orange_db()->prepare('DELETE FROM auth_challenges WHERE tokenHash = ?');
            $delete->execute([orange_token_hash($challenge)]);
        }
        orange_clear_cookie('orange_session');
        orange_clear_cookie('orange_mfa_challenge');
        orange_json(200, ['ok' => true]);
    }
    return false;
}
