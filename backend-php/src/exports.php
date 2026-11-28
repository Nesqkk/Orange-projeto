<?php

declare(strict_types=1);

// Exportação CSV de clientes (GET /api/admin/exports/customers.csv).
//   ?q=texto            filtra por nome ou e-mail (igual à busca da tela de Clientes)
//   ?status=confirmed|unconfirmed|blocked|google
//   ?meta=1             público personalizado da Meta: só confirmados, não descadastrados e não bloqueados,
//                       cabeçalhos email,fn,ln,country (sem hash: a Meta faz o hash no upload)
// Resposta em streaming (fputcsv em php://output), UTF-8 com BOM, protegida contra injeção de fórmula.

const ORANGE_EXPORT_STATUSES = ['confirmed', 'unconfirmed', 'blocked', 'google'];
const ORANGE_EXPORT_OPTIONAL_COLUMNS = ['disabledAt', 'utmSource', 'utmMedium', 'utmCampaign'];

/** Quais colunas opcionais existem em users (consultado uma vez por requisição; não quebra se faltarem). */
function orange_export_user_columns(): array
{
    static $found = null;
    if (is_array($found)) {
        return $found;
    }
    $db = orange_db();
    $columns = [];
    try {
        $statement = $db->query(
            "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'",
        );
        $columns = $statement->fetchAll(PDO::FETCH_COLUMN);
    } catch (Throwable) {
        $columns = [];
    }
    if ($columns === []) {
        // Bancos sem INFORMATION_SCHEMA (ex.: SQLite dos testes locais): lê os metadados de uma consulta vazia.
        $statement = $db->query('SELECT * FROM users WHERE 1 = 0');
        for ($i = 0; $i < $statement->columnCount(); $i++) {
            $meta = $statement->getColumnMeta($i);
            if (is_array($meta) && isset($meta['name'])) {
                $columns[] = $meta['name'];
            }
        }
        $statement->closeCursor();
    }
    $lower = array_map('strtolower', array_map('strval', $columns));
    $found = [];
    foreach (ORANGE_EXPORT_OPTIONAL_COLUMNS as $column) {
        $found[$column] = in_array(strtolower($column), $lower, true);
    }
    return $found;
}

/** Célula segura: texto que o Excel/Sheets interpretaria como fórmula ganha um apóstrofo na frente. */
function orange_export_cell(mixed $value): string
{
    $text = $value === null ? '' : (string) $value;
    // Remove bytes de controle que quebram planilhas (mantém tab/quebra de linha para a checagem abaixo).
    $text = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $text) ?? '';
    if ($text !== '' && in_array($text[0], ['=', '+', '-', '@', "\t", "\r"], true)) {
        return "'" . $text;
    }
    return $text;
}

function orange_export_local_date(?string $value): string
{
    if ($value === null || $value === '') {
        return '';
    }
    try {
        return (new DateTimeImmutable($value, new DateTimeZone('UTC')))
            ->setTimezone(new DateTimeZone('America/Sao_Paulo'))
            ->format('d/m/Y H:i');
    } catch (Throwable) {
        return '';
    }
}

/** Separa "Maria da Silva" em ['Maria', 'da Silva']. */
function orange_export_split_name(?string $name): array
{
    $clean = trim((string) preg_replace('/\s+/u', ' ', (string) $name));
    if ($clean === '') {
        return ['', ''];
    }
    $parts = explode(' ', $clean, 2);
    return [$parts[0], $parts[1] ?? ''];
}

function orange_exports_route(string $method, string $path): bool
{
    if ($path !== '/api/admin/exports/customers.csv' || $method !== 'GET') {
        return false;
    }
    $admin = orange_require_permission('customers.export');

    $q = trim(is_string($_GET['q'] ?? null) ? $_GET['q'] : '');
    if (orange_text_length($q) > 120) {
        orange_fail(400, 'A busca pode ter no máximo 120 caracteres.');
    }
    $status = is_string($_GET['status'] ?? null) ? strtolower(trim($_GET['status'])) : '';
    if (in_array($status, ['', 'all', 'todos'], true)) {
        $status = '';
    } elseif (!in_array($status, ORANGE_EXPORT_STATUSES, true)) {
        orange_fail(400, 'Filtro de status inválido. Use confirmed, unconfirmed, blocked ou google.');
    }
    $meta = in_array($_GET['meta'] ?? '', ['1', 'true', 'sim'], true);

    $columns = orange_export_user_columns();
    $hasDisabled = $columns['disabledAt'];
    $utmColumns = array_values(array_filter(['utmSource', 'utmMedium', 'utmCampaign'], static fn ($c) => $columns[$c]));

    if ($status === 'blocked' && !$hasDisabled) {
        orange_fail(400, 'O bloqueio de clientes ainda não está ativo neste banco.');
    }

    $select = ['u.email', 'u.name', 'u.createdAt', 'u.emailVerified',
        "(SELECT COUNT(*) FROM oauth_accounts o WHERE o.userId = u.id AND o.provider = 'GOOGLE') AS googleCount",
        '(SELECT COUNT(*) FROM email_unsubscribes e WHERE e.email = u.email) AS unsubscribed'];
    if ($hasDisabled) {
        $select[] = 'u.disabledAt';
    }
    foreach ($utmColumns as $column) {
        $select[] = 'u.' . $column;
    }

    $where = ["u.role = 'CUSTOMER'"];
    $params = [];
    if ($q !== '') {
        $like = '%' . strtr($q, ['!' => '!!', '%' => '!%', '_' => '!_']) . '%';
        $where[] = "(u.name LIKE ? ESCAPE '!' OR u.email LIKE ? ESCAPE '!')";
        $params[] = $like;
        $params[] = $like;
    }
    $googleExists = "EXISTS (SELECT 1 FROM oauth_accounts o2 WHERE o2.userId = u.id AND o2.provider = 'GOOGLE')";
    match ($status) {
        'confirmed' => $where[] = 'u.emailVerified = 1',
        'unconfirmed' => $where[] = 'u.emailVerified = 0',
        'blocked' => $where[] = 'u.disabledAt IS NOT NULL',
        'google' => $where[] = $googleExists,
        default => null,
    };
    if ($meta) {
        $where[] = 'u.emailVerified = 1';
        $where[] = 'NOT EXISTS (SELECT 1 FROM email_unsubscribes e2 WHERE e2.email = u.email)';
        if ($hasDisabled) {
            $where[] = 'u.disabledAt IS NULL';
        }
    }

    $sql = 'SELECT ' . implode(', ', $select) . ' FROM users u WHERE ' . implode(' AND ', $where)
        . ' ORDER BY u.createdAt DESC, u.email ASC';

    $db = orange_db();
    $isMysql = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
    if ($isMysql) {
        // Sem buffer: as linhas vão do banco direto para a resposta, sem carregar a lista inteira na memória.
        $db->setAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY, false);
    }
    $statement = $db->prepare($sql);
    $statement->execute($params);

    $today = (new DateTimeImmutable('now', new DateTimeZone('America/Sao_Paulo')))->format('Y-m-d');
    $filename = $meta ? "publico-meta-orange-{$today}.csv" : "clientes-orange-{$today}.csv";
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    http_response_code(200);
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="' . $filename . '"');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');

    $out = fopen('php://output', 'wb');
    $separator = $meta ? ',' : ';';
    $write = static function (array $fields) use ($out, $separator): void {
        fputcsv($out, array_map('orange_export_cell', $fields), $separator, '"', '', "\r\n");
    };
    fwrite($out, "\xEF\xBB\xBF");

    if ($meta) {
        $write(['email', 'fn', 'ln', 'country']);
    } else {
        $header = ['Nome', 'E-mail', 'Data de cadastro', 'Confirmado', 'Descadastrado dos comunicados', 'Entrou com Google'];
        if ($hasDisabled) {
            $header[] = 'Bloqueado';
        }
        $labels = ['utmSource' => 'Origem (utm_source)', 'utmMedium' => 'Mídia (utm_medium)', 'utmCampaign' => 'Campanha (utm_campaign)'];
        foreach ($utmColumns as $column) {
            $header[] = $labels[$column];
        }
        $write($header);
    }

    $yesNo = static fn ($value): string => $value ? 'sim' : 'não';
    $rows = 0;
    while (($row = $statement->fetch(PDO::FETCH_ASSOC)) !== false) {
        $rows++;
        if ($meta) {
            [$first, $last] = orange_export_split_name($row['name']);
            $write([mb_strtolower(trim((string) $row['email']), 'UTF-8'), $first, $last, 'BR']);
        } else {
            $line = [
                (string) ($row['name'] ?? ''),
                (string) $row['email'],
                orange_export_local_date($row['createdAt']),
                $yesNo((bool) $row['emailVerified']),
                $yesNo((int) $row['unsubscribed'] > 0),
                $yesNo((int) $row['googleCount'] > 0),
            ];
            if ($hasDisabled) {
                $line[] = $yesNo(!empty($row['disabledAt']));
            }
            foreach ($utmColumns as $column) {
                $line[] = (string) ($row[$column] ?? '');
            }
            $write($line);
        }
        if ($rows % 500 === 0) {
            flush();
        }
    }
    $statement->closeCursor();
    fclose($out);
    if ($isMysql) {
        $db->setAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY, true);
    }

    orange_audit($admin, 'customers.export', 'export', null, [
        'filtros' => ['q' => $q, 'status' => $status === '' ? 'todos' : $status, 'meta' => $meta],
        'linhas' => $rows,
    ]);
    exit;
}
