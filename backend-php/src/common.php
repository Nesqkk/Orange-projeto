<?php

declare(strict_types=1);

final class OrangeApiError extends RuntimeException
{
    /** $reason é um código curto para o painel reagir (ex.: "reauth", "password_change", "mfa_required"). */
    public function __construct(public readonly int $status, string $message, public readonly ?string $reason = null)
    {
        parent::__construct($message);
    }
}

$orangeConfigPath = getenv('ORANGE_CONFIG_FILE') ?: dirname(__DIR__, 2) . '/orange-config.php';
$orangeConfig = is_file($orangeConfigPath) ? require $orangeConfigPath : [];
if (!is_array($orangeConfig)) {
    throw new RuntimeException('Orange configuration file must return an array.');
}

function orange_config(string $key, string $default = ''): string
{
    $value = getenv($key);
    if ($value !== false) {
        $value = (string) $value;
        return in_array($key, ['DB_PASSWORD', 'SMTP_PASSWORD'], true) ? $value : trim($value);
    }
    $value = (string) ($GLOBALS['orangeConfig'][$key] ?? $default);
    return in_array($key, ['DB_PASSWORD', 'SMTP_PASSWORD'], true) ? $value : trim($value);
}

function orange_fail(int $status, string $message, ?string $reason = null): never
{
    throw new OrangeApiError($status, $message, $reason);
}

function orange_json(int $status, mixed $payload): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    exit;
}

function orange_now(): string
{
    return (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d H:i:s.v');
}

function orange_iso_date(?string $value): ?string
{
    if ($value === null || $value === '') {
        return null;
    }
    return (new DateTimeImmutable($value, new DateTimeZone('UTC')))
        ->setTimezone(new DateTimeZone('UTC'))
        ->format('Y-m-d\TH:i:s.v\Z');
}

function orange_timestamp(string $value): int
{
    return (new DateTimeImmutable($value, new DateTimeZone('UTC')))->getTimestamp();
}

function orange_db(): PDO
{
    static $pdo;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    if (!in_array('mysql', PDO::getAvailableDrivers(), true)) {
        orange_fail(503, 'O driver PDO MySQL precisa estar habilitado no servidor.');
    }

    $host = orange_config('DB_HOST');
    $port = orange_config('DB_PORT', '3306');
    $name = orange_config('DB_NAME');
    $user = orange_config('DB_USER');
    $password = orange_config('DB_PASSWORD');
    if ($host === '' || $name === '' || $user === '' || $password === '') {
        orange_fail(503, 'A conexão com o banco ainda não foi configurada.');
    }

    $pdo = new PDO(
        "mysql:host={$host};port={$port};dbname={$name};charset=utf8mb4",
        $user,
        $password,
        [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ],
    );
    $pdo->exec("SET time_zone = '+00:00'");
    return $pdo;
}

function orange_origin(): string
{
    $url = orange_config('FRONTEND_URL');
    $parts = parse_url($url);
    if (!is_array($parts) || !isset($parts['scheme'], $parts['host'])) {
        orange_fail(503, 'FRONTEND_URL precisa ser uma origem HTTPS válida.');
    }
    if (isset($parts['user']) || isset($parts['pass']) || isset($parts['query']) || isset($parts['fragment'])
        || (isset($parts['path']) && !in_array($parts['path'], ['', '/'], true))) {
        orange_fail(503, 'FRONTEND_URL precisa conter somente a origem do site.');
    }
    if (strtolower($parts['scheme']) !== 'https' && orange_config('NODE_ENV') === 'production') {
        orange_fail(503, 'FRONTEND_URL precisa usar HTTPS em produção.');
    }
    return strtolower($parts['scheme']) . '://' . strtolower($parts['host'])
        . (isset($parts['port']) ? ':' . $parts['port'] : '');
}

function orange_cors(): void
{
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    header('Vary: Origin');
    if ($origin !== '') {
        if (!hash_equals(orange_origin(), rtrim($origin, '/'))) {
            orange_fail(403, 'Origem não autorizada.');
        }
        header('Access-Control-Allow-Origin: ' . $origin);
        header('Access-Control-Allow-Credentials: true');
        header('Access-Control-Allow-Methods: GET, POST, PATCH, DELETE, OPTIONS');
        header('Access-Control-Allow-Headers: Content-Type, Accept');
    }

    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
        http_response_code(204);
        exit;
    }
}

function orange_body(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || $raw === '') {
        return [];
    }
    if (strlen($raw) > 1048576) {
        orange_fail(413, 'O corpo da solicitação excede o limite permitido.');
    }
    try {
        $body = json_decode($raw, true, 32, JSON_THROW_ON_ERROR);
    } catch (JsonException) {
        orange_fail(400, 'O corpo da solicitação precisa ser JSON válido.');
    }
    if (!is_array($body)) {
        orange_fail(400, 'O corpo da solicitação precisa ser um objeto JSON.');
    }
    return $body;
}

/** Campo de texto do corpo, sem espaços nas pontas; ausente ou de outro tipo vira ''. */
function orange_string(array $body, string $key): string
{
    return isset($body[$key]) && is_string($body[$key]) ? trim($body[$key]) : '';
}

// ---------------------------------------------------------------------------------------------
// Validação de entrada: nada que vem do navegador é confiável. Estes helpers recusam com 400 e uma
// mensagem que o painel mostra direto para a pessoa ("{rótulo}: ...").
// ---------------------------------------------------------------------------------------------

/** Verdadeiro/falso estrito: só aceita booleano JSON (nada de "1", "sim" ou 1). */
function orange_input_bool(mixed $value, string $label): bool
{
    if (!is_bool($value)) {
        orange_fail(400, "{$label}: envie verdadeiro ou falso.");
    }
    return $value;
}

/** Inteiro dentro do intervalo; aceita também texto só com dígitos ("12"), comum em formulários. */
function orange_input_int(mixed $value, string $label, int $min, int $max): int
{
    if (!is_int($value) && !(is_string($value) && preg_match('/^\d+$/', $value) === 1)) {
        orange_fail(400, "{$label}: informe um número inteiro.");
    }
    $number = (int) $value;
    if ($number < $min || $number > $max) {
        orange_fail(400, "{$label}: use um valor entre {$min} e {$max}.");
    }
    return $number;
}

/** Texto com tamanho mínimo e máximo contado em caracteres (não em bytes), sem espaços nas pontas. */
function orange_input_text(mixed $value, string $label, int $min, int $max): string
{
    $text = is_string($value) ? trim($value) : '';
    $length = orange_text_length($text);
    if ($length < $min || $length > $max) {
        orange_fail(400, "{$label}: use entre {$min} e {$max} caracteres.");
    }
    return $text;
}

/**
 * Roda $work numa transação: confirma se tudo der certo; se qualquer coisa falhar (inclusive um
 * orange_fail lá dentro), desfaz tudo e relança o mesmo erro. Devolve o que $work devolver.
 */
function orange_transaction(callable $work): mixed
{
    $db = orange_db();
    $db->beginTransaction();
    try {
        $result = $work($db);
        $db->commit();
        return $result;
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
}

function orange_uuid(): string
{
    $bytes = random_bytes(16);
    $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
    $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);
    $hex = bin2hex($bytes);
    return substr($hex, 0, 8) . '-' . substr($hex, 8, 4) . '-' . substr($hex, 12, 4)
        . '-' . substr($hex, 16, 4) . '-' . substr($hex, 20);
}

function orange_valid_uuid(string $value): bool
{
    return preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i', $value) === 1;
}

function orange_validate_email(string $email): bool
{
    return strlen($email) <= 254 && filter_var($email, FILTER_VALIDATE_EMAIL) !== false;
}

function orange_text_length(string $value): int
{
    $length = preg_match_all('/./us', $value);
    return is_int($length) ? $length : -1;
}

function orange_validate_password(string $password): bool
{
    $length = orange_text_length($password);
    return $length >= 12 && $length <= 128 && strlen($password) <= 512;
}

/**
 * Senha fraca demais para a equipe: repete o e-mail ou o nome, usa sequência comum
 * ou tem pouca variedade. Devolve o motivo, ou null se estiver boa.
 */
function orange_password_weakness(string $password, string $email = '', ?string $name = null): ?string
{
    $lower = mb_strtolower($password, 'UTF-8');
    $local = strtolower((string) strstr($email, '@', true));
    if (strlen($local) >= 4 && str_contains($lower, $local)) {
        return 'A senha não pode conter o e-mail.';
    }
    foreach (preg_split('/\s+/u', mb_strtolower(trim((string) $name), 'UTF-8')) ?: [] as $part) {
        if (mb_strlen($part, 'UTF-8') >= 4 && str_contains($lower, $part)) {
            return 'A senha não pode conter o nome da pessoa.';
        }
    }
    $compact = preg_replace('/[^a-z0-9]/', '', $lower) ?? '';
    foreach (['123456', 'senha', 'password', 'qwerty', 'orange', 'abcdef', '111111', 'admin', 'brasil'] as $common) {
        if (str_contains($compact, $common)) {
            return 'A senha usa uma sequência muito comum (como 123456, senha ou orange).';
        }
    }
    if (count(array_unique(preg_split('//u', $password, -1, PREG_SPLIT_NO_EMPTY) ?: [])) < 6) {
        return 'A senha precisa de mais variedade: use pelo menos 6 caracteres diferentes.';
    }
    $classes = (int) preg_match('/[a-z]/', $password) + (int) preg_match('/[A-Z]/', $password)
        + (int) preg_match('/\d/', $password) + (int) preg_match('/[^a-zA-Z\d]/', $password);
    if ($classes < 3) {
        return 'Misture pelo menos 3 destes: letra minúscula, maiúscula, número e símbolo.';
    }
    return null;
}

function orange_hash_password(string $password): string
{
    $algorithm = defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_DEFAULT;
    $hash = password_hash($password, $algorithm);
    if (!is_string($hash)) {
        throw new RuntimeException('Password hashing failed.');
    }
    return $hash;
}

function orange_identity(array $user): array
{
    $identity = [
        'id' => $user['id'],
        'email' => $user['email'],
        'role' => $user['role'],
        'name' => $user['name'],
        'mfaEnabled' => (bool) $user['mfaEnabled'],
    ];
    // Campos que a tela "Minha conta" usa. Ficam com ?? porque orange_identity também
    // recebe linhas de consultas mais enxutas, que não trazem todas as colunas.
    if (array_key_exists('whatsapp', $user)) {
        $identity['whatsapp'] = $user['whatsapp'];
        $identity['whatsappLabel'] = function_exists('orange_whatsapp_label')
            ? orange_whatsapp_label($user['whatsapp'] === null ? null : (string) $user['whatsapp'])
            : null;
    }
    // Aceite para receber novidades do site no WhatsApp. Separado do número de propósito:
    // o número é pedido para pedidos e atendimento, e a tela promete só isso.
    if (array_key_exists('whatsappNews', $user)) {
        $identity['whatsappNews'] = (bool) $user['whatsappNews'];
    }
    if (array_key_exists('emailVerified', $user)) {
        $identity['emailVerified'] = (bool) $user['emailVerified'];
    }
    // Endereço novo esperando confirmação (src/account.php). A tela precisa dele para
    // mostrar "aguardando confirmação" e oferecer o cancelamento.
    if (array_key_exists('pendingEmail', $user)) {
        $identity['pendingEmail'] = $user['pendingEmail'];
    }
    if (array_key_exists('createdAt', $user)) {
        $identity['createdAt'] = orange_iso_date($user['createdAt'] === null ? null : (string) $user['createdAt']);
    }
    // Exclusão marcada pela própria pessoa (src/account.php). Vai para a tela porque é o
    // único jeito de ela saber que o prazo está correndo — e de poder cancelar.
    if (array_key_exists('deletionScheduledAt', $user)) {
        $identity['deletionScheduledAt'] = orange_iso_date($user['deletionScheduledAt'] === null ? null : (string) $user['deletionScheduledAt']);
        $identity['deletionDaysLeft'] = function_exists('orange_deletion_days_left')
            ? orange_deletion_days_left($user['deletionScheduledAt'] === null ? null : (string) $user['deletionScheduledAt'])
            : 0;
    }
    if (array_key_exists('termsAcceptedAt', $user)) {
        $identity['termsAcceptedAt'] = orange_iso_date($user['termsAcceptedAt'] === null ? null : (string) $user['termsAcceptedAt']);
    }
    if ($user['role'] === 'ADMIN' && function_exists('orange_staff_permissions')) {
        // O painel usa isso para esconder o que a conta não pode acessar (a API checa de novo em cada rota).
        $identity['adminLevel'] = ($user['adminLevel'] ?? null) ?: 'OWNER';
        $identity['permissions'] = orange_staff_permissions($user);
        // O que falta para a conta usar o painel (senha provisória, MFA exigido pelo dono).
        $identity['securityPending'] = orange_staff_pending($user);
        $identity['mfaRequired'] = (bool) ($user['mfaRequired'] ?? false);
    }
    return $identity;
}

function orange_session_cookie_options(int $expires): array
{
    $secure = orange_config('NODE_ENV') === 'production';
    $domain = orange_config('COOKIE_DOMAIN', '.bebaorange.com');
    $options = [
        'expires' => $expires,
        'path' => '/',
        'secure' => $secure,
        'httponly' => true,
        'samesite' => 'Lax',
    ];
    if ($domain !== '') {
        $options['domain'] = $domain;
    }
    return $options;
}

function orange_set_cookie(string $name, string $value, int $expires): void
{
    if (!setcookie($name, $value, orange_session_cookie_options($expires))) {
        throw new RuntimeException('Could not set authentication cookie.');
    }
}

function orange_clear_cookie(string $name): void
{
    orange_set_cookie($name, '', time() - 3600);
}

function orange_cookie(string $name): ?string
{
    $value = $_COOKIE[$name] ?? null;
    return is_string($value) && $value !== '' ? $value : null;
}

function orange_client_ip(): string
{
    $remote = $_SERVER['REMOTE_ADDR'] ?? '';
    $hops = max(0, min(5, (int) orange_config('TRUST_PROXY_HOPS', '0')));
    $forwarded = $_SERVER['HTTP_X_FORWARDED_FOR'] ?? '';
    $remoteIsProxy = filter_var(
        $remote,
        FILTER_VALIDATE_IP,
        FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE,
    ) === false;
    if ($hops > 0 && $remoteIsProxy && $forwarded !== '') {
        $addresses = array_map('trim', explode(',', $forwarded));
        $candidateIndex = count($addresses) - $hops;
        $candidate = $candidateIndex >= 0 ? ($addresses[$candidateIndex] ?? $remote) : $remote;
        if (filter_var($candidate, FILTER_VALIDATE_IP) !== false) {
            return $candidate;
        }
    }
    return filter_var($remote, FILTER_VALIDATE_IP) !== false ? $remote : 'unknown';
}

function orange_rate_limit(string $name, int $limit, int $seconds): void
{
    $windowStart = intdiv(time(), $seconds) * $seconds;
    $bucket = hash('sha256', $name . "\0" . orange_client_ip());
    $statement = orange_db()->prepare(
        'INSERT INTO api_rate_limits (bucket, windowStart, hits) VALUES (?, ?, 1)
         ON DUPLICATE KEY UPDATE hits = hits + 1',
    );
    $statement->execute([$bucket, $windowStart]);
    $statement = orange_db()->prepare('SELECT hits FROM api_rate_limits WHERE bucket = ? AND windowStart = ?');
    $statement->execute([$bucket, $windowStart]);
    if ((int) $statement->fetchColumn() > $limit) {
        orange_fail(429, 'Muitas tentativas. Aguarde um momento e tente novamente.');
    }
}

function orange_auth_user(bool $adminOnly = false): array
{
    $token = orange_cookie('orange_session');
    if ($token === null) {
        orange_fail(401, 'Sessão inválida ou expirada.');
    }
    $statement = orange_db()->prepare(
        'SELECT u.id, u.email, u.name, u.whatsapp, u.whatsappNews, u.emailVerified, u.role, u.adminLevel, u.permissions,
                u.disabledAt, u.mfaEnabled, u.mustChangePassword, u.mfaRequired, u.lastLoginAt, u.createdAt, u.createdBy,
                u.termsAcceptedAt, u.pendingEmail, u.deletionRequestedAt, u.deletionScheduledAt,
                s.id AS sessionId, s.expiresAt, s.elevatedUntil, s.lastSeenAt
         FROM auth_sessions s JOIN users u ON u.id = s.userId
         WHERE s.tokenHash = ? LIMIT 1',
    );
    $statement->execute([hash('sha256', $token)]);
    $user = $statement->fetch();
    if (!$user || orange_timestamp((string) $user['expiresAt']) <= time()) {
        if ($user) {
            $delete = orange_db()->prepare('DELETE FROM auth_sessions WHERE id = ?');
            $delete->execute([$user['sessionId']]);
        }
        orange_fail(401, 'Sessão inválida ou expirada.');
    }
    if (!empty($user['disabledAt'])) {
        $delete = orange_db()->prepare('DELETE FROM auth_sessions WHERE id = ?');
        $delete->execute([$user['sessionId']]);
        orange_fail(403, 'Esta conta está bloqueada. Fale com a equipe Orange.');
    }
    // Exclusão vencida: cumpre agora. Sem isto, uma sessão aberta antes da data
    // continuaria valendo depois dela até o cron passar. Apagar a conta derruba a
    // sessão pela chave estrangeira, então a resposta é 401, como para sessão expirada.
    if (function_exists('orange_account_deletion_due') && orange_account_deletion_due($user)) {
        orange_purge_account(orange_db(), (string) $user['id']);
        orange_fail(401, 'Sessão inválida ou expirada.');
    }
    if ($adminOnly && $user['role'] !== 'ADMIN') {
        orange_fail(401, 'Acesso restrito à equipe Orange.');
    }
    // "Modo seguro": por alguns minutos depois de confirmar a senha, a sessão pode mexer na equipe.
    $user['elevated'] = $user['elevatedUntil'] !== null && orange_timestamp((string) $user['elevatedUntil']) > time();
    // Último uso da sessão, para a lista de aparelhos conectados dizer algo útil. Só grava
    // quando o registro está velho: sem isso seria um UPDATE em toda requisição autenticada.
    $visto = $user['lastSeenAt'] === null ? 0 : orange_timestamp((string) $user['lastSeenAt']);
    if (time() - $visto > 300) {
        $marcar = orange_db()->prepare('UPDATE auth_sessions SET lastSeenAt = ? WHERE id = ?');
        $marcar->execute([orange_now(), $user['sessionId']]);
    }
    unset($user['sessionId'], $user['expiresAt'], $user['disabledAt'], $user['elevatedUntil'], $user['lastSeenAt']);
    $user['mfaEnabled'] = (bool) $user['mfaEnabled'];
    $user['mustChangePassword'] = (bool) $user['mustChangePassword'];
    $user['mfaRequired'] = (bool) $user['mfaRequired'];
    return $user;
}

function orange_create_session(array $user): array
{
    $token = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
    $expires = time() + 12 * 60 * 60;
    $delete = orange_db()->prepare('DELETE FROM auth_sessions WHERE expiresAt <= ?');
    $delete->execute([orange_now()]);
    // userAgent/ip existem para a pessoa reconhecer o aparelho na lista de conectados.
    // O User-Agent é texto que o cliente manda: entra cortado em 255 e só é lido de volta
    // por orange_session_device, que devolve rótulos fixos em vez do texto recebido.
    $agente = substr((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255);
    $statement = orange_db()->prepare(
        'INSERT INTO auth_sessions (id, tokenHash, userId, expiresAt, userAgent, ip, lastSeenAt)
         VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    $statement->execute([
        orange_uuid(),
        hash('sha256', $token),
        $user['id'],
        gmdate('Y-m-d H:i:s', $expires),
        $agente === '' ? null : $agente,
        orange_client_ip() ?: null,
        orange_now(),
    ]);
    orange_set_cookie('orange_session', $token, $expires);
    orange_clear_cookie('orange_mfa_challenge');
    $seen = orange_db()->prepare('UPDATE users SET lastLoginAt = ? WHERE id = ?');
    $seen->execute([orange_now(), $user['id']]);
    return orange_identity($user);
}

function orange_mfa_key(): string
{
    $configured = orange_config('MFA_ENCRYPTION_KEY');
    if ($configured === '') {
        orange_fail(503, 'MFA_ENCRYPTION_KEY precisa ser configurada no servidor.');
    }
    if (preg_match('/^[a-f0-9]{64}$/i', $configured) === 1) {
        $key = hex2bin($configured);
    } else {
        $key = base64_decode($configured, true);
    }
    if (!is_string($key) || strlen($key) !== 32) {
        orange_fail(503, 'MFA_ENCRYPTION_KEY deve representar 32 bytes em hexadecimal ou Base64.');
    }
    return $key;
}

function orange_encrypt_mfa(string $secret): string
{
    $iv = random_bytes(12);
    $tag = '';
    $encrypted = openssl_encrypt($secret, 'aes-256-gcm', orange_mfa_key(), OPENSSL_RAW_DATA, $iv, $tag);
    if (!is_string($encrypted)) {
        throw new RuntimeException('MFA encryption failed.');
    }
    $base64url = static fn(string $value): string => rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
    return 'v1.' . $base64url($iv) . '.' . $base64url($tag) . '.' . $base64url($encrypted);
}

function orange_decrypt_mfa(string $value): string
{
    $parts = explode('.', $value);
    if (count($parts) !== 4 || $parts[0] !== 'v1') {
        orange_fail(500, 'Segredo MFA salvo em formato inválido.');
    }
    $decode = static function (string $encoded): string|false {
        $standard = strtr($encoded, '-_', '+/');
        return base64_decode($standard . str_repeat('=', (4 - strlen($standard) % 4) % 4), true);
    };
    $iv = $decode($parts[1]);
    $tag = $decode($parts[2]);
    $data = $decode($parts[3]);
    if (!is_string($iv) || !is_string($tag) || !is_string($data)) {
        orange_fail(500, 'Segredo MFA salvo em formato inválido.');
    }
    $secret = openssl_decrypt($data, 'aes-256-gcm', orange_mfa_key(), OPENSSL_RAW_DATA, $iv, $tag);
    if (!is_string($secret)) {
        orange_fail(500, 'Não foi possível abrir o segredo MFA. Verifique a chave de criptografia.');
    }
    return $secret;
}

function orange_create_totp_secret(): string
{
    $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    $bits = 0;
    $value = 0;
    $output = '';
    foreach (str_split(random_bytes(20)) as $byte) {
        $value = ($value << 8) | ord($byte);
        $bits += 8;
        while ($bits >= 5) {
            $output .= $alphabet[($value >> ($bits - 5)) & 31];
            $bits -= 5;
            $value &= (1 << $bits) - 1;
        }
    }
    if ($bits > 0) {
        $output .= $alphabet[($value << (5 - $bits)) & 31];
    }
    return $output;
}

function orange_base32_decode(string $value): string
{
    $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    $bits = 0;
    $buffer = 0;
    $result = '';
    foreach (str_split(rtrim(strtoupper($value), '=')) as $character) {
        $digit = strpos($alphabet, $character);
        if ($digit === false) {
            throw new RuntimeException('Invalid base32 MFA secret.');
        }
        $buffer = ($buffer << 5) | $digit;
        $bits += 5;
        if ($bits >= 8) {
            $result .= chr(($buffer >> ($bits - 8)) & 255);
            $bits -= 8;
            $buffer &= (1 << $bits) - 1;
        }
    }
    return $result;
}

function orange_totp_at(string $secret, int $counter): string
{
    $high = intdiv($counter, 0x100000000);
    $low = $counter % 0x100000000;
    $digest = hash_hmac('sha1', pack('N2', $high, $low), orange_base32_decode($secret), true);
    $offset = ord($digest[19]) & 0x0f;
    $binary = ((ord($digest[$offset]) & 0x7f) << 24)
        | ((ord($digest[$offset + 1]) & 0xff) << 16)
        | ((ord($digest[$offset + 2]) & 0xff) << 8)
        | (ord($digest[$offset + 3]) & 0xff);
    return str_pad((string) ($binary % 1000000), 6, '0', STR_PAD_LEFT);
}

function orange_verify_totp(string $secret, string $code): bool
{
    $code = preg_replace('/\s+/', '', $code) ?? '';
    if (preg_match('/^\d{6}$/', $code) !== 1) {
        return false;
    }
    $counter = intdiv(time(), 30);
    foreach ([-1, 0, 1] as $drift) {
        if (hash_equals(orange_totp_at($secret, $counter + $drift), $code)) {
            return true;
        }
    }
    return false;
}

function orange_normalize_backup_code(string $code): string
{
    return strtoupper(preg_replace('/[^a-f0-9]/i', '', $code) ?? '');
}

function orange_verify_mfa(array $user, string $code, bool $allowBackup): bool
{
    if (!empty($user['mfaSecret']) && orange_verify_totp(orange_decrypt_mfa((string) $user['mfaSecret']), $code)) {
        return true;
    }
    if (!$allowBackup || empty($user['mfaBackupCodes'])) {
        return false;
    }
    $hashes = json_decode((string) $user['mfaBackupCodes'], true);
    if (!is_array($hashes)) {
        throw new RuntimeException('Invalid stored MFA backup codes.');
    }
    $candidate = hash('sha256', orange_normalize_backup_code($code));
    foreach ($hashes as $index => $hash) {
        if (is_string($hash) && hash_equals($hash, $candidate)) {
            unset($hashes[$index]);
            $update = orange_db()->prepare(
                'UPDATE users SET mfaBackupCodes = ? WHERE id = ? AND mfaBackupCodes = ?',
            );
            $update->execute([
                json_encode(array_values($hashes), JSON_THROW_ON_ERROR),
                $user['id'],
                $user['mfaBackupCodes'],
            ]);
            return $update->rowCount() === 1;
        }
    }
    return false;
}
