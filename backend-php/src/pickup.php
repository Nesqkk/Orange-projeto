<?php

declare(strict_types=1);

// Pontos de retirada e máquinas.
// Painel (permissão pickup.manage, toda alteração vai para a auditoria):
//   GET    /api/admin/pickup-points                 lista com máquinas, estoque somado e alertas
//   POST   /api/admin/pickup-points                 cria ponto
//   PATCH  /api/admin/pickup-points/{id}            edita ponto (só os campos enviados)
//   DELETE /api/admin/pickup-points/{id}            apaga; se algum pedido usa o ponto, só desativa
//   POST   /api/admin/pickup-points/{id}/machines   cria máquina no ponto
//   PATCH  /api/admin/machines/{id}                 edita máquina (status, temperatura, estoque...)
//   DELETE /api/admin/machines/{id}                 remove máquina
//   POST   /api/admin/machines/{id}/restock         {quantity}: soma ao estoque até a capacidade
// Público (sem login, site e bot de WhatsApp):
//   GET    /api/pickup-points                       só active && publicVisible, sem estoque exato

const ORANGE_PICKUP_TZ = 'America/Sao_Paulo';
const ORANGE_PICKUP_KINDS = ['MACHINE' => 'Máquina', 'PARTNER' => 'Parceiro', 'STORE' => 'Loja', 'CAMPUS' => 'Campus'];
const ORANGE_MACHINE_STATUSES = ['ONLINE' => 'Online', 'OFFLINE' => 'Offline', 'MAINTENANCE' => 'Em manutenção'];
const ORANGE_PICKUP_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const ORANGE_PICKUP_DAY_LABELS = ['mon' => 'Segunda', 'tue' => 'Terça', 'wed' => 'Quarta', 'thu' => 'Quinta', 'fri' => 'Sexta', 'sat' => 'Sábado', 'sun' => 'Domingo'];
const ORANGE_PICKUP_DAY_SHORT = ['mon' => 'seg', 'tue' => 'ter', 'wed' => 'qua', 'thu' => 'qui', 'fri' => 'sex', 'sat' => 'sáb', 'sun' => 'dom'];
// Caixa aproximada do Distrito Federal (e um pouco do Entorno). Fora dela o painel só avisa.
const ORANGE_PICKUP_DF_BOX = ['latMin' => -16.10, 'latMax' => -15.45, 'lngMin' => -48.35, 'lngMax' => -47.25];
const ORANGE_MACHINE_LOW_RATIO = 0.2;
const ORANGE_MACHINE_WARM_C = 7.0;

// ---------------------------------------------------------------------------------------------
// Horários
// ---------------------------------------------------------------------------------------------

function orange_pickup_valid_time(string $value, bool $allowMidnightEnd = false): bool
{
    if ($allowMidnightEnd && $value === '24:00') {
        return true;
    }
    return preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $value) === 1;
}

function orange_pickup_minutes(string $value): int
{
    [$h, $m] = array_map('intval', explode(':', $value));
    return $h * 60 + $m;
}

/**
 * Normaliza os horários vindos do painel. Formato final, um item por dia:
 *   null (fechado) | "24h" | {"open":"08:00","close":"18:00"}
 * close menor que open = atravessa a meia-noite; close "24:00" = até a meia-noite.
 */
function orange_pickup_normalize_hours(mixed $value): array
{
    if ($value === null || $value === '' || $value === []) {
        return array_fill_keys(ORANGE_PICKUP_DAYS, null);
    }
    if (is_string($value)) {
        try {
            $value = json_decode($value, true, 8, JSON_THROW_ON_ERROR);
        } catch (JsonException) {
            orange_fail(400, 'Os horários precisam vir como uma lista por dia da semana.');
        }
    }
    if (!is_array($value)) {
        orange_fail(400, 'Os horários precisam vir como uma lista por dia da semana.');
    }
    foreach (array_keys($value) as $key) {
        if (!in_array($key, ORANGE_PICKUP_DAYS, true)) {
            orange_fail(400, 'Dia da semana desconhecido nos horários: ' . $key . '.');
        }
    }
    $clean = [];
    foreach (ORANGE_PICKUP_DAYS as $day) {
        $item = $value[$day] ?? null;
        $label = ORANGE_PICKUP_DAY_LABELS[$day];
        if ($item === null || $item === false || $item === 'closed' || $item === '') {
            $clean[$day] = null;
            continue;
        }
        if ($item === '24h' || $item === true) {
            $clean[$day] = '24h';
            continue;
        }
        if (!is_array($item) || !is_string($item['open'] ?? null) || !is_string($item['close'] ?? null)) {
            orange_fail(400, "{$label}: informe abertura e fechamento, ou marque fechado ou 24h.");
        }
        $open = trim($item['open']);
        $close = trim($item['close']);
        if (!orange_pickup_valid_time($open) || !orange_pickup_valid_time($close, true)) {
            orange_fail(400, "{$label}: use o formato HH:MM (ex.: 08:00 e 18:30).");
        }
        if ($open === $close || ($open === '00:00' && $close === '24:00')) {
            orange_fail(400, "{$label}: abertura e fechamento iguais. Se funciona o dia todo, marque 24h.");
        }
        $clean[$day] = ['open' => $open, 'close' => $close];
    }
    return $clean;
}

/** Intervalo do dia em minutos a partir da meia-noite daquele dia (fim pode passar de 1440). */
function orange_pickup_interval(mixed $item): ?array
{
    if ($item === '24h') {
        return [0, 1440];
    }
    if (!is_array($item)) {
        return null;
    }
    $open = orange_pickup_minutes($item['open']);
    $close = $item['close'] === '24:00' ? 1440 : orange_pickup_minutes($item['close']);
    return [$open, $close > $open ? $close : $close + 1440];
}

function orange_pickup_day_label(mixed $item): string
{
    if ($item === '24h') {
        return '24h';
    }
    if (!is_array($item)) {
        return 'Fechado';
    }
    $close = $item['close'] === '24:00' ? '00:00' : $item['close'];
    return $item['open'] . '–' . $close;
}

function orange_pickup_clock(int $minutes): string
{
    $minutes = (($minutes % 1440) + 1440) % 1440;
    return sprintf('%02d:%02d', intdiv($minutes, 60), $minutes % 60);
}

/**
 * Situação de agora no fuso de Brasília: aberto/fechado, horário de hoje e o próximo evento
 * ("Fecha às 02:00", "Abre amanhã às 08:00"). openNow = null quando não há horário cadastrado.
 */
function orange_pickup_open_state(array $hours, ?DateTimeImmutable $now = null): array
{
    $now = ($now ?? new DateTimeImmutable('now'))->setTimezone(new DateTimeZone(ORANGE_PICKUP_TZ));
    $dayIndex = (int) $now->format('N') - 1;
    $minute = (int) $now->format('G') * 60 + (int) $now->format('i');
    $today = ORANGE_PICKUP_DAYS[$dayIndex];

    // Intervalos absolutos, em minutos contados da meia-noite de hoje: ontem (pode invadir hoje) até daqui a 7 dias.
    $intervals = [];
    for ($offset = -1; $offset <= 7; $offset++) {
        $day = ORANGE_PICKUP_DAYS[(($dayIndex + $offset) % 7 + 7) % 7];
        $interval = orange_pickup_interval($hours[$day] ?? null);
        if ($interval !== null) {
            $intervals[] = [$interval[0] + $offset * 1440, $interval[1] + $offset * 1440];
        }
    }
    $base = ['today' => $today, 'todayLabel' => orange_pickup_day_label($hours[$today] ?? null)];
    if ($intervals === []) {
        $hasAny = false;
        foreach (ORANGE_PICKUP_DAYS as $day) {
            $hasAny = $hasAny || ($hours[$day] ?? null) !== null;
        }
        return $base + ['openNow' => $hasAny ? false : null, 'nextChange' => null, 'always' => false];
    }
    $containing = static function (int $t) use ($intervals): ?array {
        foreach ($intervals as $interval) {
            if ($interval[0] <= $t && $t < $interval[1]) {
                return $interval;
            }
        }
        return null;
    };
    $current = $containing($minute);
    if ($current !== null) {
        // Emenda intervalos encadeados (ex.: 24h todos os dias, ou 18:00–00:00 seguido de 00:00–02:00).
        $end = $current[1];
        for ($guard = 0; $guard < 10 && ($next = $containing($end)) !== null; $guard++) {
            $end = $next[1];
        }
        if ($end >= 7 * 1440 + $minute) {
            return $base + ['openNow' => true, 'nextChange' => 'Aberto 24 horas', 'always' => true];
        }
        return $base + ['openNow' => true, 'nextChange' => 'Fecha ' . orange_pickup_when($end, $dayIndex, true) . 'às ' . orange_pickup_clock($end), 'always' => false];
    }
    $nextOpen = null;
    foreach ($intervals as $interval) {
        if ($interval[0] > $minute && ($nextOpen === null || $interval[0] < $nextOpen)) {
            $nextOpen = $interval[0];
        }
    }
    return $base + [
        'openNow' => false,
        'nextChange' => $nextOpen === null ? null : 'Abre ' . orange_pickup_when($nextOpen, $dayIndex) . 'às ' . orange_pickup_clock($nextOpen),
        'always' => false,
    ];
}

/** "hoje "/"amanhã "/"seg " (já com o espaço final) para um minuto absoluto contado da meia-noite de hoje. */
function orange_pickup_when(int $absolute, int $dayIndex, bool $closing = false): string
{
    $offset = intdiv($absolute, 1440);
    if ($closing) {
        // "Fecha às 02:00" já deixa claro; só cita o dia quando passa de amanhã de madrugada.
        return $offset <= 1 ? '' : ORANGE_PICKUP_DAY_SHORT[ORANGE_PICKUP_DAYS[($dayIndex + $offset) % 7]] . ' ';
    }
    if ($offset === 0) {
        return 'hoje ';
    }
    if ($offset === 1) {
        return 'amanhã ';
    }
    return ORANGE_PICKUP_DAY_SHORT[ORANGE_PICKUP_DAYS[($dayIndex + $offset) % 7]] . ' ';
}

function orange_pickup_week(array $hours): array
{
    $week = [];
    foreach (ORANGE_PICKUP_DAYS as $day) {
        $week[] = ['day' => $day, 'label' => ORANGE_PICKUP_DAY_LABELS[$day], 'hours' => orange_pickup_day_label($hours[$day] ?? null)];
    }
    return $week;
}

function orange_pickup_decode_hours(?string $stored): array
{
    if ($stored === null || $stored === '') {
        return array_fill_keys(ORANGE_PICKUP_DAYS, null);
    }
    $decoded = json_decode($stored, true);
    if (!is_array($decoded)) {
        return array_fill_keys(ORANGE_PICKUP_DAYS, null);
    }
    $clean = [];
    foreach (ORANGE_PICKUP_DAYS as $day) {
        $item = $decoded[$day] ?? null;
        $clean[$day] = $item === '24h' || (is_array($item) && isset($item['open'], $item['close'])) ? $item : null;
    }
    return $clean;
}

// ---------------------------------------------------------------------------------------------
// Estoque e disponibilidade
// ---------------------------------------------------------------------------------------------

/** "tem" / "poucas" / "esgotado"; null quando o ponto não tem máquina com estoque controlado. */
function orange_pickup_availability(array $machines): ?string
{
    if ($machines === []) {
        return null;
    }
    $stock = 0;
    $capacity = 0;
    foreach ($machines as $machine) {
        if (($machine['status'] ?? '') !== 'ONLINE') {
            continue;
        }
        $stock += max(0, (int) $machine['stock']);
        $capacity += max(0, (int) $machine['capacity']);
    }
    if ($stock <= 0 || $capacity <= 0) {
        return 'esgotado';
    }
    return ($stock / $capacity < ORANGE_MACHINE_LOW_RATIO || $stock <= 5) ? 'poucas' : 'tem';
}

function orange_pickup_availability_label(?string $availability): string
{
    return match ($availability) {
        'tem' => 'Tem Orange gelada',
        'poucas' => 'Últimas garrafas',
        'esgotado' => 'Esgotado no momento',
        default => 'Consulte no local',
    };
}

// ---------------------------------------------------------------------------------------------
// Validação
// ---------------------------------------------------------------------------------------------

function orange_pickup_https_url(string $url): bool
{
    $parts = parse_url($url);
    return is_array($parts) && strtolower($parts['scheme'] ?? '') === 'https' && !empty($parts['host'])
        && !isset($parts['user']) && !isset($parts['pass']) && preg_match('/[\s"<>]/', $url) !== 1;
}

function orange_pickup_slugify(string $value): string
{
    $map = ['á' => 'a', 'à' => 'a', 'â' => 'a', 'ã' => 'a', 'ä' => 'a', 'é' => 'e', 'ê' => 'e', 'è' => 'e', 'ë' => 'e',
        'í' => 'i', 'ì' => 'i', 'î' => 'i', 'ï' => 'i', 'ó' => 'o', 'ò' => 'o', 'ô' => 'o', 'õ' => 'o', 'ö' => 'o',
        'ú' => 'u', 'ù' => 'u', 'û' => 'u', 'ü' => 'u', 'ç' => 'c', 'ñ' => 'n'];
    $value = strtr(mb_strtolower($value, 'UTF-8'), $map);
    $value = preg_replace('/[^a-z0-9]+/', '-', $value) ?? '';
    return substr(trim($value, '-'), 0, 80);
}

function orange_pickup_number(mixed $value, string $label): ?float
{
    if ($value === null || $value === '') {
        return null;
    }
    if (is_string($value)) {
        $value = str_replace(',', '.', trim($value));
    }
    if (!is_numeric($value)) {
        orange_fail(400, "{$label} precisa ser um número.");
    }
    return (float) $value;
}

function orange_pickup_int(mixed $value, string $label, int $min, int $max): int
{
    if (is_string($value) && preg_match('/^-?\d+$/', trim($value)) === 1) {
        $value = (int) trim($value);
    }
    if (!is_int($value) || $value < $min || $value > $max) {
        orange_fail(400, "{$label} precisa ser um número inteiro entre {$min} e {$max}.");
    }
    return $value;
}

function orange_pickup_bool(mixed $value): bool
{
    return $value === true || $value === 1 || $value === '1' || $value === 'true';
}

/** Valida um ponto completo (no PATCH, o registro atual já mesclado com o que veio). Devolve [dados, avisos]. */
function orange_pickup_point_input(array $body): array
{
    $warnings = [];
    $text = static fn(string $key): string => isset($body[$key]) && is_scalar($body[$key]) ? trim((string) $body[$key]) : '';
    $len = 'orange_text_length';
    $input = [
        'name' => $text('name'),
        'kind' => strtoupper($text('kind')) ?: 'MACHINE',
        'address' => $text('address'),
        'neighborhood' => $text('neighborhood'),
        'city' => $text('city') ?: 'Brasília',
        'uf' => strtoupper($text('uf') ?: 'DF'),
        'cep' => $text('cep'),
        'notes' => isset($body['notes']) && is_string($body['notes']) ? trim(str_replace("\r\n", "\n", $body['notes'])) : '',
        'photoUrl' => $text('photoUrl'),
        'active' => array_key_exists('active', $body) ? orange_pickup_bool($body['active']) : true,
        'publicVisible' => array_key_exists('publicVisible', $body) ? orange_pickup_bool($body['publicVisible']) : true,
        'sortOrder' => array_key_exists('sortOrder', $body) && $body['sortOrder'] !== '' && $body['sortOrder'] !== null
            ? orange_pickup_int($body['sortOrder'], 'A ordem', -1000, 1000) : 0,
        'hours' => orange_pickup_normalize_hours($body['hours'] ?? null),
    ];
    if ($len($input['name']) < 2 || $len($input['name']) > 120) {
        orange_fail(400, 'O nome do ponto precisa ter entre 2 e 120 caracteres.');
    }
    if (!isset(ORANGE_PICKUP_KINDS[$input['kind']])) {
        orange_fail(400, 'Escolha um tipo válido: máquina, parceiro, loja ou campus.');
    }
    if ($len($input['address']) < 3 || $len($input['address']) > 240) {
        orange_fail(400, 'O endereço precisa ter entre 3 e 240 caracteres.');
    }
    if ($len($input['neighborhood']) < 2 || $len($input['neighborhood']) > 80) {
        orange_fail(400, 'Informe o bairro ou região (ex.: Asa Norte), com até 80 caracteres.');
    }
    if ($len($input['city']) > 80) {
        orange_fail(400, 'A cidade pode ter no máximo 80 caracteres.');
    }
    if (preg_match('/^[A-Z]{2}$/', $input['uf']) !== 1) {
        orange_fail(400, 'A UF precisa ter 2 letras (ex.: DF).');
    }
    if ($input['cep'] !== '') {
        $digits = preg_replace('/\D/', '', $input['cep']) ?? '';
        if (strlen($digits) !== 8) {
            orange_fail(400, 'O CEP precisa ter 8 números (ex.: 70000-000).');
        }
        $input['cep'] = substr($digits, 0, 5) . '-' . substr($digits, 5);
    }
    if ($len($input['notes']) > 1000) {
        orange_fail(400, 'As observações podem ter no máximo 1000 caracteres.');
    }
    if ($input['photoUrl'] !== '' && (strlen($input['photoUrl']) > 500 || !orange_pickup_https_url($input['photoUrl']))) {
        orange_fail(400, 'O link da foto precisa começar com https://.');
    }

    $lat = orange_pickup_number($body['lat'] ?? null, 'A latitude');
    $lng = orange_pickup_number($body['lng'] ?? null, 'A longitude');
    if (($lat === null) !== ($lng === null)) {
        orange_fail(400, 'Preencha latitude e longitude juntas, ou deixe as duas vazias.');
    }
    if ($lat !== null && ($lat < -90 || $lat > 90 || $lng < -180 || $lng > 180)) {
        orange_fail(400, 'Coordenadas inválidas. Copie do Google Maps no formato -15.7801, -47.9292.');
    }
    if ($lat !== null) {
        $box = ORANGE_PICKUP_DF_BOX;
        if ($lat < $box['latMin'] || $lat > $box['latMax'] || $lng < $box['lngMin'] || $lng > $box['lngMax']) {
            $warnings[] = 'As coordenadas ficam fora do Distrito Federal. Confira se latitude e longitude não estão trocadas.';
        }
        $lat = round($lat, 6);
        $lng = round($lng, 6);
    }
    $input['lat'] = $lat;
    $input['lng'] = $lng;

    $slug = $text('slug');
    $input['slug'] = $slug === '' ? '' : orange_pickup_slugify($slug);
    if ($slug !== '' && (strlen($input['slug']) < 2 || $input['slug'] !== $slug)) {
        orange_fail(400, 'O identificador (slug) usa só letras minúsculas, números e hífen. Sugestão: ' . (orange_pickup_slugify($slug) ?: 'ponto-asa-norte') . '.');
    }
    if (!array_filter($input['hours'])) {
        $warnings[] = 'Nenhum horário cadastrado: o site vai mostrar o ponto sem "aberto agora".';
    }
    return [$input, $warnings];
}

function orange_machine_input(array $body, ?array $current = null): array
{
    $merged = $current === null ? $body : array_merge($current, $body);
    $text = static fn(string $key): string => isset($merged[$key]) && is_scalar($merged[$key]) ? trim((string) $merged[$key]) : '';
    $warnings = [];
    $input = [
        'label' => $text('label'),
        'serial' => $text('serial'),
        'capacity' => orange_pickup_int($merged['capacity'] ?? null, 'A capacidade', 1, 2000),
        'stock' => orange_pickup_int($merged['stock'] ?? 0, 'O estoque', 0, 2000),
        'status' => strtoupper($text('status') ?: 'ONLINE'),
        'notes' => isset($merged['notes']) && is_string($merged['notes']) ? trim(str_replace("\r\n", "\n", $merged['notes'])) : '',
        'temperatureC' => orange_pickup_number($merged['temperatureC'] ?? null, 'A temperatura'),
    ];
    if (orange_text_length($input['label']) < 1 || orange_text_length($input['label']) > 80) {
        orange_fail(400, 'Dê um nome curto para a máquina (ex.: Geladeira 1), com até 80 caracteres.');
    }
    if (orange_text_length($input['serial']) > 80) {
        orange_fail(400, 'O número de série pode ter no máximo 80 caracteres.');
    }
    if ($input['stock'] > $input['capacity']) {
        orange_fail(400, "O estoque ({$input['stock']}) não pode passar da capacidade ({$input['capacity']}).");
    }
    if (!isset(ORANGE_MACHINE_STATUSES[$input['status']])) {
        orange_fail(400, 'Status inválido. Use online, offline ou em manutenção.');
    }
    if (orange_text_length($input['notes']) > 1000) {
        orange_fail(400, 'As observações podem ter no máximo 1000 caracteres.');
    }
    if ($input['temperatureC'] !== null) {
        if ($input['temperatureC'] < -30 || $input['temperatureC'] > 60) {
            orange_fail(400, 'A temperatura precisa ficar entre -30 °C e 60 °C.');
        }
        $input['temperatureC'] = round($input['temperatureC'], 1);
        if ($input['temperatureC'] > ORANGE_MACHINE_WARM_C) {
            $warnings[] = 'Temperatura acima de ' . (int) ORANGE_MACHINE_WARM_C . ' °C: confira a refrigeração.';
        }
    }
    return [$input, $warnings];
}

// ---------------------------------------------------------------------------------------------
// Banco
// ---------------------------------------------------------------------------------------------

/** Quantos pedidos apontam para o ponto. 0 quando a tabela/coluna de pedidos ainda não existe. */
function orange_pickup_order_count(PDO $db, string $pointId): int
{
    try {
        $statement = $db->prepare('SELECT COUNT(*) FROM orders WHERE pickupPointId = ?');
        $statement->execute([$pointId]);
        return (int) $statement->fetchColumn();
    } catch (PDOException $error) {
        $state = (string) ($error->errorInfo[0] ?? $error->getCode());
        $message = strtolower($error->getMessage());
        // 42S02 = tabela não existe, 42S22 = coluna não existe (MySQL/MariaDB); "no such" = SQLite.
        if (in_array($state, ['42S02', '42S22'], true) || str_contains($message, 'no such table') || str_contains($message, 'no such column')) {
            return 0;
        }
        throw $error;
    }
}

function orange_pickup_find(PDO $db, string $id): array
{
    $statement = $db->prepare('SELECT * FROM pickup_points WHERE id = ?');
    $statement->execute([$id]);
    $row = $statement->fetch();
    if (!$row) {
        orange_fail(404, 'Ponto de retirada não encontrado.');
    }
    return $row;
}

function orange_machine_find(PDO $db, string $id, bool $lock = false): array
{
    $statement = $db->prepare('SELECT * FROM machines WHERE id = ?' . ($lock ? ' FOR UPDATE' : ''));
    $statement->execute([$id]);
    $row = $statement->fetch();
    if (!$row) {
        orange_fail(404, 'Máquina não encontrada.');
    }
    return $row;
}

function orange_pickup_unique_slug(PDO $db, string $wanted, string $name, ?string $exceptId): string
{
    $exists = static function (string $slug) use ($db, $exceptId): bool {
        $statement = $db->prepare('SELECT id FROM pickup_points WHERE slug = ?');
        $statement->execute([$slug]);
        $id = $statement->fetchColumn();
        return $id !== false && $id !== $exceptId;
    };
    if ($wanted !== '') {
        if ($exists($wanted)) {
            orange_fail(409, "Já existe um ponto com o identificador \"{$wanted}\". Escolha outro.");
        }
        return $wanted;
    }
    $base = orange_pickup_slugify($name) ?: 'ponto';
    $base = substr($base, 0, 72);
    $slug = $base;
    for ($n = 2; $exists($slug); $n++) {
        $slug = $base . '-' . $n;
    }
    return $slug;
}

/** Dois painéis salvando o mesmo slug ao mesmo tempo: a chave única do banco vira 409 em vez de erro 500. */
function orange_pickup_guard_duplicate(callable $write, string $slug): void
{
    try {
        $write();
    } catch (PDOException $error) {
        if ((string) ($error->errorInfo[0] ?? $error->getCode()) === '23000' && stripos($error->getMessage(), 'slug') !== false) {
            orange_fail(409, "Já existe um ponto com o identificador \"{$slug}\". Escolha outro.");
        }
        throw $error;
    }
}

function orange_machine_payload(array $row): array
{
    $capacity = (int) $row['capacity'];
    $stock = (int) $row['stock'];
    return [
        'id' => $row['id'],
        'pickupPointId' => $row['pickupPointId'],
        'label' => $row['label'],
        'serial' => $row['serial'] ?: null,
        'capacity' => $capacity,
        'stock' => $stock,
        'stockRatio' => $capacity > 0 ? round($stock / $capacity, 3) : 0,
        'low' => $capacity > 0 && $stock / $capacity < ORANGE_MACHINE_LOW_RATIO,
        'temperatureC' => $row['temperatureC'] !== null ? (float) $row['temperatureC'] : null,
        'status' => $row['status'],
        'lastSeenAt' => orange_iso_date($row['lastSeenAt'] ?? null),
        'lastRestockAt' => orange_iso_date($row['lastRestockAt'] ?? null),
        'notes' => $row['notes'] ?: '',
        'createdAt' => orange_iso_date($row['createdAt'] ?? null),
        'updatedAt' => orange_iso_date($row['updatedAt'] ?? null),
    ];
}

function orange_pickup_maps_url(?float $lat, ?float $lng, string $address): string
{
    $query = $lat !== null && $lng !== null
        ? rtrim(rtrim(sprintf('%.6F', $lat), '0'), '.') . ',' . rtrim(rtrim(sprintf('%.6F', $lng), '0'), '.')
        : $address;
    return 'https://www.google.com/maps/search/?api=1&query=' . rawurlencode($query);
}

function orange_pickup_payload(array $row, array $machines, ?DateTimeImmutable $now = null): array
{
    $hours = orange_pickup_decode_hours($row['hours'] ?? null);
    $lat = $row['lat'] !== null ? (float) $row['lat'] : null;
    $lng = $row['lng'] !== null ? (float) $row['lng'] : null;
    $state = orange_pickup_open_state($hours, $now);
    $availability = orange_pickup_availability($machines);
    $fullAddress = trim($row['address'] . ', ' . $row['neighborhood'] . ', ' . $row['city'] . ' - ' . $row['uf'], ', ');
    return [
        'id' => $row['id'],
        'slug' => $row['slug'],
        'name' => $row['name'],
        'kind' => $row['kind'],
        'kindLabel' => ORANGE_PICKUP_KINDS[$row['kind']] ?? $row['kind'],
        'address' => $row['address'],
        'neighborhood' => $row['neighborhood'],
        'city' => $row['city'],
        'uf' => $row['uf'],
        'cep' => $row['cep'] ?: null,
        'lat' => $lat,
        'lng' => $lng,
        'mapsUrl' => orange_pickup_maps_url($lat, $lng, $fullAddress),
        'photoUrl' => $row['photoUrl'] ?: null,
        'hours' => $hours,
        'week' => orange_pickup_week($hours),
        'todayHours' => $state['todayLabel'],
        'openNow' => $state['openNow'],
        'nextChange' => $state['nextChange'],
        'availability' => $availability,
        'availabilityLabel' => orange_pickup_availability_label($availability),
        'notes' => $row['notes'] ?: '',
        'active' => (bool) $row['active'],
        'publicVisible' => (bool) $row['publicVisible'],
        'sortOrder' => (int) $row['sortOrder'],
        'createdAt' => orange_iso_date($row['createdAt'] ?? null),
        'updatedAt' => orange_iso_date($row['updatedAt'] ?? null),
    ];
}

/** O que o site e o bot recebem: nada de estoque exato, observações internas ou flags do painel. */
function orange_pickup_public_payload(array $full): array
{
    $keys = ['slug', 'name', 'kind', 'kindLabel', 'address', 'neighborhood', 'city', 'uf', 'cep', 'lat', 'lng', 'mapsUrl',
        'photoUrl', 'todayHours', 'week', 'openNow', 'nextChange', 'availability', 'availabilityLabel'];
    return array_intersect_key($full, array_flip($keys));
}

/** Pontos com as máquinas já agrupadas, na ordem do painel/site. */
function orange_pickup_load(PDO $db, bool $publicOnly): array
{
    $points = $db->query(
        'SELECT * FROM pickup_points' . ($publicOnly ? ' WHERE active = 1 AND publicVisible = 1' : '')
        . ' ORDER BY sortOrder ASC, name ASC',
    )->fetchAll();
    $byPoint = [];
    if ($points !== []) {
        $placeholders = implode(',', array_fill(0, count($points), '?'));
        $statement = $db->prepare("SELECT * FROM machines WHERE pickupPointId IN ({$placeholders}) ORDER BY label ASC, createdAt ASC");
        $statement->execute(array_column($points, 'id'));
        foreach ($statement->fetchAll() as $machine) {
            $byPoint[$machine['pickupPointId']][] = $machine;
        }
    }
    return [$points, $byPoint];
}

function orange_pickup_admin_listing(PDO $db): array
{
    [$points, $byPoint] = orange_pickup_load($db, false);
    $now = new DateTimeImmutable('now');
    $result = [];
    $alerts = [];
    foreach ($points as $row) {
        $machines = $byPoint[$row['id']] ?? [];
        $payload = orange_pickup_payload($row, $machines, $now);
        $payload['machines'] = array_map('orange_machine_payload', $machines);
        $payload['stockTotal'] = array_sum(array_map(static fn(array $m): int => (int) $m['stock'], $machines));
        $payload['capacityTotal'] = array_sum(array_map(static fn(array $m): int => (int) $m['capacity'], $machines));
        $result[] = $payload;
        if (!$payload['active']) {
            continue;
        }
        foreach ($payload['machines'] as $machine) {
            $where = $machine['label'] . ' · ' . $payload['name'];
            if ($machine['status'] === 'OFFLINE') {
                $alerts[] = ['machineId' => $machine['id'], 'pointId' => $payload['id'], 'kind' => 'offline', 'message' => "{$where} está offline."];
            } elseif ($machine['status'] === 'MAINTENANCE') {
                $alerts[] = ['machineId' => $machine['id'], 'pointId' => $payload['id'], 'kind' => 'maintenance', 'message' => "{$where} está em manutenção."];
            }
            if ($machine['low']) {
                $alerts[] = ['machineId' => $machine['id'], 'pointId' => $payload['id'], 'kind' => 'low',
                    'message' => "{$where} com estoque baixo: {$machine['stock']} de {$machine['capacity']}."];
            }
            if ($machine['temperatureC'] !== null && $machine['temperatureC'] > ORANGE_MACHINE_WARM_C && $machine['status'] === 'ONLINE') {
                $alerts[] = ['machineId' => $machine['id'], 'pointId' => $payload['id'], 'kind' => 'warm',
                    'message' => "{$where} a " . number_format($machine['temperatureC'], 1, ',', '') . ' °C.'];
            }
        }
    }
    return ['points' => $result, 'alerts' => $alerts, 'timezone' => ORANGE_PICKUP_TZ, 'dfBox' => ORANGE_PICKUP_DF_BOX];
}

function orange_pickup_point_with_machines(PDO $db, string $id): array
{
    $row = orange_pickup_find($db, $id);
    $statement = $db->prepare('SELECT * FROM machines WHERE pickupPointId = ? ORDER BY label ASC, createdAt ASC');
    $statement->execute([$id]);
    $machines = $statement->fetchAll();
    $payload = orange_pickup_payload($row, $machines);
    $payload['machines'] = array_map('orange_machine_payload', $machines);
    $payload['stockTotal'] = array_sum(array_column($payload['machines'], 'stock'));
    $payload['capacityTotal'] = array_sum(array_column($payload['machines'], 'capacity'));
    return $payload;
}

/** Converte o registro do banco no formato de entrada, para mesclar com o PATCH e validar tudo junto. */
function orange_pickup_row_as_input(array $row): array
{
    return [
        'name' => $row['name'], 'kind' => $row['kind'], 'address' => $row['address'], 'neighborhood' => $row['neighborhood'],
        'city' => $row['city'], 'uf' => $row['uf'], 'cep' => $row['cep'] ?? '', 'notes' => $row['notes'] ?? '',
        'photoUrl' => $row['photoUrl'] ?? '', 'active' => (bool) $row['active'], 'publicVisible' => (bool) $row['publicVisible'],
        'sortOrder' => (int) $row['sortOrder'], 'hours' => orange_pickup_decode_hours($row['hours'] ?? null),
        'lat' => $row['lat'], 'lng' => $row['lng'], 'slug' => $row['slug'],
    ];
}

/** Campos que de fato mudaram (comparação frouxa: o banco devolve número como texto). Só nomes, sem valores. */
function orange_pickup_changed_keys(array $before, array $after): array
{
    $changed = [];
    foreach ($after as $key => $value) {
        if (!array_key_exists($key, $before)) {
            continue;
        }
        $old = $before[$key];
        if (is_array($value) || is_array($old)) {
            $same = json_encode($value) === json_encode($old);
        } elseif (is_bool($value) || is_bool($old)) {
            $same = (bool) $value === (bool) $old;
        } elseif (is_numeric($value) && is_numeric($old)) {
            $same = (float) $value === (float) $old;
        } else {
            $same = (string) ($value ?? '') === (string) ($old ?? '');
        }
        if (!$same) {
            $changed[] = $key;
        }
    }
    return $changed;
}

function orange_pickup_public_json(array $payload): never
{
    http_response_code(200);
    header('Content-Type: application/json; charset=utf-8');
    // Lista pública: cache curto para o site e o bot; disponibilidade muda pouco em 1 minuto.
    header('Cache-Control: public, max-age=60');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    exit;
}

// ---------------------------------------------------------------------------------------------
// Rotas
// ---------------------------------------------------------------------------------------------

function orange_pickup_route(string $method, string $path): bool
{
    if ($path === '/api/pickup-points') {
        if ($method !== 'GET') {
            orange_fail(405, 'Use GET para consultar os pontos de retirada.');
        }
        [$points, $byPoint] = orange_pickup_load(orange_db(), true);
        $now = new DateTimeImmutable('now');
        $list = [];
        foreach ($points as $row) {
            $list[] = orange_pickup_public_payload(orange_pickup_payload($row, $byPoint[$row['id']] ?? [], $now));
        }
        orange_pickup_public_json([
            'points' => $list,
            'timezone' => ORANGE_PICKUP_TZ,
            'generatedAt' => $now->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s\Z'),
        ]);
    }

    $isPoints = $path === '/api/admin/pickup-points' || str_starts_with($path, '/api/admin/pickup-points/');
    $isMachines = str_starts_with($path, '/api/admin/machines/');
    if (!$isPoints && !$isMachines) {
        return false;
    }
    $admin = orange_require_permission('pickup.manage');
    $db = orange_db();

    if ($path === '/api/admin/pickup-points') {
        if ($method === 'GET') {
            orange_json(200, orange_pickup_admin_listing($db));
        }
        if ($method === 'POST') {
            [$input, $warnings] = orange_pickup_point_input(orange_body());
            $id = orange_uuid();
            $slug = orange_pickup_unique_slug($db, $input['slug'], $input['name'], null);
            $now = orange_now();
            orange_pickup_guard_duplicate(static fn() => $db->prepare(
                'INSERT INTO pickup_points (id, slug, name, kind, address, neighborhood, city, uf, cep, lat, lng, hours, notes, photoUrl, active, publicVisible, sortOrder, createdAt, updatedAt)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            )->execute([
                $id, $slug, $input['name'], $input['kind'], $input['address'], $input['neighborhood'], $input['city'], $input['uf'],
                $input['cep'] ?: null, $input['lat'], $input['lng'], json_encode($input['hours'], JSON_UNESCAPED_UNICODE),
                $input['notes'] ?: null, $input['photoUrl'] ?: null, $input['active'] ? 1 : 0, $input['publicVisible'] ? 1 : 0,
                $input['sortOrder'], $now, $now,
            ]), $slug);
            orange_audit($admin, 'pickup.create', 'pickup_point', $id, ['nome' => $input['name'], 'slug' => $slug, 'tipo' => $input['kind']]);
            orange_json(201, ['point' => orange_pickup_point_with_machines($db, $id), 'warnings' => $warnings]);
        }
        orange_fail(405, 'Método não permitido.');
    }

    if (preg_match('#^/api/admin/pickup-points/([^/]+)(/machines)?$#', $path, $match) === 1) {
        $pointId = $match[1];
        if (!orange_valid_uuid($pointId)) {
            orange_fail(404, 'Ponto de retirada não encontrado.');
        }
        $row = orange_pickup_find($db, $pointId);

        if (($match[2] ?? '') === '/machines') {
            if ($method !== 'POST') {
                orange_fail(405, 'Método não permitido.');
            }
            [$input, $warnings] = orange_machine_input(orange_body());
            $id = orange_uuid();
            $now = orange_now();
            $db->prepare(
                'INSERT INTO machines (id, pickupPointId, label, serial, capacity, stock, temperatureC, status, lastSeenAt, lastRestockAt, notes, createdAt, updatedAt)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)',
            )->execute([
                $id, $pointId, $input['label'], $input['serial'] ?: null, $input['capacity'], $input['stock'],
                $input['temperatureC'], $input['status'], $input['temperatureC'] !== null ? $now : null,
                $input['notes'] ?: null, $now, $now,
            ]);
            orange_audit($admin, 'machine.create', 'machine', $id, ['ponto' => $row['name'], 'nome' => $input['label'], 'capacidade' => $input['capacity']]);
            orange_json(201, ['machine' => orange_machine_payload(orange_machine_find($db, $id)), 'warnings' => $warnings]);
        }

        if ($method === 'GET') {
            orange_json(200, ['point' => orange_pickup_point_with_machines($db, $pointId)]);
        }
        if ($method === 'PATCH') {
            $body = orange_body();
            $current = orange_pickup_row_as_input($row);
            if (array_key_exists('slug', $body) && (!is_string($body['slug']) || trim($body['slug']) === '')) {
                orange_fail(400, 'O identificador (slug) não pode ficar vazio.');
            }
            [$input, $warnings] = orange_pickup_point_input(array_merge($current, $body));
            $slug = $input['slug'] === $row['slug'] ? $row['slug'] : orange_pickup_unique_slug($db, $input['slug'], $input['name'], $pointId);
            orange_pickup_guard_duplicate(static fn() => $db->prepare(
                'UPDATE pickup_points SET slug = ?, name = ?, kind = ?, address = ?, neighborhood = ?, city = ?, uf = ?, cep = ?, lat = ?, lng = ?,
                 hours = ?, notes = ?, photoUrl = ?, active = ?, publicVisible = ?, sortOrder = ?, updatedAt = ? WHERE id = ?',
            )->execute([
                $slug, $input['name'], $input['kind'], $input['address'], $input['neighborhood'], $input['city'], $input['uf'],
                $input['cep'] ?: null, $input['lat'], $input['lng'], json_encode($input['hours'], JSON_UNESCAPED_UNICODE),
                $input['notes'] ?: null, $input['photoUrl'] ?: null, $input['active'] ? 1 : 0, $input['publicVisible'] ? 1 : 0,
                $input['sortOrder'], orange_now(), $pointId,
            ]), $slug);
            $changed = orange_pickup_changed_keys($current, array_merge($input, ['slug' => $slug]));
            orange_audit($admin, 'pickup.update', 'pickup_point', $pointId, ['nome' => $input['name'], 'campos' => $changed]);
            orange_json(200, ['point' => orange_pickup_point_with_machines($db, $pointId), 'warnings' => $warnings]);
        }
        if ($method === 'DELETE') {
            $orders = orange_pickup_order_count($db, $pointId);
            if ($orders > 0) {
                $db->prepare('UPDATE pickup_points SET active = 0, publicVisible = 0, updatedAt = ? WHERE id = ?')->execute([orange_now(), $pointId]);
                orange_audit($admin, 'pickup.deactivate', 'pickup_point', $pointId, ['nome' => $row['name'], 'pedidos' => $orders]);
                orange_json(200, [
                    'deleted' => false, 'deactivated' => true, 'orders' => $orders,
                    'message' => "Este ponto tem {$orders} " . ($orders === 1 ? 'pedido' : 'pedidos') . ' ligado(s), então foi desativado e saiu do site em vez de ser apagado.',
                ]);
            }
            $db->prepare('DELETE FROM pickup_points WHERE id = ?')->execute([$pointId]);
            orange_audit($admin, 'pickup.delete', 'pickup_point', $pointId, ['nome' => $row['name'], 'slug' => $row['slug']]);
            orange_json(200, ['deleted' => true, 'deactivated' => false, 'orders' => 0, 'message' => 'Ponto apagado.']);
        }
        orange_fail(405, 'Método não permitido.');
    }

    if (preg_match('#^/api/admin/machines/([^/]+)(/restock)?$#', $path, $match) === 1) {
        $machineId = $match[1];
        if (!orange_valid_uuid($machineId)) {
            orange_fail(404, 'Máquina não encontrada.');
        }

        if (($match[2] ?? '') === '/restock') {
            if ($method !== 'POST') {
                orange_fail(405, 'Método não permitido.');
            }
            $body = orange_body();
            $quantity = orange_pickup_int($body['quantity'] ?? null, 'A quantidade', 1, 2000);
            $db->beginTransaction();
            try {
                $machine = orange_machine_find($db, $machineId, true);
                $free = max(0, (int) $machine['capacity'] - (int) $machine['stock']);
                if ($free === 0) {
                    orange_fail(409, 'Esta máquina já está cheia (' . $machine['stock'] . ' de ' . $machine['capacity'] . ').');
                }
                $added = min($quantity, $free);
                $now = orange_now();
                $db->prepare('UPDATE machines SET stock = stock + ?, lastRestockAt = ?, updatedAt = ? WHERE id = ?')
                    ->execute([$added, $now, $now, $machineId]);
                $db->prepare('INSERT INTO machine_restocks (id, machineId, quantity, actorEmail, createdAt) VALUES (?, ?, ?, ?, ?)')
                    ->execute([orange_uuid(), $machineId, $added, $admin['email'] ?? null, $now]);
                $db->commit();
            } catch (Throwable $error) {
                if ($db->inTransaction()) {
                    $db->rollBack();
                }
                throw $error;
            }
            orange_audit($admin, 'machine.restock', 'machine', $machineId, ['pedido' => $quantity, 'somado' => $added]);
            $updated = orange_machine_payload(orange_machine_find($db, $machineId));
            orange_json(200, [
                'machine' => $updated, 'added' => $added, 'capped' => $added < $quantity,
                'message' => $added < $quantity
                    ? "Entraram {$added} garrafas (a máquina encheu: {$updated['stock']} de {$updated['capacity']})."
                    : "Reabastecida com {$added} garrafas: agora {$updated['stock']} de {$updated['capacity']}.",
            ]);
        }

        $machine = orange_machine_find($db, $machineId);
        if ($method === 'PATCH') {
            $body = orange_body();
            $current = [
                'label' => $machine['label'], 'serial' => $machine['serial'] ?? '', 'capacity' => (int) $machine['capacity'],
                'stock' => (int) $machine['stock'], 'status' => $machine['status'], 'notes' => $machine['notes'] ?? '',
                'temperatureC' => $machine['temperatureC'],
            ];
            [$input, $warnings] = orange_machine_input($body, $current);
            $pointId = $machine['pickupPointId'];
            if (isset($body['pickupPointId']) && $body['pickupPointId'] !== $pointId) {
                if (!is_string($body['pickupPointId']) || !orange_valid_uuid($body['pickupPointId'])) {
                    orange_fail(400, 'Escolha um ponto de retirada válido.');
                }
                $pointId = orange_pickup_find($db, $body['pickupPointId'])['id'];
            }
            $now = orange_now();
            // Status trocado ou temperatura informada contam como "visto agora".
            $seen = $input['status'] !== $machine['status'] || (array_key_exists('temperatureC', $body) && $input['temperatureC'] !== null)
                ? $now : $machine['lastSeenAt'];
            $db->prepare(
                'UPDATE machines SET pickupPointId = ?, label = ?, serial = ?, capacity = ?, stock = ?, temperatureC = ?, status = ?,
                 lastSeenAt = ?, notes = ?, updatedAt = ? WHERE id = ?',
            )->execute([
                $pointId, $input['label'], $input['serial'] ?: null, $input['capacity'], $input['stock'], $input['temperatureC'],
                $input['status'], $seen, $input['notes'] ?: null, $now, $machineId,
            ]);
            $changed = orange_pickup_changed_keys($current, $input);
            if ($pointId !== $machine['pickupPointId']) {
                $changed[] = 'pickupPointId';
            }
            $details = ['nome' => $input['label'], 'campos' => $changed];
            if ($input['status'] !== $machine['status']) {
                $details['status'] = [$machine['status'], $input['status']];
            }
            orange_audit($admin, 'machine.update', 'machine', $machineId, $details);
            orange_json(200, ['machine' => orange_machine_payload(orange_machine_find($db, $machineId)), 'warnings' => $warnings]);
        }
        if ($method === 'DELETE') {
            $db->prepare('DELETE FROM machines WHERE id = ?')->execute([$machineId]);
            orange_audit($admin, 'machine.delete', 'machine', $machineId, ['nome' => $machine['label'], 'ponto' => $machine['pickupPointId']]);
            orange_json(200, ['deleted' => true]);
        }
        orange_fail(405, 'Método não permitido.');
    }

    orange_fail(404, 'Rota não encontrada.');
}
