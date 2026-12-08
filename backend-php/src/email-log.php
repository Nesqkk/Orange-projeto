<?php

declare(strict_types=1);

// Histórico de e-mails enviados e falhas (GET /api/admin/emails..., POST reenviar).
// Rotas protegidas com orange_require_permission('emails.view') (src/permissions.php).
// Toda alteração feita pelo painel registra orange_audit(...) (src/audit.php).
//
// Como registrar o tipo de um envio: chame, logo antes do orange_send_email / orange_send_*,
//   orange_email_context('verification', $userId, $relatedId);
// O contexto vale só para o PRÓXIMO envio (orange_send_email lê e limpa).

const ORANGE_EMAIL_KINDS = ['verification', 'password_reset', 'welcome', 'order_paid', 'support_reply', 'broadcast', 'broadcast_test', 'other'];
const ORANGE_EMAIL_RETENTION_DAYS = 180;

/** Guarda o tipo (e quem/o quê) do próximo e-mail enviado. */
function orange_email_context(string $kind, ?string $userId = null, ?string $relatedId = null): void
{
    $GLOBALS['orange_email_next_context'] = [
        'kind' => substr(preg_replace('/[^a-z0-9_.-]/', '', strtolower($kind)) ?: 'other', 0, 40),
        'userId' => $userId !== null && $userId !== '' ? substr($userId, 0, 191) : null,
        'relatedId' => $relatedId !== null && $relatedId !== '' ? substr($relatedId, 0, 191) : null,
    ];
}

/** Lê e limpa o contexto do próximo envio (usado pelo orange_send_email). */
function orange_email_context_take(): ?array
{
    $context = $GLOBALS['orange_email_next_context'] ?? null;
    unset($GLOBALS['orange_email_next_context']);
    return is_array($context) ? $context : null;
}

/** Tipo do e-mail pelo assunto, para envios sem contexto. */
function orange_email_kind_from_subject(string $subject): string
{
    if (str_starts_with($subject, '[Teste]')) {
        return 'broadcast_test';
    }
    if (str_starts_with($subject, 'Confirme seu cadastro')) {
        return 'verification';
    }
    if (str_starts_with($subject, 'Redefina sua senha')) {
        return 'password_reset';
    }
    if (str_starts_with($subject, 'Obrigado por se cadastrar')) {
        return 'welcome';
    }
    if (str_starts_with($subject, 'Pedido confirmado')) {
        return 'order_paid';
    }
    return 'other';
}

/** Etapa e mensagem de uma falha de envio, sem senha. */
function orange_email_error_details(Throwable $error): array
{
    if ($error instanceof OrangeSmtpError) {
        $stage = $error->stage !== '' ? $error->stage : orange_smtp_stage();
        $message = $error->getMessage();
    } elseif ($error instanceof OrangeApiError) {
        $stage = 'CONFIG';
        $message = $error->getMessage();
    } elseif ($error instanceof InvalidArgumentException) {
        $stage = 'HEADERS';
        $message = $error->getMessage();
    } else {
        $stage = function_exists('orange_smtp_stage') ? orange_smtp_stage() : 'SEND';
        $message = $error->getMessage();
    }
    // Defesa extra: a senha do SMTP nunca vai para o banco, nem em base64.
    $password = orange_config('SMTP_PASSWORD');
    if ($password !== '') {
        $message = str_replace([$password, base64_encode($password)], '***', $message);
    }
    $message = trim((string) preg_replace('/\s+/', ' ', $message));
    $stage = strtoupper(trim((string) preg_replace('/[^A-Za-z _-]/', '', $stage))) ?: 'SEND';
    return [substr($stage, 0, 40), mb_substr($message, 0, 300)];
}

/** Grava uma tentativa de envio. Nunca lança exceção. */
function orange_email_log_record(string $recipient, string $subject, ?array $context, float $started, ?Throwable $error): void
{
    try {
        $kind = $context['kind'] ?? orange_email_kind_from_subject($subject);
        [$stage, $message] = $error !== null ? orange_email_error_details($error) : [null, null];
        $row = [
            orange_uuid(),
            mb_substr(strtolower(trim($recipient)), 0, 254),
            mb_substr($subject, 0, 250),
            $kind,
            $error === null ? 'SENT' : 'FAILED',
            $stage,
            $message,
            $context['userId'] ?? null,
            $context['relatedId'] ?? null,
            (int) round((microtime(true) - $started) * 1000),
            orange_now(),
        ];
        $db = orange_db();
        // Dentro de uma transação (ex.: cadastro), uma falha desfaria o registro junto com o rollback.
        // Nesse caso a gravação fica para o fim da requisição, depois do commit/rollback.
        if ($db->inTransaction()) {
            $GLOBALS['orange_email_log_queue'][] = $row;
            if (empty($GLOBALS['orange_email_log_shutdown'])) {
                $GLOBALS['orange_email_log_shutdown'] = true;
                register_shutdown_function('orange_email_log_flush');
            }
            return;
        }
        orange_email_log_insert($row);
    } catch (Throwable $logError) {
        orange_email_log_warn($logError);
    }
}

function orange_email_log_flush(): void
{
    $queue = $GLOBALS['orange_email_log_queue'] ?? [];
    $GLOBALS['orange_email_log_queue'] = [];
    foreach ($queue as $row) {
        try {
            if (orange_db()->inTransaction()) {
                return; // Requisição terminou com transação aberta: não mistura o registro com ela.
            }
            orange_email_log_insert($row);
        } catch (Throwable $logError) {
            orange_email_log_warn($logError);
        }
    }
}

function orange_email_log_insert(array $row): void
{
    $db = orange_db();
    // userId pelo e-mail quando o contexto não trouxe.
    if ($row[7] === null) {
        $lookup = $db->prepare('SELECT id FROM users WHERE email = ? LIMIT 1');
        $lookup->execute([$row[1]]);
        $found = $lookup->fetchColumn();
        $row[7] = is_string($found) ? $found : null;
    }
    $db->prepare(
        'INSERT INTO email_log (id, toEmail, subject, kind, status, errorStage, errorMessage, userId, relatedId, durationMs, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )->execute($row);
    // Retenção: em ~1% das gravações, apaga o que passou de 180 dias.
    if (random_int(1, 100) === 1) {
        orange_email_log_prune();
    }
}

function orange_email_log_prune(): int
{
    $cutoff = gmdate('Y-m-d H:i:s', time() - ORANGE_EMAIL_RETENTION_DAYS * 86400);
    $delete = orange_db()->prepare('DELETE FROM email_log WHERE createdAt < ?');
    $delete->execute([$cutoff]);
    return $delete->rowCount();
}

/** Loga uma vez por requisição que o histórico falhou (ex.: migration ainda não rodada). */
function orange_email_log_warn(Throwable $error): void
{
    static $warned = false;
    if ($warned) {
        return;
    }
    $warned = true;
    $missing = $error instanceof PDOException && in_array((string) $error->getCode(), ['42S02', 'HY000'], true)
        && stripos($error->getMessage(), 'email_log') !== false;
    error_log($missing
        ? 'Orange email log: tabela email_log não existe (rode a migration 2026-11-28-07-emails.sql). Envio seguiu normalmente.'
        : 'Orange email log: não foi possível registrar o envio (' . get_class($error) . ').');
}

function orange_email_log_payload(array $row): array
{
    return [
        'id' => $row['id'],
        'toEmail' => $row['toEmail'],
        'subject' => $row['subject'],
        'kind' => $row['kind'],
        'status' => $row['status'],
        'errorStage' => $row['errorStage'],
        'errorMessage' => $row['errorMessage'],
        'userId' => $row['userId'],
        'relatedId' => $row['relatedId'],
        'durationMs' => (int) $row['durationMs'],
        'createdAt' => orange_iso_date($row['createdAt']),
    ];
}

/** Data do filtro (AAAA-MM-DD). $endOfDay inclui o dia todo. */
function orange_email_log_date(string $value, bool $endOfDay, int $offsetMinutes = 0): ?string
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
    // Meia-noite no fuso do navegador vira UTC (o banco grava em UTC).
    return $date->modify(($offsetMinutes >= 0 ? '+' : '-') . abs($offsetMinutes) . ' minutes')->format('Y-m-d H:i:s');
}

function orange_email_log_summary(PDO $db): array
{
    $since = static fn(int $seconds): string => gmdate('Y-m-d H:i:s', time() - $seconds);
    $count = $db->prepare(
        'SELECT COALESCE(SUM(status = \'SENT\'), 0) AS sent, COALESCE(SUM(status = \'FAILED\'), 0) AS failed
         FROM email_log WHERE createdAt >= ?',
    );
    $count->execute([$since(86400)]);
    $day = $count->fetch() ?: ['sent' => 0, 'failed' => 0];
    $count->execute([$since(7 * 86400)]);
    $week = $count->fetch() ?: ['sent' => 0, 'failed' => 0];
    $weekTotal = (int) $week['sent'] + (int) $week['failed'];

    $last = $db->query(
        'SELECT * FROM email_log WHERE status = \'FAILED\' ORDER BY createdAt DESC LIMIT 1',
    )->fetch();

    // Última hora: quantas falhas seguidas desde o último sucesso.
    $recent = $db->prepare('SELECT status, errorStage FROM email_log WHERE createdAt >= ? ORDER BY createdAt DESC LIMIT 50');
    $recent->execute([$since(3600)]);
    $streak = 0;
    $streakStage = null;
    foreach ($recent->fetchAll() as $row) {
        if ($row['status'] !== 'FAILED') {
            break;
        }
        $streak++;
        $streakStage ??= $row['errorStage'];
    }

    return [
        'sent24h' => (int) $day['sent'],
        'failed24h' => (int) $day['failed'],
        'sent7d' => (int) $week['sent'],
        'failed7d' => (int) $week['failed'],
        'failureRate7d' => $weekTotal > 0 ? round((int) $week['failed'] / $weekTotal * 100, 1) : 0.0,
        'lastFailure' => is_array($last) ? orange_email_log_payload($last) : null,
        'failureStreakLastHour' => $streak,
        'failureStreakStage' => $streakStage,
    ];
}

/** Admin pede um novo link de confirmação para um cliente que ainda não confirmou. */
function orange_email_admin_resend_verification(array $admin, array $body): never
{
    orange_rate_limit('admin-email-resend', 10, 60);
    $email = strtolower(orange_string($body, 'email'));
    $force = ($body['force'] ?? false) === true;
    if (!orange_validate_email($email)) {
        orange_fail(400, 'Informe um endereço de e-mail válido.');
    }
    if (!orange_smtp_configured()) {
        orange_fail(503, 'O envio de e-mail ainda não está configurado no servidor.');
    }
    $db = orange_db();
    $lookup = $db->prepare('SELECT id, email, name, emailVerified FROM users WHERE email = ? LIMIT 1');
    $lookup->execute([$email]);
    $user = $lookup->fetch();
    if (!is_array($user)) {
        orange_fail(404, 'Nenhuma conta com este e-mail.');
    }
    if ((int) $user['emailVerified'] === 1) {
        orange_fail(409, 'Este e-mail já está confirmado. O cliente já pode entrar normalmente.');
    }
    $latest = $db->prepare('SELECT createdAt FROM email_verification_tokens WHERE userId = ? ORDER BY createdAt DESC LIMIT 1');
    $latest->execute([$user['id']]);
    $lastSentAt = $latest->fetchColumn();
    $lastSentAt = is_string($lastSentAt) ? $lastSentAt : null;
    if (!$force && !orange_verification_resend_allowed($lastSentAt, time())) {
        orange_fail(409, 'Um link foi enviado há menos de 1 minuto. Aguarde ou marque "Enviar mesmo assim".');
    }

    $token = orange_random_token();
    $started = microtime(true);
    $db->beginTransaction();
    try {
        $db->prepare('DELETE FROM email_verification_tokens WHERE userId = ? AND usedAt IS NULL')->execute([$user['id']]);
        $db->prepare(
            'INSERT INTO email_verification_tokens (id, tokenHash, userId, expiresAt) VALUES (?, ?, ?, ?)',
        )->execute([orange_uuid(), orange_token_hash($token), $user['id'], gmdate('Y-m-d H:i:s', time() + 24 * 60 * 60)]);
        orange_email_context('verification', $user['id'], 'admin-resend');
        orange_send_verification(
            $email,
            is_string($user['name'] ?? null) ? $user['name'] : '',
            orange_origin() . '/confirmar-email?token=' . rawurlencode($token),
        );
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        if ($error instanceof PDOException) {
            throw $error;
        }
        [$stage, $message] = orange_email_error_details($error);
        orange_audit($admin, 'emails.resend_verification', 'user', $user['id'], ['email' => $email, 'resultado' => 'falhou', 'etapa' => $stage, 'forcado' => $force]);
        orange_json(502, [
            'ok' => false,
            'message' => 'O servidor de e-mail recusou o envio (etapa ' . $stage . '). O link antigo continua valendo.',
            'errorStage' => $stage,
            'errorMessage' => $message,
        ]);
    }
    orange_audit($admin, 'emails.resend_verification', 'user', $user['id'], ['email' => $email, 'resultado' => 'enviado', 'forcado' => $force]);
    orange_json(200, [
        'ok' => true,
        'message' => 'Novo link de confirmação enviado para ' . $email . '. Ele vale por 24 horas.',
        'durationMs' => (int) round((microtime(true) - $started) * 1000),
    ]);
}

function orange_email_log_route(string $method, string $path): bool
{
    if (!str_starts_with($path, '/api/admin/emails')) {
        return false;
    }
    $admin = orange_require_permission('emails.view');
    $db = orange_db();

    if ($path === '/api/admin/emails' && $method === 'GET') {
        $where = [];
        $params = [];
        $query = static fn(string $key): string => is_string($_GET[$key] ?? null) ? trim($_GET[$key]) : '';
        $q = mb_strtolower($query('q'), 'UTF-8');
        if ($q !== '') {
            if (orange_text_length($q) > 254) {
                orange_fail(400, 'Busca longa demais.');
            }
            $where[] = 'toEmail LIKE ?';
            $params[] = '%' . addcslashes($q, '%_\\') . '%';
        }
        $status = strtoupper($query('status'));
        if ($status !== '') {
            if (!in_array($status, ['SENT', 'FAILED'], true)) {
                orange_fail(400, 'Status inválido.');
            }
            $where[] = 'status = ?';
            $params[] = $status;
        }
        $kind = $query('kind');
        if ($kind !== '') {
            if (preg_match('/^[a-z0-9_.-]{1,40}$/', $kind) !== 1) {
                orange_fail(400, 'Tipo inválido.');
            }
            $where[] = 'kind = ?';
            $params[] = $kind;
        }
        // tz = Date.getTimezoneOffset() do navegador (180 em Brasília), para o filtro de datas seguir o dia local.
        $tz = $query('tz');
        if ($tz !== '' && preg_match('/^-?\d{1,3}$/', $tz) !== 1) {
            orange_fail(400, 'Fuso horário inválido.');
        }
        $offset = max(-840, min(840, (int) $tz));
        $from = orange_email_log_date($query('from'), false, $offset);
        $to = orange_email_log_date($query('to'), true, $offset);
        if ($from !== null && $to !== null && $from >= $to) {
            orange_fail(400, 'A data inicial precisa ser antes da final.');
        }
        if ($from !== null) {
            $where[] = 'createdAt >= ?';
            $params[] = $from;
        }
        if ($to !== null) {
            $where[] = 'createdAt < ?';
            $params[] = $to;
        }
        // Página limitada: um ?page=999999999 viraria um OFFSET enorme para o MySQL percorrer.
        $page = min(10000, max(1, (int) $query('page')));
        $perPage = min(100, max(10, (int) ($query('perPage') ?: 25)));
        $sqlWhere = $where === [] ? '' : ' WHERE ' . implode(' AND ', $where);

        $total = $db->prepare('SELECT COUNT(*) FROM email_log' . $sqlWhere);
        $total->execute($params);
        $list = $db->prepare(
            'SELECT * FROM email_log' . $sqlWhere . ' ORDER BY createdAt DESC LIMIT ' . $perPage . ' OFFSET ' . (($page - 1) * $perPage),
        );
        $list->execute($params);
        orange_json(200, [
            'emails' => array_map('orange_email_log_payload', $list->fetchAll()),
            'total' => (int) $total->fetchColumn(),
            'page' => $page,
            'perPage' => $perPage,
            'summary' => orange_email_log_summary($db),
            'kinds' => ORANGE_EMAIL_KINDS,
            'smtpReady' => orange_smtp_configured(),
            'retentionDays' => ORANGE_EMAIL_RETENTION_DAYS,
        ]);
    }

    if ($path === '/api/admin/emails/stats' && $method === 'GET') {
        $start = gmdate('Y-m-d', time() - 13 * 86400);
        $stats = $db->prepare(
            'SELECT DATE(createdAt) AS day, COALESCE(SUM(status = \'SENT\'), 0) AS sent, COALESCE(SUM(status = \'FAILED\'), 0) AS failed
             FROM email_log WHERE createdAt >= ? GROUP BY DATE(createdAt)',
        );
        $stats->execute([$start . ' 00:00:00']);
        $byDay = [];
        foreach ($stats->fetchAll() as $row) {
            $byDay[(string) $row['day']] = ['sent' => (int) $row['sent'], 'failed' => (int) $row['failed']];
        }
        $days = [];
        for ($i = 13; $i >= 0; $i--) {
            $day = gmdate('Y-m-d', time() - $i * 86400);
            $days[] = ['day' => $day] + ($byDay[$day] ?? ['sent' => 0, 'failed' => 0]);
        }
        orange_json(200, ['days' => $days]);
    }

    if ($path === '/api/admin/emails/resend-verification' && $method === 'POST') {
        orange_email_admin_resend_verification($admin, orange_body());
    }

    return false;
}
