<?php

declare(strict_types=1);

// Clientes (GET/POST/PATCH/DELETE /api/admin/customers...) e planos (/api/admin/plans...).
// Ver clientes: customers.view. Criar, editar, bloquear e excluir: customers.manage.
// Planos: qualquer conta da equipe vê (a visão geral usa); alterar exige plans.manage.
// Toda alteração registra orange_audit(...) (src/audit.php), sem senha.

const ORANGE_CUSTOMER_SELECT = 'SELECT u.id, u.email, u.name, u.createdAt, u.emailVerified, u.mfaEnabled, u.disabledAt,
        COUNT(t.id) AS ticketCount, MAX(t.updatedAt) AS lastTicketAt,
        (SELECT COUNT(*) FROM oauth_accounts o WHERE o.userId = u.id AND o.provider = \'GOOGLE\') AS googleCount
     FROM users u LEFT JOIN support_tickets t ON t.userId = u.id';
const ORANGE_CUSTOMER_GROUP = ' GROUP BY u.id, u.email, u.name, u.createdAt, u.emailVerified, u.mfaEnabled, u.disabledAt';

function orange_plan_payload(array $plan): array
{
    $plan['createdAt'] = orange_iso_date($plan['createdAt']);
    $plan['updatedAt'] = orange_iso_date($plan['updatedAt']);
    $plan['priceInCents'] = (int) $plan['priceInCents'];
    $plan['active'] = (bool) $plan['active'];
    return $plan;
}

function orange_customer_payload(array $customer): array
{
    return [
        'id' => $customer['id'],
        'email' => $customer['email'],
        'name' => $customer['name'],
        'createdAt' => orange_iso_date($customer['createdAt']),
        'emailVerified' => (bool) $customer['emailVerified'],
        'mfaEnabled' => (bool) $customer['mfaEnabled'],
        'google' => (int) $customer['googleCount'] > 0,
        'disabledAt' => orange_iso_date($customer['disabledAt'] ?? null),
        'lastTicketAt' => orange_iso_date($customer['lastTicketAt'] ?? null),
        '_count' => ['tickets' => (int) $customer['ticketCount']],
    ];
}

function orange_customer_load(string $customerId): array
{
    $statement = orange_db()->prepare(
        ORANGE_CUSTOMER_SELECT . ' WHERE u.id = ? AND u.role = \'CUSTOMER\'' . ORANGE_CUSTOMER_GROUP . ' LIMIT 1',
    );
    $statement->execute([$customerId]);
    $customer = $statement->fetch();
    if (!$customer) {
        orange_fail(404, 'Cliente não encontrado.');
    }
    return orange_customer_payload($customer);
}

function orange_customer_name_input(array $body, bool $required): ?string
{
    if (!array_key_exists('name', $body) || !is_string($body['name'])) {
        if ($required) {
            orange_fail(400, 'O nome do cliente é obrigatório.');
        }
        return null;
    }
    $name = orange_string($body, 'name');
    if (orange_text_length($name) > 120 || strlen($name) > 480) {
        orange_fail(400, 'O nome pode ter no máximo 120 caracteres.');
    }
    return $name;
}

function orange_customer_email_input(mixed $value): string
{
    $email = is_string($value) ? strtolower(trim($value)) : '';
    if (!orange_validate_email($email)) {
        orange_fail(400, 'Informe um e-mail válido.');
    }
    return $email;
}

function orange_customer_email_taken(string $email, ?string $exceptId = null): void
{
    $check = orange_db()->prepare('SELECT id FROM users WHERE email = ? LIMIT 1');
    $check->execute([$email]);
    $found = $check->fetchColumn();
    if ($found !== false && $found !== $exceptId) {
        orange_fail(409, 'Já existe uma conta com esse e-mail.');
    }
}

function orange_customer_create(array $admin, array $body): never
{
    $name = orange_customer_name_input($body, false) ?? '';
    $email = orange_customer_email_input($body['email'] ?? null);
    $password = is_string($body['password'] ?? null) ? $body['password'] : '';
    if (!orange_validate_password($password)) {
        orange_fail(400, 'A senha inicial precisa ter entre 12 e 128 caracteres.');
    }
    $verified = $body['emailVerified'] ?? true;
    if (!is_bool($verified)) {
        orange_fail(400, 'Envie "emailVerified" como verdadeiro ou falso.');
    }
    orange_customer_email_taken($email);

    $id = orange_uuid();
    $now = orange_now();
    try {
        $insert = orange_db()->prepare(
            'INSERT INTO users (id, email, name, passwordHash, role, emailVerified, createdBy, createdAt, updatedAt)
             VALUES (?, ?, ?, ?, \'CUSTOMER\', ?, ?, ?, ?)',
        );
        $insert->execute([
            $id, $email, $name === '' ? null : $name, orange_hash_password($password),
            $verified ? 1 : 0, $admin['id'], $now, $now,
        ]);
    } catch (PDOException $error) {
        if ((string) $error->getCode() === '23000') {
            orange_fail(409, 'Já existe uma conta com esse e-mail.');
        }
        throw $error;
    }
    orange_audit($admin, 'customer.create', 'user', $id, ['email' => $email, 'emailConfirmado' => $verified]);
    orange_json(201, orange_customer_load($id));
}

function orange_customer_update(array $admin, string $customerId, array $body): never
{
    $db = orange_db();
    $current = $db->prepare('SELECT id, email, name, emailVerified, disabledAt FROM users WHERE id = ? AND role = \'CUSTOMER\' LIMIT 1');
    $current->execute([$customerId]);
    $customer = $current->fetch();
    if (!$customer) {
        orange_fail(404, 'Cliente não encontrado.');
    }

    $updates = [];
    $params = [];
    $details = [];
    $block = null;

    $name = orange_customer_name_input($body, false);
    if ($name !== null && $name !== (string) $customer['name']) {
        $updates[] = 'name = ?';
        $params[] = $name === '' ? null : $name;
        $details['nome'] = ['de' => $customer['name'], 'para' => $name === '' ? null : $name];
    }
    if (array_key_exists('email', $body)) {
        $email = orange_customer_email_input($body['email']);
        if ($email !== $customer['email']) {
            orange_customer_email_taken($email, $customerId);
            $updates[] = 'email = ?';
            $params[] = $email;
            $details['email'] = ['de' => $customer['email'], 'para' => $email];
        }
    }
    if (array_key_exists('emailVerified', $body)) {
        if (!is_bool($body['emailVerified'])) {
            orange_fail(400, 'Envie "emailVerified" como verdadeiro ou falso.');
        }
        if ($body['emailVerified'] !== ((int) $customer['emailVerified'] === 1)) {
            $updates[] = 'emailVerified = ?';
            $params[] = $body['emailVerified'] ? 1 : 0;
            $details['emailConfirmado'] = $body['emailVerified'];
        }
    }
    if (array_key_exists('disabled', $body)) {
        if (!is_bool($body['disabled'])) {
            orange_fail(400, 'Envie "disabled" como verdadeiro ou falso.');
        }
        if ($body['disabled'] !== !empty($customer['disabledAt'])) {
            $block = $body['disabled'];
            $updates[] = 'disabledAt = ?';
            $params[] = $block ? orange_now() : null;
        }
    }
    if ($updates === [] && !array_key_exists('name', $body) && !array_key_exists('email', $body)
        && !array_key_exists('emailVerified', $body) && !array_key_exists('disabled', $body)) {
        orange_fail(400, 'Nada para alterar. Envie nome, e-mail, emailVerified ou disabled.');
    }

    if ($updates !== []) {
        $updates[] = 'updatedAt = ?';
        $params[] = orange_now();
        $params[] = $customerId;
        try {
            $db->beginTransaction();
            $update = $db->prepare('UPDATE users SET ' . implode(', ', $updates) . ' WHERE id = ? AND role = \'CUSTOMER\'');
            $update->execute($params);
            if ($block === true || isset($details['email'])) {
                // Bloqueio ou troca de e-mail encerram as sessões abertas do cliente.
                orange_customer_end_sessions($db, $customerId);
            }
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            if ($error instanceof PDOException && (string) $error->getCode() === '23000') {
                orange_fail(409, 'Já existe uma conta com esse e-mail.');
            }
            throw $error;
        }
        $email = $details['email']['para'] ?? $customer['email'];
        if ($block !== null) {
            orange_audit($admin, $block ? 'customer.block' : 'customer.unblock', 'user', $customerId, ['email' => $email]);
        }
        if ($details !== []) {
            orange_audit($admin, 'customer.update', 'user', $customerId, ['email' => $email] + $details);
        }
    }
    orange_json(200, orange_customer_load($customerId));
}

function orange_customer_delete(array $admin, string $customerId): never
{
    $db = orange_db();
    $current = $db->prepare('SELECT email, name FROM users WHERE id = ? AND role = \'CUSTOMER\' LIMIT 1');
    $current->execute([$customerId]);
    $customer = $current->fetch();
    if (!$customer) {
        orange_fail(404, 'Cliente não encontrado.');
    }
    $tickets = $db->prepare('SELECT COUNT(*) FROM support_tickets WHERE userId = ?');
    $tickets->execute([$customerId]);
    $ticketCount = (int) $tickets->fetchColumn();
    try {
        // Chamados, sessões e vínculos com Google saem junto (chaves em cascata).
        $delete = $db->prepare('DELETE FROM users WHERE id = ? AND role = \'CUSTOMER\'');
        $delete->execute([$customerId]);
    } catch (PDOException $error) {
        if ((string) $error->getCode() === '23000') {
            orange_fail(409, 'Este cliente tem registros ligados à conta (como pedidos) e não pode ser excluído. Bloqueie a conta em vez de excluir.');
        }
        throw $error;
    }
    if ($delete->rowCount() !== 1) {
        orange_fail(404, 'Cliente não encontrado.');
    }
    orange_audit($admin, 'customer.delete', 'user', $customerId, [
        'email' => $customer['email'],
        'nome' => $customer['name'],
        'chamadosApagados' => $ticketCount,
    ]);
    orange_json(200, ['ok' => true]);
}

function orange_customer_require(string $customerId): array
{
    $statement = orange_db()->prepare(
        'SELECT id, email, name, mfaEnabled FROM users WHERE id = ? AND role = \'CUSTOMER\' LIMIT 1',
    );
    $statement->execute([$customerId]);
    $customer = $statement->fetch();
    if (!$customer) {
        orange_fail(404, 'Cliente não encontrado.');
    }
    return $customer;
}

// Encerra sessões e desafios de MFA em andamento do cliente.
function orange_customer_end_sessions(PDO $db, string $customerId): void
{
    foreach (['auth_sessions', 'auth_challenges'] as $table) {
        $db->prepare("DELETE FROM {$table} WHERE userId = ?")->execute([$customerId]);
    }
}

// POST /api/admin/customers/{id}/password
// { "mode": "link" } manda o e-mail de redefinição (link vale 30 minutos);
// { "mode": "set", "password": "..." } troca a senha na hora. Nos dois casos as sessões caem.
function orange_customer_password(array $admin, string $customerId, array $body): never
{
    $customer = orange_customer_require($customerId);
    $mode = is_string($body['mode'] ?? null) ? $body['mode'] : '';
    if (!in_array($mode, ['link', 'set'], true)) {
        orange_fail(400, 'Escolha como redefinir: "link" (por e-mail) ou "set" (nova senha).');
    }
    $db = orange_db();

    if ($mode === 'set') {
        $password = is_string($body['password'] ?? null) ? $body['password'] : '';
        if (!orange_validate_password($password)) {
            orange_fail(400, 'A nova senha precisa ter entre 12 e 128 caracteres.');
        }
        try {
            $db->beginTransaction();
            $db->prepare('UPDATE users SET passwordHash = ?, updatedAt = ? WHERE id = ? AND role = \'CUSTOMER\'')
                ->execute([orange_hash_password($password), orange_now(), $customerId]);
            $db->prepare('DELETE FROM password_reset_tokens WHERE userId = ? AND usedAt IS NULL')->execute([$customerId]);
            orange_customer_end_sessions($db, $customerId);
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $error;
        }
        orange_audit($admin, 'customer.password_set', 'user', $customerId, ['email' => $customer['email']]);
        orange_json(200, ['ok' => true, 'message' => 'Senha trocada. O cliente precisa entrar de novo com a senha nova.']);
    }

    if (!orange_smtp_configured()) {
        orange_fail(503, 'O envio de e-mail não está configurado no servidor. Defina uma nova senha em vez de mandar o link.');
    }
    $token = orange_random_token();
    $tokenHash = orange_token_hash($token);
    $db->prepare('DELETE FROM password_reset_tokens WHERE userId = ? AND usedAt IS NULL')->execute([$customerId]);
    $db->prepare('INSERT INTO password_reset_tokens (id, tokenHash, userId, expiresAt) VALUES (?, ?, ?, ?)')
        ->execute([orange_uuid(), $tokenHash, $customerId, gmdate('Y-m-d H:i:s', time() + 30 * 60)]);
    try {
        $name = is_string($customer['name'] ?? null) ? $customer['name'] : '';
        orange_send_password_reset(
            (string) $customer['email'],
            $name,
            orange_origin() . '/redefinir-senha?token=' . rawurlencode($token),
        );
    } catch (Throwable) {
        $db->prepare('DELETE FROM password_reset_tokens WHERE tokenHash = ?')->execute([$tokenHash]);
        orange_fail(502, 'Não foi possível enviar o e-mail de redefinição. Tente de novo em instantes.');
    }
    orange_customer_end_sessions($db, $customerId);
    orange_audit($admin, 'customer.password_reset_link', 'user', $customerId, ['email' => $customer['email']]);
    orange_json(200, ['ok' => true, 'message' => 'Link de redefinição enviado para ' . $customer['email'] . '. Ele vale por 30 minutos.']);
}

// POST /api/admin/customers/{id}/mfa-reset: desliga a verificação em 2 etapas (cliente perdeu o celular).
function orange_customer_mfa_reset(array $admin, string $customerId): never
{
    $customer = orange_customer_require($customerId);
    if (!(bool) $customer['mfaEnabled']) {
        orange_fail(409, 'Este cliente não usa verificação em 2 etapas.');
    }
    $db = orange_db();
    try {
        $db->beginTransaction();
        $db->prepare(
            'UPDATE users SET mfaEnabled = false, mfaSecret = NULL, mfaPendingSecret = NULL, mfaBackupCodes = NULL, updatedAt = ?
             WHERE id = ? AND role = \'CUSTOMER\'',
        )->execute([orange_now(), $customerId]);
        orange_customer_end_sessions($db, $customerId);
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
    orange_audit($admin, 'customer.mfa_reset', 'user', $customerId, ['email' => $customer['email']]);
    orange_json(200, orange_customer_load($customerId));
}

function orange_admin_customers(string $method, string $path): bool
{
    if (preg_match('#^/api/admin/customers/([^/]+)/(password|mfa-reset)$#', $path, $match) === 1 && $method === 'POST') {
        $admin = orange_require_permission('customers.manage');
        $customerId = $match[1];
        if (!orange_valid_uuid($customerId)) {
            orange_fail(400, 'Identificador de cliente inválido.');
        }
        if ($match[2] === 'password') {
            orange_customer_password($admin, $customerId, orange_body());
        }
        orange_customer_mfa_reset($admin, $customerId);
    }
    if ($path === '/api/admin/customers' && $method === 'GET') {
        orange_require_permission('customers.view');
        $statement = orange_db()->query(
            ORANGE_CUSTOMER_SELECT . ' WHERE u.role = \'CUSTOMER\'' . ORANGE_CUSTOMER_GROUP . ' ORDER BY u.createdAt DESC, u.email ASC',
        );
        orange_json(200, array_map('orange_customer_payload', $statement->fetchAll()));
    }
    if ($path === '/api/admin/customers' && $method === 'POST') {
        $admin = orange_require_permission('customers.manage');
        orange_customer_create($admin, orange_body());
    }
    if (preg_match('#^/api/admin/customers/([^/]+)$#', $path, $match) === 1 && in_array($method, ['PATCH', 'DELETE'], true)) {
        $admin = orange_require_permission('customers.manage');
        $customerId = $match[1];
        if (!orange_valid_uuid($customerId)) {
            orange_fail(400, 'Identificador de cliente inválido.');
        }
        if ($method === 'DELETE') {
            orange_customer_delete($admin, $customerId);
        }
        orange_customer_update($admin, $customerId, orange_body());
    }
    return false;
}

function orange_plans(string $method, string $path): bool
{
    if ($path === '/api/admin/plans' && $method === 'GET') {
        orange_auth_user(true);
        $statement = orange_db()->query('SELECT * FROM plans ORDER BY createdAt DESC');
        orange_json(200, array_map('orange_plan_payload', $statement->fetchAll()));
    }
    if ($path === '/api/admin/plans' && $method === 'POST') {
        $admin = orange_require_permission('plans.manage');
        $body = orange_body();
        $name = orange_string($body, 'name');
        $price = $body['priceInCents'] ?? null;
        $interval = orange_string($body, 'interval');
        if (preg_match_all('/./us', $name) < 2 || preg_match_all('/./us', $name) > 120) {
            orange_fail(400, 'O nome precisa ter entre 2 e 120 caracteres.');
        }
        if (!is_int($price) || $price < 0 || $price > 100000000) {
            orange_fail(400, 'O valor do plano é inválido.');
        }
        if (!in_array($interval, ['MONTHLY', 'YEARLY', 'ONCE'], true)) {
            orange_fail(400, 'O intervalo do plano é inválido.');
        }
        $now = orange_now();
        try {
            $insert = orange_db()->prepare(
                'INSERT INTO plans (id, name, priceInCents, `interval`, active, createdAt, updatedAt)
                 VALUES (?, ?, ?, ?, true, ?, ?)',
            );
            $insert->execute([orange_uuid(), $name, $price, $interval, $now, $now]);
        } catch (PDOException $error) {
            if ((string) $error->getCode() === '23000') {
                orange_fail(409, 'Já existe um plano com esse nome.');
            }
            throw $error;
        }
        $query = orange_db()->prepare('SELECT * FROM plans WHERE name = ? LIMIT 1');
        $query->execute([$name]);
        $plan = $query->fetch();
        if (!$plan) {
            throw new RuntimeException('New plan could not be loaded after insert.');
        }
        orange_audit($admin, 'plan.create', 'plan', (string) $plan['id'], [
            'nome' => $name, 'valorEmCentavos' => $price, 'intervalo' => $interval,
        ]);
        orange_json(201, orange_plan_payload($plan));
    }
    if (preg_match('#^/api/admin/plans/([^/]+)$#', $path, $match) === 1 && in_array($method, ['PATCH', 'DELETE'], true)) {
        $admin = orange_require_permission('plans.manage');
        $planId = $match[1];
        if (!orange_valid_uuid($planId)) {
            orange_fail(400, 'Identificador de plano inválido.');
        }
        $before = orange_db()->prepare('SELECT * FROM plans WHERE id = ? LIMIT 1');
        $before->execute([$planId]);
        $previous = $before->fetch();
        if ($method === 'DELETE') {
            $delete = orange_db()->prepare('DELETE FROM plans WHERE id = ?');
            $delete->execute([$planId]);
            if ($delete->rowCount() !== 1) {
                orange_fail(404, 'Plano não encontrado.');
            }
            orange_audit($admin, 'plan.delete', 'plan', $planId, [
                'nome' => $previous['name'] ?? null,
                'valorEmCentavos' => isset($previous['priceInCents']) ? (int) $previous['priceInCents'] : null,
            ]);
            orange_json(200, ['ok' => true]);
        }

        $body = orange_body();
        $updates = [];
        $parameters = [];
        $changed = [];
        if (array_key_exists('name', $body)) {
            $name = orange_string($body, 'name');
            if (preg_match_all('/./us', $name) < 2 || preg_match_all('/./us', $name) > 120) {
                orange_fail(400, 'O nome precisa ter entre 2 e 120 caracteres.');
            }
            $updates[] = 'name = ?';
            $parameters[] = $name;
            $changed['nome'] = $name;
        }
        if (array_key_exists('priceInCents', $body)) {
            $price = $body['priceInCents'];
            if (!is_int($price) || $price < 0 || $price > 100000000) {
                orange_fail(400, 'O valor do plano é inválido.');
            }
            $updates[] = 'priceInCents = ?';
            $parameters[] = $price;
            $changed['valorEmCentavos'] = $price;
        }
        if (array_key_exists('interval', $body)) {
            $interval = orange_string($body, 'interval');
            if (!in_array($interval, ['MONTHLY', 'YEARLY', 'ONCE'], true)) {
                orange_fail(400, 'O intervalo do plano é inválido.');
            }
            $updates[] = '`interval` = ?';
            $parameters[] = $interval;
            $changed['intervalo'] = $interval;
        }
        if (array_key_exists('active', $body)) {
            if (!is_bool($body['active'])) {
                orange_fail(400, 'O status do plano é inválido.');
            }
            $updates[] = 'active = ?';
            $parameters[] = $body['active'] ? 1 : 0;
            $changed['ativo'] = $body['active'];
        }
        if ($updates) {
            $updates[] = 'updatedAt = ?';
            $parameters[] = orange_now();
            $parameters[] = $planId;
            try {
                $update = orange_db()->prepare('UPDATE plans SET ' . implode(', ', $updates) . ' WHERE id = ?');
                $update->execute($parameters);
            } catch (PDOException $error) {
                if ((string) $error->getCode() === '23000') {
                    orange_fail(409, 'Já existe um plano com esse nome.');
                }
                throw $error;
            }
        }
        $query = orange_db()->prepare('SELECT * FROM plans WHERE id = ? LIMIT 1');
        $query->execute([$planId]);
        $plan = $query->fetch();
        if (!$plan) {
            orange_fail(404, 'Plano não encontrado.');
        }
        if ($changed !== []) {
            orange_audit($admin, 'plan.update', 'plan', $planId, ['plano' => $previous['name'] ?? $plan['name']] + $changed);
        }
        orange_json(200, orange_plan_payload($plan));
    }
    return false;
}
