<?php

declare(strict_types=1);

// Registro de ações da equipe (auditoria).
// Toda rota que ALTERA dados pelo painel deve chamar:
//   orange_audit($admin, 'customer.update', 'user', $id, ['campos' => ['name']]);
// Nunca grave senhas, tokens ou segredos em $details.

function orange_audit(array $actor, string $action, ?string $targetType = null, ?string $targetId = null, array $details = []): void
{
    try {
        $insert = orange_db()->prepare(
            'INSERT INTO audit_log (id, actorId, actorEmail, action, targetType, targetId, details, ip, createdAt)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        );
        $insert->execute([
            orange_uuid(),
            $actor['id'] ?? null,
            $actor['email'] ?? null,
            substr($action, 0, 80),
            $targetType !== null ? substr($targetType, 0, 40) : null,
            $targetId,
            $details === [] ? null : json_encode($details, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE),
            substr((string) ($_SERVER['REMOTE_ADDR'] ?? ''), 0, 64) ?: null,
            orange_now(),
        ]);
    } catch (Throwable $error) {
        // A auditoria nunca derruba a ação principal.
        error_log('Orange audit: não foi possível registrar ' . $action . ' (' . get_class($error) . ').');
    }
}

/** Data AAAA-MM-DD do filtro (dia no fuso de quem olha) em UTC. $offsetMinutes = Date.getTimezoneOffset() do navegador. */
function orange_audit_date(string $value, bool $endOfDay, int $offsetMinutes): ?string
{
    if ($value === '') {
        return null;
    }
    $date = DateTimeImmutable::createFromFormat('!Y-m-d', $value, new DateTimeZone('UTC'));
    if (!$date || $date->format('Y-m-d') !== $value) {
        orange_fail(400, 'Use datas no formato AAAA-MM-DD.');
    }
    if ($endOfDay) {
        $date = $date->modify('+1 day');
    }
    return $date->modify(($offsetMinutes >= 0 ? '+' : '') . $offsetMinutes . ' minutes')->format('Y-m-d H:i:s');
}

/** Segunda barreira: se alguma rota gravou senha ou token por engano, não devolve isso para a tela. */
function orange_audit_redact(array $details): array
{
    foreach ($details as $key => $value) {
        if (is_string($key) && preg_match('/pass|senha|token|secret|segredo|api_?key/i', $key) === 1) {
            $details[$key] = '[oculto]';
        } elseif (is_array($value)) {
            $details[$key] = orange_audit_redact($value);
        }
    }
    return $details;
}

function orange_audit_payload(array $row): array
{
    $details = null;
    if (is_string($row['details'] ?? null) && $row['details'] !== '') {
        $decoded = json_decode($row['details'], true);
        $details = orange_audit_redact(is_array($decoded) ? $decoded : ['texto' => $row['details']]);
    }
    return [
        'id' => $row['id'],
        'action' => $row['action'],
        'actorId' => $row['actorId'],
        'actorEmail' => $row['actorEmail'],
        'actorName' => $row['actorName'] ?? null,
        'targetType' => $row['targetType'],
        'targetId' => $row['targetId'],
        'details' => $details,
        'ip' => $row['ip'],
        'createdAt' => orange_iso_date($row['createdAt']),
    ];
}

/** Rotas da tela "Auditoria": GET /api/admin/audit (audit.view), só leitura. */
function orange_audit_route(string $method, string $path): bool
{
    if ($path !== '/api/admin/audit') {
        return false;
    }
    if ($method !== 'GET') {
        orange_fail(405, 'O registro de ações é só para leitura.');
    }
    orange_require_permission('audit.view');
    $db = orange_db();
    $where = [];
    $params = [];

    // Ação exata ("staff.create") ou um grupo inteiro ("staff." ou "staff.*").
    $action = trim((string) ($_GET['action'] ?? ''));
    if ($action !== '') {
        if (preg_match('/^[a-z0-9_.-]{1,80}\*?$/i', $action) !== 1) {
            orange_fail(400, 'Filtro de ação inválido.');
        }
        if (str_ends_with($action, '*') || str_ends_with($action, '.')) {
            $where[] = 'a.action LIKE ?';
            $params[] = addcslashes(rtrim($action, '*'), '%_\\') . '%';
        } else {
            $where[] = 'a.action = ?';
            $params[] = $action;
        }
    }
    // Pessoa: id exato da conta ou parte do e-mail.
    $actor = trim((string) ($_GET['actor'] ?? ''));
    if ($actor !== '') {
        if (orange_text_length($actor) > 254) {
            orange_fail(400, 'Filtro de pessoa longo demais.');
        }
        if (orange_valid_uuid($actor)) {
            $where[] = 'a.actorId = ?';
            $params[] = $actor;
        } else {
            $where[] = 'a.actorEmail LIKE ?';
            $params[] = '%' . addcslashes(strtolower($actor), '%_\\') . '%';
        }
    }
    $targetType = trim((string) ($_GET['targetType'] ?? ''));
    if ($targetType !== '') {
        if (preg_match('/^[a-z0-9_.-]{1,40}$/i', $targetType) !== 1) {
            orange_fail(400, 'Filtro de tipo inválido.');
        }
        $where[] = 'a.targetType = ?';
        $params[] = $targetType;
    }
    $targetId = trim((string) ($_GET['targetId'] ?? ''));
    if ($targetId !== '') {
        if (strlen($targetId) > 191) {
            orange_fail(400, 'Filtro de alvo longo demais.');
        }
        $where[] = 'a.targetId = ?';
        $params[] = $targetId;
    }
    $offset = (int) ($_GET['tzOffset'] ?? 0);
    if ($offset < -840 || $offset > 840) {
        orange_fail(400, 'Fuso horário inválido.');
    }
    $from = orange_audit_date(trim((string) ($_GET['from'] ?? '')), false, $offset);
    $to = orange_audit_date(trim((string) ($_GET['to'] ?? '')), true, $offset);
    if ($from !== null && $to !== null && $from >= $to) {
        orange_fail(400, 'A data inicial precisa ser antes da final.');
    }
    if ($from !== null) {
        $where[] = 'a.createdAt >= ?';
        $params[] = $from;
    }
    if ($to !== null) {
        $where[] = 'a.createdAt < ?';
        $params[] = $to;
    }

    $page = max(1, min(10000, (int) ($_GET['page'] ?? 1)));
    $perPage = min(100, max(10, (int) ($_GET['perPage'] ?? 25)));
    $sqlWhere = $where === [] ? '' : ' WHERE ' . implode(' AND ', $where);

    $total = $db->prepare('SELECT COUNT(*) FROM audit_log a' . $sqlWhere);
    $total->execute($params);
    $list = $db->prepare(
        'SELECT a.*, u.name AS actorName FROM audit_log a LEFT JOIN users u ON u.id = a.actorId' . $sqlWhere
        . ' ORDER BY a.createdAt DESC, a.id DESC LIMIT ' . $perPage . ' OFFSET ' . (($page - 1) * $perPage),
    );
    $list->execute($params);

    // Opções dos filtros: ações já registradas e quem já fez alguma coisa.
    $actions = $db->query('SELECT DISTINCT action FROM audit_log ORDER BY action LIMIT 200')->fetchAll(PDO::FETCH_COLUMN);
    $actors = $db->query(
        'SELECT a.actorId AS id, MAX(a.actorEmail) AS email, MAX(u.name) AS name
         FROM audit_log a LEFT JOIN users u ON u.id = a.actorId
         WHERE a.actorId IS NOT NULL GROUP BY a.actorId ORDER BY email LIMIT 200',
    )->fetchAll();
    $targetTypes = $db->query(
        'SELECT DISTINCT targetType FROM audit_log WHERE targetType IS NOT NULL ORDER BY targetType LIMIT 100',
    )->fetchAll(PDO::FETCH_COLUMN);

    orange_json(200, [
        'entries' => array_map('orange_audit_payload', $list->fetchAll()),
        'total' => (int) $total->fetchColumn(),
        'page' => $page,
        'perPage' => $perPage,
        'actions' => array_map('strval', $actions),
        'actors' => $actors,
        'targetTypes' => array_map('strval', $targetTypes),
    ]);
}
