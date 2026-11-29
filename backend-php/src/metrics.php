<?php

declare(strict_types=1);

// Métricas de cadastro e origem dos leads.
//   GET /api/admin/metrics?days=30   (permissão metrics.view, só leitura: não grava auditoria)
// Também guarda a origem de cada cadastro novo (colunas da migration 2026-11-28-04-utm.sql):
//   cadastro por e-mail  -> orange_lead_source_from_body() + orange_lead_source_save() em auth.php
//   login com Google     -> orange_lead_source_remember() no início do fluxo (cookie de 10 min)
//                           e orange_lead_source_from_cookie() ao criar a conta, em oauth.php
// Sem a migration, o cadastro segue normal (a origem só não é gravada) e a tela avisa que falta rodar.

const ORANGE_LEAD_LIMITS = ['utmSource' => 100, 'utmMedium' => 100, 'utmCampaign' => 150, 'referrer' => 255];
const ORANGE_LEAD_LABELS = ['utmSource' => 'utm_source', 'utmMedium' => 'utm_medium', 'utmCampaign' => 'utm_campaign', 'referrer' => 'site de origem'];
const ORANGE_LEAD_COOKIE = 'orange_oauth_source';
// Os dias são contados no horário de Brasília (sem horário de verão desde 2019).
const ORANGE_METRICS_TZ = 'America/Sao_Paulo';
const ORANGE_METRICS_OFFSET_HOURS = 3;
const ORANGE_METRICS_MAX_DAYS = 365;
const ORANGE_METRICS_RANK_LIMIT = 20;

// ---------------------------------------------------------------------------------------------
// Origem do cadastro
// ---------------------------------------------------------------------------------------------

/** As colunas de origem já existem em users? (resultado guardado durante a requisição) */
function orange_lead_columns_ready(): bool
{
    static $ready = null;
    if ($ready === null) {
        try {
            $check = orange_db()->query("SHOW COLUMNS FROM `users` LIKE 'signupMethod'");
            $ready = $check !== false && $check->fetch() !== false;
        } catch (PDOException) {
            $ready = false;
        }
    }
    return $ready;
}

/** Só o domínio (sem www.), em minúsculas. Endereços do próprio site não contam como origem. */
function orange_lead_referrer_host(string $value): ?string
{
    $value = trim($value);
    if ($value === '') {
        return null;
    }
    $host = str_contains($value, '://') ? parse_url($value, PHP_URL_HOST) : explode('/', $value, 2)[0];
    if (!is_string($host)) {
        return null;
    }
    $host = strtolower(rtrim($host, '.'));
    $host = str_starts_with($host, 'www.') ? substr($host, 4) : $host;
    if ($host === '' || strlen($host) > ORANGE_LEAD_LIMITS['referrer']
        || preg_match('/^[a-z0-9.-]+$/', $host) !== 1 || !str_contains($host, '.')) {
        return null;
    }
    if ($host === 'bebaorange.com' || str_ends_with($host, '.bebaorange.com')) {
        return null;
    }
    return $host;
}

/**
 * Limpa um campo de origem. $strict = true (cadastro por e-mail) recusa com 400 o que vier errado;
 * false (parâmetros de URL e cookie do Google) só descarta, para nunca travar o login.
 */
function orange_lead_clean(string $field, mixed $value, bool $strict): ?string
{
    if ($value === null || $value === '') {
        return null;
    }
    $label = ORANGE_LEAD_LABELS[$field];
    if (!is_string($value) || orange_text_length($value) < 0) {
        if ($strict) {
            orange_fail(400, "O campo {$label} precisa ser um texto.");
        }
        return null;
    }
    $value = trim((string) preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $value));
    if ($value === '') {
        return null;
    }
    if ($field === 'referrer') {
        // Endereço completo ou domínio: fica só o domínio (o limite de tamanho vale para ele).
        return strlen($value) <= 2048 ? orange_lead_referrer_host($value) : null;
    }
    if (orange_text_length($value) > ORANGE_LEAD_LIMITS[$field]) {
        if ($strict) {
            orange_fail(400, "O campo {$label} pode ter no máximo " . ORANGE_LEAD_LIMITS[$field] . ' caracteres.');
        }
        return null;
    }
    return $value;
}

/** Lê {leadSource: {utmSource, utmMedium, utmCampaign, referrer}} do corpo do cadastro. */
function orange_lead_source_from_body(array $body): array
{
    $raw = $body['leadSource'] ?? null;
    if ($raw === null) {
        return [];
    }
    if (!is_array($raw)) {
        orange_fail(400, 'A origem do cadastro (leadSource) precisa ser um objeto.');
    }
    $source = [];
    foreach (array_keys(ORANGE_LEAD_LIMITS) as $field) {
        $source[$field] = orange_lead_clean($field, $raw[$field] ?? null, true);
    }
    return $source;
}

/** Início do login com Google: guarda a origem vinda na URL num cookie de 10 minutos. */
function orange_lead_source_remember(): void
{
    $map = ['utmSource' => 'utm_source', 'utmMedium' => 'utm_medium', 'utmCampaign' => 'utm_campaign', 'referrer' => 'ref'];
    $source = [];
    foreach ($map as $field => $param) {
        $value = orange_lead_clean($field, $_GET[$param] ?? null, false);
        if ($value !== null) {
            $source[$field] = $value;
        }
    }
    if ($source === []) {
        if (orange_cookie(ORANGE_LEAD_COOKIE) !== null) {
            orange_clear_cookie(ORANGE_LEAD_COOKIE);
        }
        return;
    }
    $encoded = rtrim(strtr(base64_encode(json_encode($source, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)), '+/', '-_'), '=');
    orange_set_cookie(ORANGE_LEAD_COOKIE, $encoded, time() + 10 * 60);
}

/** Retorno do Google: lê (sem confiar) a origem guardada no início do fluxo. */
function orange_lead_source_from_cookie(): array
{
    $stored = orange_cookie(ORANGE_LEAD_COOKIE);
    if ($stored === null || strlen($stored) > 1200) {
        return [];
    }
    $standard = strtr($stored, '-_', '+/');
    $json = base64_decode($standard . str_repeat('=', (4 - strlen($standard) % 4) % 4), true);
    $raw = is_string($json) ? json_decode($json, true) : null;
    if (!is_array($raw)) {
        return [];
    }
    $source = [];
    foreach (array_keys(ORANGE_LEAD_LIMITS) as $field) {
        $source[$field] = orange_lead_clean($field, $raw[$field] ?? null, false);
    }
    return $source;
}

/** Grava origem e método do cadastro. Nunca derruba o cadastro: sem migration ou com erro, só registra no log. */
function orange_lead_source_save(PDO $db, string $userId, array $source, string $method): void
{
    if (!orange_lead_columns_ready()) {
        return;
    }
    try {
        $update = $db->prepare(
            'UPDATE users SET utmSource = ?, utmMedium = ?, utmCampaign = ?, signupReferrer = ?, signupMethod = ? WHERE id = ?',
        );
        $update->execute([
            $source['utmSource'] ?? null,
            $source['utmMedium'] ?? null,
            $source['utmCampaign'] ?? null,
            $source['referrer'] ?? null,
            $method === 'GOOGLE' ? 'GOOGLE' : 'EMAIL',
            $userId,
        ]);
    } catch (PDOException $error) {
        error_log('Orange metrics: origem do cadastro não gravada [' . $error->getCode() . '].');
    }
}

// ---------------------------------------------------------------------------------------------
// Painel
// ---------------------------------------------------------------------------------------------

function orange_metrics_days(): int
{
    $value = $_GET['days'] ?? null;
    if ($value === null || $value === '') {
        return 30;
    }
    if (!is_string($value) || preg_match('/^\d{1,3}$/', $value) !== 1 || (int) $value < 1 || (int) $value > ORANGE_METRICS_MAX_DAYS) {
        orange_fail(400, 'Escolha um período entre 1 e ' . ORANGE_METRICS_MAX_DAYS . ' dias.');
    }
    return (int) $value;
}

function orange_metrics_percent(int $part, int $total): float
{
    return $total > 0 ? round($part * 100 / $total, 1) : 0.0;
}

function orange_metrics(): array
{
    $days = orange_metrics_days();
    $db = orange_db();
    $ready = orange_lead_columns_ready();

    $tz = new DateTimeZone(ORANGE_METRICS_TZ);
    $today = new DateTimeImmutable('today', $tz);
    $first = $today->modify('-' . ($days - 1) . ' days');
    $since = $first->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s.v');

    // Cadastros antigos (sem signupMethod) contam como Google quando têm o vínculo com o Google.
    $googleJoin = "LEFT JOIN (SELECT DISTINCT userId FROM oauth_accounts WHERE provider = 'GOOGLE') g ON g.userId = u.id";
    $isGoogle = $ready
        ? "(u.signupMethod = 'GOOGLE' OR (u.signupMethod IS NULL AND g.userId IS NOT NULL))"
        : 'g.userId IS NOT NULL';
    $localDay = 'DATE(u.createdAt - INTERVAL ' . ORANGE_METRICS_OFFSET_HOURS . ' HOUR)';

    $totals = $db->prepare(
        "SELECT COUNT(*) AS signups,
                COALESCE(SUM(u.emailVerified = 1), 0) AS verified,
                COALESCE(SUM({$isGoogle}), 0) AS google
         FROM users u {$googleJoin} WHERE u.role = 'CUSTOMER' AND u.createdAt >= ?",
    );
    $totals->execute([$since]);
    $row = $totals->fetch() ?: ['signups' => 0, 'verified' => 0, 'google' => 0];
    $signups = (int) $row['signups'];
    $verified = (int) $row['verified'];
    $google = (int) $row['google'];

    $daily = [];
    for ($cursor = $first; $cursor <= $today; $cursor = $cursor->modify('+1 day')) {
        $daily[$cursor->format('Y-m-d')] = 0;
    }
    $perDay = $db->prepare(
        "SELECT {$localDay} AS day, COUNT(*) AS total FROM users u
         WHERE u.role = 'CUSTOMER' AND u.createdAt >= ? GROUP BY day",
    );
    $perDay->execute([$since]);
    foreach ($perDay->fetchAll() as $item) {
        if (isset($daily[$item['day']])) {
            $daily[$item['day']] = (int) $item['total'];
        }
    }

    $unsubscribed = $db->prepare('SELECT COUNT(*) FROM email_unsubscribes WHERE createdAt >= ?');
    $unsubscribed->execute([$since]);
    $unsubscribedPeriod = (int) $unsubscribed->fetchColumn();
    $unsubscribedTotal = (int) $db->query('SELECT COUNT(*) FROM email_unsubscribes')->fetchColumn();

    $sources = [];
    $campaigns = [];
    $referrers = [];
    $withSource = 0;
    if ($ready) {
        $limit = ORANGE_METRICS_RANK_LIMIT;
        $bySource = $db->prepare(
            "SELECT u.utmSource AS source, COUNT(*) AS total, COALESCE(SUM(u.emailVerified = 1), 0) AS verified
             FROM users u WHERE u.role = 'CUSTOMER' AND u.createdAt >= ?
             GROUP BY u.utmSource ORDER BY total DESC, source ASC LIMIT {$limit}",
        );
        $bySource->execute([$since]);
        foreach ($bySource->fetchAll() as $item) {
            $total = (int) $item['total'];
            if ($item['source'] !== null) {
                $withSource += $total;
            }
            $sources[] = [
                'source' => $item['source'],
                'total' => $total,
                'verified' => (int) $item['verified'],
                'share' => orange_metrics_percent($total, $signups),
            ];
        }
        $byCampaign = $db->prepare(
            "SELECT u.utmSource AS source, u.utmCampaign AS campaign, COUNT(*) AS total,
                    COALESCE(SUM(u.emailVerified = 1), 0) AS verified
             FROM users u WHERE u.role = 'CUSTOMER' AND u.createdAt >= ? AND u.utmCampaign IS NOT NULL
             GROUP BY u.utmSource, u.utmCampaign ORDER BY total DESC, campaign ASC LIMIT {$limit}",
        );
        $byCampaign->execute([$since]);
        foreach ($byCampaign->fetchAll() as $item) {
            $campaigns[] = [
                'source' => $item['source'],
                'campaign' => (string) $item['campaign'],
                'total' => (int) $item['total'],
                'verified' => (int) $item['verified'],
            ];
        }
        // Quem chegou sem UTM, mas vindo de outro site.
        $byReferrer = $db->prepare(
            "SELECT u.signupReferrer AS referrer, COUNT(*) AS total FROM users u
             WHERE u.role = 'CUSTOMER' AND u.createdAt >= ? AND u.utmSource IS NULL AND u.signupReferrer IS NOT NULL
             GROUP BY u.signupReferrer ORDER BY total DESC, referrer ASC LIMIT {$limit}",
        );
        $byReferrer->execute([$since]);
        foreach ($byReferrer->fetchAll() as $item) {
            $referrers[] = ['referrer' => (string) $item['referrer'], 'total' => (int) $item['total']];
        }
    }

    return [
        'days' => $days,
        'from' => $first->format('Y-m-d'),
        'to' => $today->format('Y-m-d'),
        'migrationPending' => !$ready,
        'totals' => [
            'signups' => $signups,
            'verified' => $verified,
            'verifiedPercent' => orange_metrics_percent($verified, $signups),
            'google' => $google,
            'email' => $signups - $google,
            'googlePercent' => orange_metrics_percent($google, $signups),
            'withSource' => $withSource,
            'unsubscribed' => $unsubscribedPeriod,
            'unsubscribedTotal' => $unsubscribedTotal,
        ],
        'daily' => array_map(
            static fn (string $day, int $total): array => ['day' => $day, 'total' => $total],
            array_keys($daily),
            array_values($daily),
        ),
        'sources' => $sources,
        'campaigns' => $campaigns,
        'referrers' => $referrers,
    ];
}

function orange_metrics_route(string $method, string $path): bool
{
    if ($path !== '/api/admin/metrics') {
        return false;
    }
    if ($method !== 'GET') {
        orange_fail(405, 'Use GET para consultar as métricas.');
    }
    orange_require_permission('metrics.view');
    orange_json(200, orange_metrics());
}
