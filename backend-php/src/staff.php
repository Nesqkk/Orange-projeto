<?php

declare(strict_types=1);

// Equipe: criar contas de funcionários, mudar nível/permissões, bloquear e excluir.
//   GET    /api/admin/staff              lista da equipe + catálogo de permissões (staff.manage)
//   GET    /api/admin/staff/permissions  só o catálogo (staff.manage)
//   POST   /api/admin/staff              cria conta da equipe (dono)
//   PATCH  /api/admin/staff/{id}         nome, nível, permissões, bloqueio, nova senha (dono)
//   DELETE /api/admin/staff/{id}         exclui a conta (dono)
// Ver é liberado para quem tem staff.manage; ALTERAR é só para o dono (OWNER), para ninguém
// conseguir subir o próprio nível. Toda alteração registra orange_audit(...) sem senha.
//
// Segurança da conta criada pelo dono:
//   - a senha que o dono define é provisória: a pessoa troca no primeiro acesso (mustChangePassword);
//   - o dono pode exigir verificação em duas etapas (mfaRequired; ligado por padrão em contas novas);
//   - até concluir esses passos a conta não tem nenhuma permissão (ver orange_staff_pending);
//   - criar, alterar e excluir exigem que o dono confirme a senha há menos de 10 min (POST /api/auth/elevate);
//   - senhas fracas (com nome/e-mail, sequências comuns, pouca variedade) são recusadas.

const ORANGE_STAFF_COLUMNS = 'id, email, name, adminLevel, permissions, mustChangePassword, mfaRequired, passwordChangedAt, mfaEnabled, emailVerified, disabledAt, createdBy, lastLoginAt, createdAt, updatedAt';

/** Nível efetivo: contas ADMIN antigas sem nível contam como dono. */
function orange_staff_level(array $row): string
{
    $level = $row['adminLevel'] ?? null;
    return in_array($level, ORANGE_ADMIN_LEVELS, true) ? $level : 'OWNER';
}

function orange_staff_payload(array $row, string $viewerId): array
{
    $stored = is_string($row['permissions'] ?? null) ? json_decode($row['permissions'], true) : null;
    return [
        'id' => $row['id'],
        'email' => $row['email'],
        'name' => $row['name'],
        'level' => orange_staff_level($row),
        'permissions' => orange_staff_permissions($row + ['role' => 'ADMIN'], true),
        'pending' => orange_staff_pending($row + ['role' => 'ADMIN']),
        'mustChangePassword' => (bool) ($row['mustChangePassword'] ?? false),
        'mfaRequired' => (bool) ($row['mfaRequired'] ?? false),
        'passwordChangedAt' => orange_iso_date($row['passwordChangedAt'] ?? null),
        'lastLoginAt' => orange_iso_date($row['lastLoginAt'] ?? null),
        'customPermissions' => is_array($stored),
        'mfaEnabled' => (bool) $row['mfaEnabled'],
        'disabledAt' => orange_iso_date($row['disabledAt'] ?? null),
        'createdBy' => $row['createdBy'] ?? null,
        'createdAt' => orange_iso_date($row['createdAt']),
        'updatedAt' => orange_iso_date($row['updatedAt'] ?? null),
        'isSelf' => $row['id'] === $viewerId,
    ];
}

function orange_staff_find(string $id, bool $lock = false): ?array
{
    $statement = orange_db()->prepare(
        'SELECT ' . ORANGE_STAFF_COLUMNS . ' FROM users WHERE id = ? AND role = \'ADMIN\' LIMIT 1' . ($lock ? ' FOR UPDATE' : ''),
    );
    $statement->execute([$id]);
    $row = $statement->fetch();
    return $row ?: null;
}

/** Donos ativos (trava as linhas dentro da transação, para dois pedidos ao mesmo tempo não zerarem os donos). */
function orange_staff_active_owner_ids(): array
{
    $statement = orange_db()->query(
        'SELECT id FROM users WHERE role = \'ADMIN\' AND disabledAt IS NULL
         AND (adminLevel IS NULL OR adminLevel = \'OWNER\') FOR UPDATE',
    );
    return array_map('strval', $statement->fetchAll(PDO::FETCH_COLUMN));
}

function orange_staff_require_owner(array $admin): void
{
    if (!orange_is_owner($admin)) {
        orange_fail(403, 'Só o dono da conta pode criar, alterar ou excluir contas da equipe.');
    }
}

function orange_staff_name(array $body): string
{
    if (!is_string($body['name'] ?? null)) {
        orange_fail(400, 'Informe o nome da pessoa.');
    }
    $name = orange_string($body, 'name');
    if (orange_text_length($name) < 2 || orange_text_length($name) > 120) {
        orange_fail(400, 'O nome precisa ter entre 2 e 120 caracteres.');
    }
    return $name;
}

function orange_staff_level_input(mixed $value): string
{
    if (!is_string($value) || !in_array($value, ORANGE_ADMIN_LEVELS, true)) {
        orange_fail(400, 'Nível inválido. Use OWNER (dono), MANAGER (gerente) ou STAFF (funcionário).');
    }
    return $value;
}

function orange_staff_password(mixed $value, string $email = '', ?string $name = null): string
{
    if (!is_string($value) || !orange_validate_password($value)) {
        orange_fail(400, 'A senha precisa ter entre 12 e 128 caracteres.');
    }
    $weak = orange_password_weakness($value, $email, $name);
    if ($weak !== null) {
        orange_fail(400, $weak);
    }
    return $value;
}

function orange_staff_bool(array $body, string $key, string $label): bool
{
    if (!is_bool($body[$key] ?? null)) {
        orange_fail(400, "Envie \"{$label}\" como verdadeiro ou falso.");
    }
    return $body[$key];
}

function orange_staff_create(array $admin, array $body): never
{
    $name = orange_staff_name($body);
    $email = strtolower(orange_string($body, 'email'));
    if (!orange_validate_email($email)) {
        orange_fail(400, 'Informe um e-mail válido.');
    }
    orange_rate_limit('staff:create', 10, 3600);
    $password = orange_staff_password($body['password'] ?? null, $email, $name);
    $level = orange_staff_level_input($body['level'] ?? null);
    // Padrão seguro: conta nova da equipe precisa ativar a verificação em duas etapas.
    $mfaRequired = array_key_exists('mfaRequired', $body) ? orange_staff_bool($body, 'mfaRequired', 'mfaRequired') : true;
    $permissions = null;
    if ($level !== 'OWNER' && array_key_exists('permissions', $body) && $body['permissions'] !== null) {
        $permissions = orange_clean_permissions($body['permissions']);
    }

    $db = orange_db();
    $exists = $db->prepare('SELECT role FROM users WHERE email = ? LIMIT 1');
    $exists->execute([$email]);
    $existingRole = $exists->fetchColumn();
    if ($existingRole !== false) {
        orange_fail(409, $existingRole === 'ADMIN'
            ? 'Esse e-mail já faz parte da equipe.'
            : 'Esse e-mail já tem uma conta de cliente. Use outro e-mail para a conta da equipe.');
    }

    $id = orange_uuid();
    $now = orange_now();
    try {
        // Conta criada pelo dono já nasce confirmada: quem entrega a senha inicial é ele.
        $insert = $db->prepare(
            'INSERT INTO users (id, email, name, passwordHash, role, adminLevel, permissions, mustChangePassword, mfaRequired, emailVerified, createdBy, createdAt, updatedAt)
             VALUES (?, ?, ?, ?, \'ADMIN\', ?, ?, true, ?, true, ?, ?, ?)',
        );
        $insert->execute([
            $id, $email, $name, orange_hash_password($password), $level,
            $permissions === null ? null : json_encode($permissions, JSON_THROW_ON_ERROR),
            $mfaRequired ? 1 : 0, $admin['id'], $now, $now,
        ]);
    } catch (PDOException $error) {
        if ((string) $error->getCode() === '23000') {
            orange_fail(409, 'Esse e-mail já tem uma conta.');
        }
        throw $error;
    }
    $row = orange_staff_find($id);
    if ($row === null) {
        throw new RuntimeException('Staff account could not be loaded after insert.');
    }
    orange_audit($admin, 'staff.create', 'user', $id, [
        'email' => $email,
        'nivel' => $level,
        'permissoes' => $permissions ?? 'padrão do nível',
        'mfaObrigatorio' => $mfaRequired ? 'sim' : 'não',
        'senha' => 'provisória',
    ]);
    orange_json(201, orange_staff_payload($row, (string) $admin['id']));
}

function orange_staff_update(array $admin, string $id, array $body): never
{
    $db = orange_db();
    $updates = [];
    $params = [];
    $details = [];
    $endSessions = false;

    try {
        $db->beginTransaction();
        $target = orange_staff_find($id, true);
        if ($target === null) {
            orange_fail(404, 'Conta da equipe não encontrada.');
        }
        $isSelf = $target['id'] === $admin['id'];
        $currentLevel = orange_staff_level($target);
        $nextLevel = $currentLevel;
        $nextDisabled = !empty($target['disabledAt']);

        if (array_key_exists('name', $body)) {
            $name = orange_staff_name($body);
            if ($name !== (string) $target['name']) {
                $updates[] = 'name = ?';
                $params[] = $name;
                $details['nome'] = ['de' => $target['name'], 'para' => $name];
            }
        }
        if (array_key_exists('level', $body)) {
            $nextLevel = orange_staff_level_input($body['level']);
            if ($nextLevel !== $currentLevel) {
                $updates[] = 'adminLevel = ?';
                $params[] = $nextLevel;
                $details['nivel'] = ['de' => $currentLevel, 'para' => $nextLevel];
            }
        }
        if ($nextLevel === 'OWNER') {
            // Dono tem tudo: a lista guardada não vale mais.
            if ($target['permissions'] !== null) {
                $updates[] = 'permissions = NULL';
            }
        } elseif (array_key_exists('permissions', $body)) {
            $permissions = $body['permissions'] === null ? null : orange_clean_permissions($body['permissions']);
            $updates[] = 'permissions = ?';
            $params[] = $permissions === null ? null : json_encode($permissions, JSON_THROW_ON_ERROR);
            $details['permissoes'] = $permissions ?? 'padrão do nível';
        } elseif ($nextLevel !== $currentLevel) {
            // Mudou o nível sem mandar lista: passa a usar o padrão do novo nível.
            $updates[] = 'permissions = NULL';
            $details['permissoes'] = 'padrão do nível';
        }
        if (array_key_exists('disabled', $body)) {
            if (!is_bool($body['disabled'])) {
                orange_fail(400, 'Envie "disabled" como verdadeiro ou falso.');
            }
            if ($body['disabled'] && $isSelf) {
                orange_fail(409, 'Você não pode bloquear a própria conta.');
            }
            if ($body['disabled'] !== $nextDisabled) {
                $nextDisabled = $body['disabled'];
                $updates[] = 'disabledAt = ?';
                $params[] = $nextDisabled ? orange_now() : null;
                $details['bloqueio'] = $nextDisabled ? 'bloqueada' : 'desbloqueada';
                $endSessions = $endSessions || $nextDisabled;
            }
        }
        if (array_key_exists('mfaRequired', $body)) {
            $mfaRequired = orange_staff_bool($body, 'mfaRequired', 'mfaRequired');
            if ($mfaRequired && $isSelf && !(bool) $target['mfaEnabled']) {
                orange_fail(409, 'Ative a verificação em duas etapas na sua conta (Segurança) antes de exigir de você mesmo.');
            }
            if ($mfaRequired !== (bool) $target['mfaRequired']) {
                $updates[] = 'mfaRequired = ?';
                $params[] = $mfaRequired ? 1 : 0;
                $details['mfaObrigatorio'] = $mfaRequired ? 'sim' : 'não';
            }
        }
        if (array_key_exists('password', $body)) {
            $password = orange_staff_password($body['password'], (string) $target['email'], $target['name']);
            $updates[] = 'passwordHash = ?';
            $params[] = orange_hash_password($password);
            // Senha que o dono define para outra pessoa é provisória: ela troca no próximo acesso.
            $updates[] = 'mustChangePassword = ?';
            $params[] = $isSelf ? 0 : 1;
            $updates[] = 'passwordChangedAt = ?';
            $params[] = orange_now();
            $details['senha'] = $isSelf ? 'redefinida' : 'redefinida (provisória)';
            // Nova senha derruba as sessões abertas (menos a de quem está mexendo na própria conta).
            $endSessions = true;
        }

        if ($updates === []) {
            $db->rollBack();
            orange_json(200, orange_staff_payload($target, (string) $admin['id']));
        }

        $wasActiveOwner = $currentLevel === 'OWNER' && empty($target['disabledAt']);
        $staysActiveOwner = $nextLevel === 'OWNER' && !$nextDisabled;
        if ($wasActiveOwner && !$staysActiveOwner) {
            $owners = orange_staff_active_owner_ids();
            if (count(array_diff($owners, [$target['id']])) === 0) {
                orange_fail(409, 'Esta é a única conta de dono ativa. Promova outra pessoa a dono antes de rebaixar ou bloquear esta.');
            }
        }

        $updates[] = 'updatedAt = ?';
        $params[] = orange_now();
        $params[] = $id;
        $update = $db->prepare('UPDATE users SET ' . implode(', ', $updates) . ' WHERE id = ? AND role = \'ADMIN\'');
        $update->execute($params);

        if ($endSessions) {
            if ($isSelf) {
                $current = orange_cookie('orange_session');
                $delete = $db->prepare('DELETE FROM auth_sessions WHERE userId = ? AND tokenHash <> ?');
                $delete->execute([$id, hash('sha256', (string) $current)]);
            } else {
                $delete = $db->prepare('DELETE FROM auth_sessions WHERE userId = ?');
                $delete->execute([$id]);
            }
        }
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }

    $row = orange_staff_find($id);
    if ($row === null) {
        orange_fail(404, 'Conta da equipe não encontrada.');
    }
    $action = isset($details['bloqueio'])
        ? ($details['bloqueio'] === 'bloqueada' ? 'staff.block' : 'staff.unblock')
        : (isset($details['nivel']) || isset($details['permissoes']) ? 'staff.access' : 'staff.update');
    orange_audit($admin, $action, 'user', $id, ['email' => $row['email']] + $details);
    orange_json(200, orange_staff_payload($row, (string) $admin['id']));
}

function orange_staff_delete(array $admin, string $id): never
{
    if ($id === $admin['id']) {
        orange_fail(409, 'Você não pode excluir a própria conta.');
    }
    $db = orange_db();
    try {
        $db->beginTransaction();
        $target = orange_staff_find($id, true);
        if ($target === null) {
            orange_fail(404, 'Conta da equipe não encontrada.');
        }
        if (orange_staff_level($target) === 'OWNER' && empty($target['disabledAt'])) {
            $owners = orange_staff_active_owner_ids();
            if (count(array_diff($owners, [$target['id']])) === 0) {
                orange_fail(409, 'Esta é a única conta de dono ativa e não pode ser excluída.');
            }
        }
        // As respostas dessa pessoa nos chamados seriam apagadas junto (chave estrangeira em cascata).
        $messages = $db->prepare('SELECT COUNT(*) FROM ticket_messages WHERE authorId = ?');
        $messages->execute([$id]);
        $messageCount = (int) $messages->fetchColumn();
        if ($messageCount > 0) {
            orange_fail(409, 'Esta pessoa já respondeu ' . $messageCount . ($messageCount === 1 ? ' mensagem' : ' mensagens')
                . ' de clientes. Excluir apagaria esse histórico: bloqueie a conta em vez de excluir.');
        }
        $delete = $db->prepare('DELETE FROM users WHERE id = ? AND role = \'ADMIN\'');
        $delete->execute([$id]);
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
    orange_audit($admin, 'staff.delete', 'user', $id, [
        'email' => $target['email'],
        'nome' => $target['name'],
        'nivel' => orange_staff_level($target),
    ]);
    orange_json(200, ['ok' => true]);
}

function orange_staff_route(string $method, string $path): bool
{
    if ($path !== '/api/admin/staff' && !str_starts_with($path, '/api/admin/staff/')) {
        return false;
    }
    $admin = orange_require_permission('staff.manage');

    if ($path === '/api/admin/staff/permissions' && $method === 'GET') {
        orange_json(200, orange_permission_catalog());
    }
    if ($path === '/api/admin/staff' && $method === 'GET') {
        $statement = orange_db()->query(
            'SELECT ' . ORANGE_STAFF_COLUMNS . ' FROM users WHERE role = \'ADMIN\'
             ORDER BY disabledAt IS NOT NULL, FIELD(COALESCE(adminLevel, \'OWNER\'), \'OWNER\', \'MANAGER\', \'STAFF\'), name, email',
        );
        $viewerId = (string) $admin['id'];
        orange_json(200, [
            'staff' => array_map(static fn(array $row): array => orange_staff_payload($row, $viewerId), $statement->fetchAll()),
            'canManage' => orange_is_owner($admin),
            'catalog' => orange_permission_catalog(),
        ]);
    }
    if ($path === '/api/admin/staff' && $method === 'POST') {
        orange_staff_require_owner($admin);
        orange_require_elevated($admin);
        orange_staff_create($admin, orange_body());
    }
    if (preg_match('#^/api/admin/staff/([^/]+)$#', $path, $match) === 1 && in_array($method, ['PATCH', 'DELETE'], true)) {
        orange_staff_require_owner($admin);
        orange_require_elevated($admin);
        $id = $match[1];
        if (!orange_valid_uuid($id)) {
            orange_fail(400, 'Identificador de conta inválido.');
        }
        if ($method === 'DELETE') {
            orange_staff_delete($admin, $id);
        }
        orange_staff_update($admin, $id, orange_body());
    }
    orange_fail(404, 'Rota da equipe não encontrada.');
}
