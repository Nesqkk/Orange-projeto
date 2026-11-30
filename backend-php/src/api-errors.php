<?php

declare(strict_types=1);

// Erros da API pelo painel.
//   GET  /api/admin/errors        (logs.view)          lê o fim do php-error.log, agrupa e explica.
//   POST /api/admin/errors/clear  (logs.view + OWNER)  arquiva o log atual (nunca apaga sem arquivar).
// Tudo que vai para o navegador passa por orange_api_errors_redact(): e-mails mascarados, tokens,
// senhas e caminhos do servidor ficam de fora. As funções de parse/redação não usam banco,
// então dá para testá-las direto no php -r.

const ORANGE_API_ERRORS_TAIL_BYTES = 524288;
const ORANGE_API_ERRORS_MAX_ARCHIVES = 5;
const ORANGE_API_ERRORS_LEVELS = ['fatal', 'error', 'warning', 'notice', 'deprecated', 'info'];
const ORANGE_API_ERRORS_CATEGORIES = ['database', 'oauth', 'email', 'broadcast', 'audit', 'internal', 'php', 'other'];

function orange_api_errors_route(string $method, string $path): bool
{
    if ($path === '/api/admin/errors' && $method === 'GET') {
        $admin = orange_require_permission('logs.view');
        $level = (string) ($_GET['level'] ?? '');
        $category = (string) ($_GET['category'] ?? '');
        $period = (string) ($_GET['period'] ?? '7d');
        $query = mb_substr(trim((string) ($_GET['q'] ?? '')), 0, 120);
        orange_json(200, orange_api_errors_report(orange_api_errors_log_path(), [
            'level' => in_array($level, ORANGE_API_ERRORS_LEVELS, true) ? $level : '',
            'category' => in_array($category, ORANGE_API_ERRORS_CATEGORIES, true) ? $category : '',
            'period' => in_array($period, ['24h', '7d', 'all'], true) ? $period : '7d',
            'q' => $query,
        ]) + ['canClear' => orange_is_owner($admin)]);
    }

    if ($path === '/api/admin/errors/clear' && $method === 'POST') {
        $admin = orange_require_permission('logs.view');
        if (!orange_is_owner($admin)) {
            orange_fail(403, 'Só o dono da conta pode arquivar o log de erros.');
        }
        orange_rate_limit('logs-clear:' . ($admin['id'] ?? ''), 10, 3600);
        $result = orange_api_errors_archive(orange_api_errors_log_path());
        orange_audit($admin, 'logs.clear', 'log', $result['archived'], ['tamanho' => $result['size']]);
        orange_json(200, $result + ['message' => 'Log arquivado como ' . $result['archived'] . '. Os próximos erros começam num arquivo novo.']);
    }

    return false;
}

/**
 * Caminho do log definido no index.php (ini error_log), com o padrão logs/php-error.log.
 * Só aceita arquivos .log dentro de backend-php/logs: se a hospedagem apontar o error_log para um
 * arquivo do servidor (ex.: /var/log/php.log), o painel não lê nem renomeia esse arquivo.
 */
function orange_api_errors_log_path(): string
{
    // index.php escolhe a pasta (de preferência fora da pasta publicada, para o deploy não apagar).
    $logsDir = defined('ORANGE_LOG_DIR') ? ORANGE_LOG_DIR : dirname(__DIR__) . '/logs';
    $default = $logsDir . '/php-error.log';
    $configured = (string) ini_get('error_log');
    if ($configured === '' || $configured === 'syslog' || !str_ends_with($configured, '.log')) {
        return $default;
    }
    $realLogs = realpath($logsDir);
    $realDir = realpath(dirname($configured));
    if ($realLogs === false || $realDir === false || $realDir !== $realLogs) {
        return $default;
    }
    return $realDir . DIRECTORY_SEPARATOR . basename($configured);
}

/** Lê no máximo $maxBytes do final do arquivo, começando numa linha de cabeçalho completa. */
function orange_api_errors_read_tail(string $file, int $maxBytes = ORANGE_API_ERRORS_TAIL_BYTES): array
{
    $size = is_file($file) ? (int) filesize($file) : 0;
    if ($size === 0) {
        return ['text' => '', 'truncated' => false, 'readBytes' => 0];
    }
    $handle = @fopen($file, 'rb');
    if ($handle === false) {
        return ['text' => '', 'truncated' => false, 'readBytes' => 0];
    }
    $offset = max(0, $size - $maxBytes);
    fseek($handle, $offset);
    $text = (string) stream_get_contents($handle, $maxBytes);
    fclose($handle);
    if ($offset > 0) {
        // Descarta a linha cortada e as continuações órfãs até o próximo "[data] ...".
        if (preg_match('/^\[\d{2}-[A-Za-z]{3}-\d{4} /m', $text, $match, PREG_OFFSET_CAPTURE) === 1) {
            $text = substr($text, (int) $match[0][1]);
        } else {
            $newline = strpos($text, "\n");
            $text = $newline === false ? '' : substr($text, $newline + 1);
        }
    }
    return ['text' => $text, 'truncated' => $offset > 0, 'readBytes' => strlen($text)];
}

/** Converte o texto do log em entradas (cabeçalho + linhas de continuação, como stack traces). */
function orange_api_errors_parse(string $text): array
{
    $entries = [];
    $current = null;
    foreach (preg_split('/\r\n|\n|\r/', $text) ?: [] as $line) {
        if (trim($line) === '') {
            continue;
        }
        if (preg_match('/^\[(\d{2}-[A-Za-z]{3}-\d{4} \d{2}:\d{2}:\d{2})(?: ([A-Za-z_\/+\-0-9]+))?\] (.*)$/', $line, $match) === 1) {
            if ($current !== null) {
                $entries[] = $current;
            }
            $current = ['at' => orange_api_errors_parse_date($match[1], $match[2] ?? ''), 'head' => $match[3], 'details' => []];
            continue;
        }
        if ($current === null) {
            $current = ['at' => null, 'head' => $line, 'details' => []];
            continue;
        }
        if (count($current['details']) < 60) {
            $current['details'][] = $line;
        }
    }
    if ($current !== null) {
        $entries[] = $current;
    }
    return array_map('orange_api_errors_classify', $entries);
}

function orange_api_errors_parse_date(string $value, string $zone): ?string
{
    try {
        $timezone = new DateTimeZone($zone !== '' ? $zone : 'UTC');
    } catch (Throwable) {
        $timezone = new DateTimeZone('UTC');
    }
    $date = DateTimeImmutable::createFromFormat('!d-M-Y H:i:s', $value, $timezone);
    if ($date === false) {
        return null;
    }
    return $date->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s\Z');
}

/** Nível, categoria, código, rota e mensagem de uma entrada (já com segredos ocultos). */
function orange_api_errors_classify(array $entry): array
{
    $head = orange_api_errors_redact((string) $entry['head']);
    $details = array_map('orange_api_errors_redact', $entry['details']);

    $route = null;
    if (preg_match('/ @ (\/\S*|\?)\s*$/', $head, $match, PREG_OFFSET_CAPTURE) === 1) {
        $route = $match[1][0] === '?' ? null : $match[1][0];
        $head = rtrim(substr($head, 0, (int) $match[0][1]));
    }

    $level = 'info';
    if (preg_match('/^PHP (Fatal error|Parse error|Recoverable fatal error|Core error|Compile error)/i', $head) === 1
        || str_starts_with($head, 'Orange API fatal')) {
        $level = 'fatal';
    } elseif (preg_match('/^PHP (User )?Warning/i', $head) === 1) {
        $level = 'warning';
    } elseif (preg_match('/^PHP (User )?Notice|^PHP Strict Standards/i', $head) === 1) {
        $level = 'notice';
    } elseif (preg_match('/^PHP (User )?Deprecated/i', $head) === 1) {
        $level = 'deprecated';
    } elseif (preg_match('/^PHP User Error|^Orange API (database|internal) error/i', $head) === 1
        || preg_match('/falh|fail|recus|não foi possível|nao foi possivel|não enviad|erro|error|exception|denied|invalid|inválid|refused|timed out|could not/iu', $head) === 1) {
        $level = 'error';
    }

    $category = 'other';
    if (preg_match('/database error|SQLSTATE|PDOException/i', $head) === 1) {
        $category = 'database';
    } elseif (str_starts_with($head, 'Orange audit')) {
        $category = 'audit';
    } elseif (preg_match('/broadcast|comunicado/i', $head) === 1) {
        $category = 'broadcast';
    } elseif (preg_match('/OAuth|Google/i', $head) === 1) {
        $category = 'oauth';
    } elseif (preg_match('/SMTP|e-mail|\bemail\b|mailer/i', $head) === 1) {
        $category = 'email';
    } elseif (preg_match('/^Orange API (internal error|fatal)/', $head) === 1) {
        $category = 'internal';
    } elseif (str_starts_with($head, 'PHP ')) {
        $category = 'php';
    }

    $code = null;
    if (preg_match('/SQLSTATE\[(\w+)\](?:\s*\[(\d{4})\]|:[^:]*:\s*(\d{4})\b)?/', $head, $match) === 1) {
        $driver = ($match[2] ?? '') !== '' ? $match[2] : ($match[3] ?? '');
        $code = $match[1] === 'HY000' && $driver !== '' ? $driver : $match[1];
    } elseif (preg_match('/database error \[(\w+)\]/', $head, $match) === 1) {
        $code = $match[1];
    } elseif (preg_match('/^Orange API (internal error|fatal):.* in [\w.\-]+\.php:(\d+)\s*$/', $head, $match) === 1) {
        $code = ($match[1] === 'fatal' ? 'F' : 'E') . $match[2];
    } elseif (preg_match('/\b([45]\d\d)[ \-][245]\.\d{1,3}\.\d{1,3}\b/', $head, $match) === 1) {
        $code = 'SMTP ' . $match[1];
    } elseif ($category === 'oauth' && preg_match('/\((\d{3})\)/', $head, $match) === 1) {
        $code = 'HTTP ' . $match[1];
    }

    $message = $head;
    $message = preg_replace('/^Orange API database error \[\w+\]:\s*/', '', $message) ?? $message;
    $message = preg_replace('/^Orange API (internal error|fatal):\s*/', '', $message) ?? $message;
    $message = preg_replace('/^PHP [A-Za-z ]+?:\s+/', '', $message) ?? $message;
    $message = preg_replace('/^Orange\s+/', '', $message) ?? $message;

    return [
        'at' => $entry['at'],
        'level' => $level,
        'category' => $category,
        'code' => $code,
        'route' => $route,
        'message' => mb_substr(trim($message), 0, 1000),
        'details' => $details,
    ];
}

/** Remove segredos e dados pessoais de uma linha do log antes de mostrar no painel. */
function orange_api_errors_redact(string $text): string
{
    // Caminhos absolutos do servidor viram só o nome do arquivo.
    $text = preg_replace_callback(
        '~(?<![\w/.])(?:[A-Za-z]:[\\\\/]|/(?:home|var|usr|opt|srv|tmp|root|mnt|www|etc|data|domains|public_html|Users)/)[^\s\'"()<>,;]*~',
        static function (array $match): string {
            $path = rtrim($match[0], ':.');
            $suffix = substr($match[0], strlen($path));
            $parts = preg_split('~[\\\\/]~', $path) ?: [];
            $name = (string) end($parts);
            return ($name !== '' ? $name : '[caminho]') . $suffix;
        },
        $text,
    ) ?? $text;
    // Cabeçalho Authorization e tokens Bearer/Basic.
    $text = preg_replace('/\b(Authorization)\b(\s*[:=]\s*|\s+)("[^"]*"|\'[^\']*\'|(?:Bearer|Basic)\s+\S+|\S+)/i', '$1$2[oculto]', $text) ?? $text;
    $text = preg_replace('/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=\-]{6,}/', '$1 [oculto]', $text) ?? $text;
    // Pares chave=valor sensíveis (password=, client_secret=, token: "...", "password":"...").
    $text = preg_replace(
        '/(["\']?)\b([\w\-]*(?:password|passwd|pwd|secret|token|api[_\-]?key|apikey|cookie|session)[\w\-]*)\1(\s*[=:]\s*)("[^"]*"|\'[^\']*\'|[^\s,;&)}\]]+)/i',
        '$1$2$1$3[oculto]',
        $text,
    ) ?? $text;
    // E-mails: an***@gmail.com.
    $text = preg_replace_callback(
        '/\b([A-Za-z0-9._%+\-]+)@([A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+)\b/',
        static fn (array $match): string => substr($match[1], 0, 2) . '***@' . $match[2],
        $text,
    ) ?? $text;
    // Tokens longos (base64, hex, JWT, UUIDs, códigos OAuth): mais de 24 caracteres com letras e números.
    $text = preg_replace_callback(
        '/[A-Za-z0-9+\/=_.\-]{25,}/',
        static function (array $match): string {
            $value = $match[0];
            $core = trim($value, '.-');
            if (preg_match('/\d/', $core) !== 1 || preg_match('/[A-Za-z]/', $core) !== 1) {
                return $value;
            }
            // Nomes de arquivo (broadcasts.php) e identificadores com palavras separadas por _ não são segredos.
            if (preg_match('/^[A-Za-z_][\w\-]*\.(php|sql|js|ts|log)$/', $core) === 1) {
                return $value;
            }
            return '[oculto]';
        },
        $text,
    ) ?? $text;
    return $text;
}

/** Mensagem sem números, ids e datas: erros "iguais" caem no mesmo grupo. */
function orange_api_errors_normalize(string $message): string
{
    $value = mb_strtolower($message);
    $value = preg_replace('/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/', '#', $value) ?? $value;
    $value = preg_replace('/\b\d{4}-\d{2}-\d{2}([ t]\d{2}:\d{2}(:\d{2})?)?\b/', '#', $value) ?? $value;
    $value = preg_replace('/\b[0-9a-f]{8,}\b/', '#', $value) ?? $value;
    $value = preg_replace('/\d+/', '#', $value) ?? $value;
    $value = preg_replace('/\s+/', ' ', $value) ?? $value;
    return trim($value);
}

/** Agrupa entradas iguais: contagem, primeira e última vez, rotas e últimas ocorrências. */
function orange_api_errors_group(array $entries, int $occurrencesPerGroup = 10): array
{
    $groups = [];
    foreach ($entries as $entry) {
        $key = substr(sha1($entry['level'] . '|' . $entry['category'] . '|' . ($entry['code'] ?? '') . '|' . orange_api_errors_normalize($entry['message'])), 0, 16);
        if (!isset($groups[$key])) {
            $groups[$key] = [
                'id' => $key, 'level' => $entry['level'], 'category' => $entry['category'], 'code' => $entry['code'],
                'message' => $entry['message'], 'count' => 0, 'firstAt' => $entry['at'], 'lastAt' => $entry['at'],
                'routes' => [], 'occurrences' => [],
            ];
        }
        $group = &$groups[$key];
        $group['count']++;
        if ($entry['at'] !== null) {
            if ($group['firstAt'] === null || $entry['at'] < $group['firstAt']) {
                $group['firstAt'] = $entry['at'];
            }
            if ($group['lastAt'] === null || $entry['at'] >= $group['lastAt']) {
                $group['lastAt'] = $entry['at'];
                $group['message'] = $entry['message'];
            }
        }
        if ($entry['route'] !== null && !in_array($entry['route'], $group['routes'], true) && count($group['routes']) < 10) {
            $group['routes'][] = $entry['route'];
        }
        $group['occurrences'][] = ['at' => $entry['at'], 'route' => $entry['route'], 'message' => $entry['message'], 'details' => $entry['details']];
        if (count($group['occurrences']) > $occurrencesPerGroup) {
            array_shift($group['occurrences']);
        }
        unset($group);
    }
    foreach ($groups as &$group) {
        $group['occurrences'] = array_reverse($group['occurrences']);
    }
    unset($group);
    $groups = array_values($groups);
    usort($groups, static fn (array $a, array $b): int => strcmp((string) $b['lastAt'], (string) $a['lastAt']) ?: $b['count'] <=> $a['count']);
    return $groups;
}

/** Procura nas migrations qual arquivo cria a coluna ou a tabela citada no erro. */
function orange_api_errors_find_migration(string $kind, string $name, ?string $directory = null): ?string
{
    if (preg_match('/^\w{1,64}$/', $name) !== 1) {
        return null;
    }
    $directory ??= dirname(__DIR__) . '/migrations';
    static $cache = [];
    if (!isset($cache[$directory])) {
        $cache[$directory] = [];
        $files = glob($directory . '/*.sql') ?: [];
        sort($files);
        foreach ($files as $file) {
            $cache[$directory][basename($file)] = (string) @file_get_contents($file, false, null, 0, 1048576);
        }
    }
    $quoted = preg_quote($name, '/');
    $pattern = $kind === 'table'
        ? '/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?' . $quoted . '`?[\s(]/i'
        : '/ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?`?' . $quoted . '`?\s/i';
    $loose = null;
    foreach ($cache[$directory] as $file => $content) {
        if (!str_contains($content, $name)) {
            continue;
        }
        if (preg_match($pattern, $content) === 1) {
            return $file;
        }
        $loose ??= preg_match('/\b' . $quoted . '\b/', $content) === 1 ? $file : null;
    }
    return $loose;
}

/** Explicação em português e o que fazer, para erros conhecidos. */
function orange_api_errors_hint(array $group, ?string $migrationsDir = null): ?array
{
    $message = (string) $group['message'];
    $code = (string) ($group['code'] ?? '');

    if ($code === '42S22' || preg_match('/Unknown column/i', $message) === 1) {
        $column = preg_match("/Unknown column '(?:[\w`]+\.)?`?(\w+)`?'/i", $message, $match) === 1 ? $match[1] : null;
        $migration = $column !== null ? orange_api_errors_find_migration('column', $column, $migrationsDir) : null;
        return [
            'title' => 'Coluna' . ($column ? ' "' . $column . '"' : '') . ' não existe no banco',
            'action' => $migration !== null
                ? 'Abra o phpMyAdmin, selecione o banco da API e rode o arquivo backend-php/migrations/' . $migration . ' (aba SQL ou Importar).'
                : 'O código novo espera uma coluna que o banco ainda não tem. Rode no phpMyAdmin a migration mais recente de backend-php/migrations/ que ainda não foi aplicada.',
            'migration' => $migration,
        ];
    }
    if ($code === '42S02' || preg_match("/Table '[^']+' doesn't exist/i", $message) === 1) {
        $table = preg_match("/Table '(?:[^'.]+\.)?(\w+)' doesn't exist/i", $message, $match) === 1 ? $match[1] : null;
        $migration = $table !== null ? orange_api_errors_find_migration('table', $table, $migrationsDir) : null;
        return [
            'title' => 'Tabela' . ($table ? ' "' . $table . '"' : '') . ' não existe no banco',
            'action' => $migration !== null
                ? 'Rode no phpMyAdmin o arquivo backend-php/migrations/' . $migration . ', que cria essa tabela.'
                : 'Rode no phpMyAdmin as migrations de backend-php/migrations/ que ainda não foram aplicadas (ou o schema.sql numa instalação nova).',
            'migration' => $migration,
        ];
    }
    if ($code === '1045' || preg_match('/Access denied for user/i', $message) === 1) {
        return ['title' => 'O banco recusou o usuário ou a senha', 'action' => 'Confira DB_USER e DB_PASSWORD no orange-config.php (fora do public_html) e se o usuário está ligado ao banco no hPanel > Bancos de dados.', 'migration' => null];
    }
    if ($code === '1049' || preg_match('/Unknown database/i', $message) === 1) {
        return ['title' => 'Banco de dados não encontrado', 'action' => 'Confira DB_NAME no orange-config.php: o nome tem o prefixo da conta (ex.: u123_orange).', 'migration' => null];
    }
    if ($code === '2002' || preg_match('/Connection refused|getaddrinfo|server has gone away/i', $message) === 1 && $group['category'] === 'database') {
        return ['title' => 'A API não conseguiu falar com o MySQL', 'action' => 'Confira DB_HOST no orange-config.php (na Hostinger use 127.0.0.1 ou localhost). Se estava funcionando, pode ser instabilidade passageira do servidor.', 'migration' => null];
    }
    if ($code === '23000' && preg_match('/Duplicate entry/i', $message) === 1) {
        return ['title' => 'Registro duplicado', 'action' => 'Tentaram gravar algo que já existe (e-mail, código ou cupom repetido). Se acontece muito na mesma rota, avise o desenvolvedor.', 'migration' => null];
    }
    if (preg_match('/MFA_ENCRYPTION_KEY/', $message) === 1) {
        return ['title' => 'Chave do MFA ausente ou inválida', 'action' => 'Defina MFA_ENCRYPTION_KEY no orange-config.php com 32 bytes em hexadecimal (64 caracteres) ou Base64. Não troque a chave depois de configurada: os MFAs já ativados deixam de funcionar.', 'migration' => null];
    }
    if (preg_match('/Google recusou a troca/i', $message) === 1) {
        return ['title' => 'O Google recusou o login', 'action' => 'Confira GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET no orange-config.php e, no Google Cloud, se o URI de redirecionamento é exatamente {API_URL}/api/auth/oauth/google/callback.', 'migration' => null];
    }
    if (str_starts_with($code, 'SMTP 5') || preg_match('/SMTP AUTH|authentication failed|Username and Password not accepted|535/i', $message) === 1 && in_array($group['category'], ['email', 'broadcast'], true)) {
        return ['title' => 'O servidor de e-mail recusou o envio', 'action' => 'Confira SMTP_USER e SMTP_PASSWORD no orange-config.php (a senha da caixa de e-mail no hPanel > E-mails). Se trocou a senha do e-mail, atualize lá também.', 'migration' => null];
    }
    if (preg_match('/Could not connect to SMTP|SMTP TLS|timed out/i', $message) === 1) {
        return ['title' => 'Sem conexão com o servidor de e-mail', 'action' => 'Confira SMTP_HOST e SMTP_PORT (Hostinger: smtp.hostinger.com, porta 465 com SSL ou 587 com TLS).', 'migration' => null];
    }
    if (preg_match('/Allowed memory size/i', $message) === 1) {
        return ['title' => 'Faltou memória para o PHP', 'action' => 'Alguma rota carregou dados demais de uma vez. Anote a rota e avise o desenvolvedor; aumentar o memory_limit no hPanel resolve só por enquanto.', 'migration' => null];
    }
    if (preg_match('/Maximum execution time/i', $message) === 1) {
        return ['title' => 'A requisição passou do tempo limite', 'action' => 'Uma operação demorou mais que o permitido (envio grande, servidor lento). Tente de novo; se repetir na mesma rota, avise o desenvolvedor.', 'migration' => null];
    }
    if (preg_match('/Call to undefined function|Class "[^"]+" not found|Failed opening required|Failed to open stream/i', $message) === 1) {
        return ['title' => 'Arquivo da API faltando ou desatualizado', 'action' => 'Parece um deploy incompleto: envie de novo a pasta backend-php inteira (src/ incluso) para o servidor.', 'migration' => null];
    }
    if (preg_match('/headers already sent/i', $message) === 1) {
        return ['title' => 'Saída antes dos cabeçalhos', 'action' => 'Algum arquivo PHP imprime texto ou espaço antes do <?php. Avise o desenvolvedor com o nome do arquivo.', 'migration' => null];
    }
    return null;
}

function orange_api_errors_archives(string $file): array
{
    $dir = dirname($file);
    $base = pathinfo($file, PATHINFO_FILENAME);
    $list = [];
    foreach (glob($dir . '/' . $base . '-*.log') ?: [] as $archive) {
        if (preg_match('/-\d{8}-\d{6}(-\d+)?\.log$/', $archive) !== 1) {
            continue;
        }
        $list[] = ['name' => basename($archive), 'size' => (int) @filesize($archive), 'modifiedAt' => gmdate('Y-m-d\TH:i:s\Z', (int) @filemtime($archive))];
    }
    usort($list, static fn (array $a, array $b): int => strcmp($b['name'], $a['name']));
    return $list;
}

/** Renomeia o log atual para php-error-AAAAMMDD-HHMMSS.log e mantém só os 5 arquivos mais novos. */
function orange_api_errors_archive(string $file): array
{
    if (!is_file($file) || (int) filesize($file) === 0) {
        orange_fail(409, 'O log já está vazio: não há nada para arquivar.');
    }
    $dir = dirname($file);
    $base = pathinfo($file, PATHINFO_FILENAME);
    $size = (int) filesize($file);
    $stamp = gmdate('Ymd-His');
    $target = $dir . '/' . $base . '-' . $stamp . '.log';
    for ($n = 2; file_exists($target) && $n < 50; $n++) {
        $target = $dir . '/' . $base . '-' . $stamp . '-' . $n . '.log';
    }
    if (!@rename($file, $target)) {
        orange_fail(500, 'Não foi possível arquivar o log: a pasta logs/ não permite renomear arquivos. Confira as permissões no Gerenciador de Arquivos.');
    }
    @touch($file);
    @chmod($file, 0640);
    $removed = [];
    foreach (array_slice(orange_api_errors_archives($file), ORANGE_API_ERRORS_MAX_ARCHIVES) as $old) {
        if (@unlink($dir . '/' . $old['name'])) {
            $removed[] = $old['name'];
        }
    }
    clearstatcache();
    return ['archived' => basename($target), 'size' => $size, 'removed' => $removed, 'archives' => orange_api_errors_archives($file)];
}

/** Monta a resposta do GET: arquivo, resumo, grupos filtrados com dicas. */
function orange_api_errors_report(string $file, array $filters, ?int $now = null, ?string $migrationsDir = null): array
{
    $now ??= time();
    clearstatcache();
    $exists = is_file($file);
    $size = $exists ? (int) filesize($file) : 0;
    $tail = orange_api_errors_read_tail($file);
    $entries = orange_api_errors_parse($tail['text']);

    $day = gmdate('Y-m-d\TH:i:s\Z', $now - 86400);
    $week = gmdate('Y-m-d\TH:i:s\Z', $now - 7 * 86400);
    $lastAt = null;
    $last24h = 0;
    foreach ($entries as $entry) {
        if ($entry['at'] !== null && $entry['at'] >= $day) {
            $last24h++;
        }
        if ($entry['at'] !== null && ($lastAt === null || $entry['at'] > $lastAt)) {
            $lastAt = $entry['at'];
        }
    }

    $period = $filters['period'] ?? '7d';
    $since = $period === '24h' ? $day : ($period === '7d' ? $week : null);
    $query = mb_strtolower((string) ($filters['q'] ?? ''));
    $filtered = array_values(array_filter($entries, static function (array $entry) use ($filters, $since, $query): bool {
        if ($since !== null && ($entry['at'] === null || $entry['at'] < $since)) {
            return false;
        }
        if (($filters['level'] ?? '') !== '' && $entry['level'] !== $filters['level']) {
            return false;
        }
        if (($filters['category'] ?? '') !== '' && $entry['category'] !== $filters['category']) {
            return false;
        }
        if ($query !== '') {
            $haystack = mb_strtolower($entry['message'] . ' ' . ($entry['code'] ?? '') . ' ' . ($entry['route'] ?? '') . ' ' . implode(' ', $entry['details']));
            return str_contains($haystack, $query);
        }
        return true;
    }));

    $groups = array_slice(orange_api_errors_group($filtered), 0, 200);
    foreach ($groups as &$group) {
        $group['hint'] = orange_api_errors_hint($group, $migrationsDir);
    }
    unset($group);

    return [
        'file' => [
            'name' => basename($file),
            'exists' => $exists,
            'writable' => $exists ? is_writable($file) : is_writable(dirname($file)),
            'size' => $size,
            'readBytes' => $tail['readBytes'],
            'truncated' => $tail['truncated'],
            'archives' => orange_api_errors_archives($file),
        ],
        'summary' => [
            'total' => count($entries),
            'last24h' => $last24h,
            'lastAt' => $lastAt,
            'matching' => count($filtered),
            'groups' => count($groups),
        ],
        'filters' => $filters,
        'groups' => $groups,
        'generatedAt' => gmdate('Y-m-d\TH:i:s\Z', $now),
    ];
}
