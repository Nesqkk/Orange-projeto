<?php

declare(strict_types=1);

// Cupons de desconto.
// Painel (permissão coupons.manage, toda alteração vai para a auditoria):
//   GET    /api/admin/coupons                       lista (q, status=all|active|inactive|expired, kind=all|manual|welcome, page)
//   POST   /api/admin/coupons                       cria (code opcional: sem ele a API gera um)
//   PATCH  /api/admin/coupons/{id}                  edita só os campos enviados (código só muda se nunca foi usado)
//   DELETE /api/admin/coupons/{id}                  desativa (não apaga: os usos continuam no histórico)
//   GET    /api/admin/coupons/{id}/uses             quem usou, quando e em qual pedido
//   GET    /api/admin/coupons/welcome-batch         quantos clientes confirmados ainda não têm o cupom de boas-vindas
//   POST   /api/admin/coupons/welcome-batch         {validDays}: gera um código único de 10% para cada um deles
// Público (sem login):
//   POST   /api/coupons/validate                    {code}: diz se o código vale agora (limite de tentativas por IP)
// Pedidos (src/orders.php) chamam orange_coupon_redeem(...) quando o pagamento é confirmado.
// Cupom com limite de usos: até o pagamento confirmar, cada pedido aguardando pagamento segura um uso por
// ORANGE_PRODUCT_RESERVE_MINUTES (src/products.php, orange_coupon_open_holds + orange_coupon_checkout_problem).
// Pedido pago depois dessa janela que passe do limite continua pago e ganha um aviso nas observações do pedido.

const ORANGE_COUPON_TZ = 'America/Sao_Paulo';
const ORANGE_COUPON_WELCOME_BATCH = 'boas-vindas-10';
const ORANGE_COUPON_WELCOME_PERCENT = 10;
const ORANGE_COUPON_WELCOME_PREFIX = 'BV10-';
// Gera no máximo isto por clique; o painel mostra quantos faltam e é só clicar de novo.
const ORANGE_COUPON_WELCOME_MAX_PER_CALL = 2000;
// Sem 0/O, 1/I/L: o cliente digita o código sem confundir letra com número.
const ORANGE_COUPON_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// ---------------------------------------------------------------------------------------------
// Ajudantes
// ---------------------------------------------------------------------------------------------

function orange_coupon_random(int $length): string
{
    $out = '';
    $max = strlen(ORANGE_COUPON_ALPHABET) - 1;
    for ($i = 0; $i < $length; $i++) {
        $out .= ORANGE_COUPON_ALPHABET[random_int(0, $max)];
    }
    return $out;
}

function orange_coupon_normalize_code(string $code): string
{
    return strtoupper(trim($code));
}

function orange_coupon_valid_code(string $code): bool
{
    return preg_match('/^[A-Z0-9][A-Z0-9-]{2,39}$/', $code) === 1;
}

function orange_coupon_code_exists(PDO $db, string $code, ?string $exceptId = null): bool
{
    $statement = $db->prepare('SELECT id FROM coupons WHERE code = ? LIMIT 1');
    $statement->execute([$code]);
    $id = $statement->fetchColumn();
    return is_string($id) && $id !== $exceptId;
}

function orange_coupon_unique_code(PDO $db, string $prefix, int $length = 6): string
{
    for ($attempt = 0; $attempt < 12; $attempt++) {
        $code = $prefix . orange_coupon_random($length);
        if (!orange_coupon_code_exists($db, $code)) {
            return $code;
        }
    }
    throw new RuntimeException('Não foi possível gerar um código de cupom único.');
}

function orange_coupon_is_duplicate(PDOException $error): bool
{
    return (string) ($error->errorInfo[0] ?? $error->getCode()) === '23000';
}

/** "AAAA-MM-DD" no fuso de Brasília -> data UTC do banco (início ou fim do dia). */
function orange_coupon_date(mixed $value, string $label, bool $endOfDay): ?string
{
    if ($value === null || $value === '') {
        return null;
    }
    if (!is_string($value) || preg_match('/^\d{4}-\d{2}-\d{2}$/', trim($value)) !== 1) {
        orange_fail(400, "{$label}: use uma data no formato AAAA-MM-DD.");
    }
    $date = DateTimeImmutable::createFromFormat('!Y-m-d', trim($value), new DateTimeZone(ORANGE_COUPON_TZ));
    if ($date === false || $date->format('Y-m-d') !== trim($value)) {
        orange_fail(400, "{$label}: data inválida.");
    }
    if ($endOfDay) {
        $date = $date->setTime(23, 59, 59, 999000);
    }
    return $date->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s.v');
}

/** Data do banco (UTC) -> "AAAA-MM-DD" no fuso de Brasília, para preencher o formulário. */
function orange_coupon_local_date(?string $value): ?string
{
    if ($value === null || $value === '') {
        return null;
    }
    return (new DateTimeImmutable($value, new DateTimeZone('UTC')))
        ->setTimezone(new DateTimeZone(ORANGE_COUPON_TZ))
        ->format('Y-m-d');
}

function orange_coupon_br_date(?string $value): string
{
    $local = orange_coupon_local_date($value);
    return $local === null ? '' : implode('/', array_reverse(explode('-', $local)));
}

/** Situação do cupom agora: ACTIVE, INACTIVE, SCHEDULED, EXPIRED ou EXHAUSTED. */
function orange_coupon_state(array $row, int $used): string
{
    if ((int) $row['active'] !== 1) {
        return 'INACTIVE';
    }
    $now = time();
    if (!empty($row['validUntil']) && orange_timestamp((string) $row['validUntil']) < $now) {
        return 'EXPIRED';
    }
    if (!empty($row['validFrom']) && orange_timestamp((string) $row['validFrom']) > $now) {
        return 'SCHEDULED';
    }
    if ($row['maxUses'] !== null && $used >= (int) $row['maxUses']) {
        return 'EXHAUSTED';
    }
    return 'ACTIVE';
}

/** Motivo para o código NÃO valer agora, ou null se vale. $viewerId = cliente logado (ou null). */
function orange_coupon_problem(array $row, int $used, ?string $viewerId): ?string
{
    switch (orange_coupon_state($row, $used)) {
        case 'INACTIVE':
            return 'Este cupom foi desativado.';
        case 'EXPIRED':
            return 'Este cupom expirou em ' . orange_coupon_br_date((string) $row['validUntil']) . '.';
        case 'SCHEDULED':
            return 'Este cupom só vale a partir de ' . orange_coupon_br_date((string) $row['validFrom']) . '.';
        case 'EXHAUSTED':
            return 'Este cupom já atingiu o limite de usos.';
    }
    if (!empty($row['userId'])) {
        if ($viewerId === null) {
            return 'Este cupom é pessoal. Entre na conta que recebeu o cupom para usar.';
        }
        if (!hash_equals((string) $row['userId'], $viewerId)) {
            return 'Este cupom pertence a outra conta.';
        }
    }
    return null;
}

function orange_coupon_used(PDO $db, string $couponId): int
{
    $statement = $db->prepare('SELECT COUNT(*) FROM coupon_redemptions WHERE couponId = ?');
    $statement->execute([$couponId]);
    return (int) $statement->fetchColumn();
}

/**
 * Motivo para o código NÃO valer na hora de comprar, ou null se vale.
 * $used = usos já pagos. $held = pedidos aguardando pagamento que seguram um uso (ainda sem uso registrado) e
 * $heldMine = quantos desses são do próprio cliente. Cupom sem limite de usos ignora os pedidos em aberto.
 */
function orange_coupon_checkout_problem(array $row, int $used, int $held, int $heldMine, ?string $viewerId, int $holdMinutes): ?string
{
    $base = orange_coupon_problem($row, $used, $viewerId);
    if ($base !== null) {
        return $base; // não vale nem sem contar os pedidos em aberto
    }
    $held = $row['maxUses'] === null ? 0 : max(0, $held);
    if ($held === 0 || orange_coupon_problem($row, $used + $held, $viewerId) === null) {
        return null;
    }
    // O limite só estoura por causa de pedidos aguardando pagamento: se eles não forem pagos, o uso volta.
    return $heldMine > 0
        ? 'Você já tem um pedido em aberto com este cupom. Conclua o pagamento dele em Meus pedidos ou tente de novo em ' . $holdMinutes . ' minutos.'
        : 'Os usos que restam deste cupom estão reservados por pedidos aguardando pagamento. Tente de novo em ' . $holdMinutes . ' minutos.';
}

/**
 * Depois de registrar um uso: [código, usos, limite] se o cupom passou do limite de usos, senão null.
 * Pagamento já feito não se recusa; quem chama deixa o aviso para a equipe.
 */
function orange_coupon_overuse(PDO $db, string $couponId): ?array
{
    $statement = $db->prepare('SELECT code, maxUses FROM coupons WHERE id = ? LIMIT 1');
    $statement->execute([$couponId]);
    $row = $statement->fetch();
    if (!$row || $row['maxUses'] === null) {
        return null;
    }
    $used = orange_coupon_used($db, $couponId);
    return $used > (int) $row['maxUses'] ? ['code' => (string) $row['code'], 'used' => $used, 'max' => (int) $row['maxUses']] : null;
}

function orange_coupon_payload(array $row): array
{
    $used = (int) ($row['usedCount'] ?? 0);
    return [
        'id' => $row['id'],
        'code' => $row['code'],
        'description' => $row['description'],
        'percentOff' => (int) $row['percentOff'],
        'validFrom' => orange_iso_date($row['validFrom']),
        'validUntil' => orange_iso_date($row['validUntil']),
        'validFromDate' => orange_coupon_local_date($row['validFrom']),
        'validUntilDate' => orange_coupon_local_date($row['validUntil']),
        'maxUses' => $row['maxUses'] === null ? null : (int) $row['maxUses'],
        'usedCount' => $used,
        'active' => (int) $row['active'] === 1,
        'state' => orange_coupon_state($row, $used),
        'batch' => $row['batch'],
        'userId' => $row['userId'],
        'userEmail' => $row['userEmail'] ?? null,
        'userName' => $row['userName'] ?? null,
        'createdByEmail' => $row['createdByEmail'],
        'createdAt' => orange_iso_date($row['createdAt']),
        'updatedAt' => orange_iso_date($row['updatedAt']),
    ];
}

const ORANGE_COUPON_SELECT = 'SELECT c.*, u.email AS userEmail, u.name AS userName,
        (SELECT COUNT(*) FROM coupon_redemptions r WHERE r.couponId = c.id) AS usedCount
     FROM coupons c LEFT JOIN users u ON u.id = c.userId';

function orange_coupon_find(PDO $db, string $id): array
{
    if (!orange_valid_uuid($id)) {
        orange_fail(404, 'Cupom não encontrado.');
    }
    $statement = $db->prepare(ORANGE_COUPON_SELECT . ' WHERE c.id = ? LIMIT 1');
    $statement->execute([$id]);
    $row = $statement->fetch();
    if (!is_array($row)) {
        orange_fail(404, 'Cupom não encontrado.');
    }
    return $row;
}

/** Valores atuais no formato que o painel envia (para o PATCH mesclar com o que mudou). */
function orange_coupon_row_as_input(array $row): array
{
    return [
        'code' => $row['code'],
        'description' => $row['description'] ?? '',
        'percentOff' => (int) $row['percentOff'],
        'validFrom' => orange_coupon_local_date($row['validFrom']),
        'validUntil' => orange_coupon_local_date($row['validUntil']),
        'maxUses' => $row['maxUses'] === null ? null : (int) $row['maxUses'],
        'active' => (int) $row['active'] === 1,
    ];
}

function orange_coupon_input(array $body, bool $requireCode): array
{
    $code = isset($body['code']) && is_string($body['code']) ? orange_coupon_normalize_code($body['code']) : '';
    if ($code === '' && $requireCode) {
        orange_fail(400, 'Informe o código do cupom.');
    }
    if ($code !== '' && !orange_coupon_valid_code($code)) {
        orange_fail(400, 'O código precisa ter de 3 a 40 caracteres: letras, números e hífen (sem espaço nem acento).');
    }

    $percent = $body['percentOff'] ?? null;
    if (is_string($percent) && preg_match('/^\d{1,3}$/', trim($percent)) === 1) {
        $percent = (int) trim($percent);
    }
    if (!is_int($percent) || $percent < 1 || $percent > 100) {
        orange_fail(400, 'O desconto precisa ser um número inteiro de 1 a 100 (%).');
    }

    $description = isset($body['description']) && is_string($body['description']) ? trim($body['description']) : '';
    if (orange_text_length($description) > 160) {
        orange_fail(400, 'A descrição pode ter até 160 caracteres.');
    }

    $validFrom = orange_coupon_date($body['validFrom'] ?? null, 'Início da validade', false);
    $validUntil = orange_coupon_date($body['validUntil'] ?? null, 'Fim da validade', true);
    if ($validFrom !== null && $validUntil !== null && $validUntil < $validFrom) {
        orange_fail(400, 'O fim da validade precisa ser depois do início.');
    }

    $maxUses = $body['maxUses'] ?? null;
    if ($maxUses === '' || $maxUses === null) {
        $maxUses = null;
    } else {
        if (is_string($maxUses) && preg_match('/^\d{1,7}$/', trim($maxUses)) === 1) {
            $maxUses = (int) trim($maxUses);
        }
        if (!is_int($maxUses) || $maxUses < 1 || $maxUses > 1000000) {
            orange_fail(400, 'O limite de usos precisa ser um número de 1 a 1.000.000, ou fique em branco para sem limite.');
        }
    }

    $active = $body['active'] ?? true;
    if (!is_bool($active)) {
        orange_fail(400, 'O campo "ativo" precisa ser verdadeiro ou falso.');
    }

    return [
        'code' => $code,
        'description' => $description,
        'percentOff' => $percent,
        'validFrom' => $validFrom,
        'validUntil' => $validUntil,
        'maxUses' => $maxUses,
        'active' => $active,
    ];
}

/**
 * Registra o uso do cupom num pedido pago. Chamado por src/orders.php dentro da transação do pedido.
 * Devolve false se este pedido já tinha sido contado (webhook repetido).
 */
function orange_coupon_redeem(PDO $db, string $couponId, ?string $userId, ?string $email, ?string $orderId, int $amountOffCents): bool
{
    try {
        $db->prepare(
            'INSERT INTO coupon_redemptions (id, couponId, userId, email, orderId, amountOffCents, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )->execute([
            orange_uuid(), $couponId, $userId, $email !== null ? mb_substr($email, 0, 254) : null, $orderId, max(0, $amountOffCents), orange_now(),
        ]);
        return true;
    } catch (PDOException $error) {
        if (orange_coupon_is_duplicate($error)) {
            return false;
        }
        throw $error;
    }
}

function orange_coupon_welcome_counts(PDO $db): array
{
    $statement = $db->prepare(
        'SELECT COUNT(*) AS confirmed, COALESCE(SUM(c.id IS NOT NULL), 0) AS already
         FROM users u LEFT JOIN coupons c ON c.userId = u.id AND c.batch = ?
         WHERE u.role = \'CUSTOMER\' AND u.emailVerified = 1 AND u.disabledAt IS NULL',
    );
    $statement->execute([ORANGE_COUPON_WELCOME_BATCH]);
    $row = $statement->fetch() ?: ['confirmed' => 0, 'already' => 0];
    $confirmed = (int) $row['confirmed'];
    $already = (int) $row['already'];
    return [
        'batch' => ORANGE_COUPON_WELCOME_BATCH,
        'percentOff' => ORANGE_COUPON_WELCOME_PERCENT,
        'confirmedCustomers' => $confirmed,
        'alreadyHave' => $already,
        'eligible' => max(0, $confirmed - $already),
        'maxPerCall' => ORANGE_COUPON_WELCOME_MAX_PER_CALL,
    ];
}

function orange_coupon_welcome_generate(PDO $db, array $admin, array $body): never
{
    $days = $body['validDays'] ?? 60;
    if (is_string($days) && preg_match('/^\d{1,3}$/', trim($days)) === 1) {
        $days = (int) trim($days);
    }
    if (!is_int($days) || $days < 1 || $days > 365) {
        orange_fail(400, 'A validade precisa ser de 1 a 365 dias.');
    }
    $validUntil = (new DateTimeImmutable('now', new DateTimeZone(ORANGE_COUPON_TZ)))
        ->modify('+' . $days . ' days')->setTime(23, 59, 59, 999000)
        ->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s.v');

    $pending = $db->prepare(
        'SELECT u.id FROM users u LEFT JOIN coupons c ON c.userId = u.id AND c.batch = ?
         WHERE u.role = \'CUSTOMER\' AND u.emailVerified = 1 AND u.disabledAt IS NULL AND c.id IS NULL
         ORDER BY u.createdAt ASC LIMIT ' . ORANGE_COUPON_WELCOME_MAX_PER_CALL,
    );
    $pending->execute([ORANGE_COUPON_WELCOME_BATCH]);
    $userIds = $pending->fetchAll(PDO::FETCH_COLUMN);

    $insert = $db->prepare(
        'INSERT INTO coupons (id, code, description, percentOff, validFrom, validUntil, maxUses, userId, batch, active, createdBy, createdByEmail, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, NULL, ?, 1, ?, ?, 1, ?, ?, ?, ?)',
    );
    $created = 0;
    $skipped = 0;
    $db->beginTransaction();
    try {
        foreach ($userIds as $userId) {
            $now = orange_now();
            for ($attempt = 0; $attempt < 5; $attempt++) {
                try {
                    $insert->execute([
                        orange_uuid(), ORANGE_COUPON_WELCOME_PREFIX . orange_coupon_random(6), 'Boas-vindas 10%',
                        ORANGE_COUPON_WELCOME_PERCENT, $validUntil, (string) $userId, ORANGE_COUPON_WELCOME_BATCH,
                        $admin['id'] ?? null, $admin['email'] ?? null, $now, $now,
                    ]);
                    $created++;
                    continue 2;
                } catch (PDOException $error) {
                    if (!orange_coupon_is_duplicate($error)) {
                        throw $error;
                    }
                    // Duplicado: ou o código sorteado já existe (tenta outro) ou o cliente já ganhou o cupom
                    // em outro clique ao mesmo tempo (o índice único batch+userId barra; aí pula).
                    $check = $db->prepare('SELECT 1 FROM coupons WHERE batch = ? AND userId = ? LIMIT 1');
                    $check->execute([ORANGE_COUPON_WELCOME_BATCH, (string) $userId]);
                    if ($check->fetchColumn() !== false) {
                        $skipped++;
                        continue 2;
                    }
                }
            }
            throw new RuntimeException('Não foi possível sortear um código único para o lote de boas-vindas.');
        }
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }

    $counts = orange_coupon_welcome_counts($db);
    orange_audit($admin, 'coupon.welcome_batch', 'coupon_batch', ORANGE_COUPON_WELCOME_BATCH, [
        'criados' => $created, 'pulados' => $skipped, 'validadeDias' => $days, 'faltam' => $counts['eligible'],
    ]);
    $message = $created === 0
        ? 'Nenhum cupom novo: todos os clientes confirmados já têm o cupom de boas-vindas.'
        : "{$created} " . ($created === 1 ? 'cupom gerado' : 'cupons gerados') . ', um por cliente, válidos até ' . orange_coupon_br_date($validUntil) . '.';
    if ($counts['eligible'] > 0) {
        $message .= " Ainda faltam {$counts['eligible']}: clique em gerar de novo.";
    }
    orange_json(200, ['created' => $created, 'skipped' => $skipped, 'message' => $message, 'welcome' => $counts]);
}

// ---------------------------------------------------------------------------------------------
// Rotas
// ---------------------------------------------------------------------------------------------

function orange_coupons_public_validate(): never
{
    orange_rate_limit('coupon-validate', 10, 300);
    $body = orange_body();
    $code = orange_coupon_normalize_code(orange_string($body, 'code'));
    if ($code === '') {
        orange_fail(400, 'Digite o código do cupom.');
    }
    if (!orange_coupon_valid_code($code)) {
        orange_json(404, ['valid' => false, 'message' => 'Cupom não encontrado. Confira se digitou certo.']);
    }
    $db = orange_db();
    $statement = $db->prepare('SELECT * FROM coupons WHERE code = ? LIMIT 1');
    $statement->execute([$code]);
    $row = $statement->fetch();
    if (!is_array($row)) {
        orange_json(404, ['valid' => false, 'message' => 'Cupom não encontrado. Confira se digitou certo.']);
    }

    // Cupom pessoal precisa saber quem é o cliente; sem sessão segue como visitante.
    $viewerId = null;
    if (orange_cookie('orange_session') !== null) {
        try {
            $viewerId = (string) orange_auth_user(false)['id'];
        } catch (OrangeApiError) {
            $viewerId = null;
        }
    }
    $problem = orange_coupon_problem($row, orange_coupon_used($db, (string) $row['id']), $viewerId);
    if ($problem !== null) {
        orange_json(422, ['valid' => false, 'message' => $problem]);
    }
    orange_json(200, [
        'valid' => true,
        'code' => $row['code'],
        'percentOff' => (int) $row['percentOff'],
        'description' => $row['description'],
        'validUntil' => orange_iso_date($row['validUntil']),
        'message' => 'Cupom aplicado: ' . (int) $row['percentOff'] . '% de desconto.',
    ]);
}

function orange_coupons_list(PDO $db): never
{
    $where = [];
    $params = [];
    $q = trim((string) ($_GET['q'] ?? ''));
    if ($q !== '') {
        if (orange_text_length($q) > 120) {
            orange_fail(400, 'Busca longa demais.');
        }
        $like = '%' . addcslashes($q, '%_\\') . '%';
        $where[] = '(c.code LIKE ? OR c.description LIKE ? OR u.email LIKE ?)';
        array_push($params, $like, $like, $like);
    }
    $now = orange_now();
    $status = (string) ($_GET['status'] ?? 'all');
    switch ($status) {
        case 'all':
        case '':
            break;
        case 'active':
            $where[] = 'c.active = 1 AND (c.validUntil IS NULL OR c.validUntil >= ?)';
            $params[] = $now;
            break;
        case 'inactive':
            $where[] = 'c.active = 0';
            break;
        case 'expired':
            $where[] = 'c.active = 1 AND c.validUntil < ?';
            $params[] = $now;
            break;
        default:
            orange_fail(400, 'Filtro de situação inválido.');
    }
    $kind = (string) ($_GET['kind'] ?? 'all');
    if ($kind === 'manual') {
        $where[] = 'c.batch IS NULL';
    } elseif ($kind === 'welcome') {
        $where[] = 'c.batch = ?';
        $params[] = ORANGE_COUPON_WELCOME_BATCH;
    } elseif ($kind !== 'all' && $kind !== '') {
        orange_fail(400, 'Filtro de tipo inválido.');
    }
    $page = max(1, (int) ($_GET['page'] ?? 1));
    $perPage = min(100, max(10, (int) ($_GET['perPage'] ?? 25)));
    $sqlWhere = $where === [] ? '' : ' WHERE ' . implode(' AND ', $where);

    $total = $db->prepare('SELECT COUNT(*) FROM coupons c LEFT JOIN users u ON u.id = c.userId' . $sqlWhere);
    $total->execute($params);
    $list = $db->prepare(
        ORANGE_COUPON_SELECT . $sqlWhere . ' ORDER BY c.createdAt DESC LIMIT ' . $perPage . ' OFFSET ' . (($page - 1) * $perPage),
    );
    $list->execute($params);

    $summary = $db->prepare(
        'SELECT COUNT(*) AS total,
                COALESCE(SUM(active = 1 AND (validUntil IS NULL OR validUntil >= ?)), 0) AS active,
                COALESCE(SUM(batch IS NOT NULL), 0) AS batch
         FROM coupons',
    );
    $summary->execute([$now]);
    $sum = $summary->fetch() ?: ['total' => 0, 'active' => 0, 'batch' => 0];
    $uses = (int) $db->query('SELECT COUNT(*) FROM coupon_redemptions')->fetchColumn();

    orange_json(200, [
        'coupons' => array_map('orange_coupon_payload', $list->fetchAll()),
        'total' => (int) $total->fetchColumn(),
        'page' => $page,
        'perPage' => $perPage,
        'summary' => ['total' => (int) $sum['total'], 'active' => (int) $sum['active'], 'batch' => (int) $sum['batch'], 'uses' => $uses],
        'welcome' => orange_coupon_welcome_counts($db),
    ]);
}

function orange_coupons_uses(PDO $db, array $coupon): never
{
    $base = 'SELECT r.id, r.userId, r.email, r.orderId, r.amountOffCents, r.createdAt, u.name AS userName, u.email AS userEmail';
    $tail = ' FROM coupon_redemptions r LEFT JOIN users u ON u.id = r.userId';
    try {
        // Com a tabela de pedidos (migration 05) mostra o código do pedido; sem ela, só o id.
        $statement = $db->prepare($base . ', o.code AS orderCode, o.totalCents AS orderTotalCents' . $tail
            . ' LEFT JOIN orders o ON o.id = r.orderId WHERE r.couponId = ? ORDER BY r.createdAt DESC LIMIT 500');
        $statement->execute([$coupon['id']]);
    } catch (PDOException $error) {
        if ((string) ($error->errorInfo[0] ?? '') !== '42S02') {
            throw $error;
        }
        $statement = $db->prepare($base . ', NULL AS orderCode, NULL AS orderTotalCents' . $tail . ' WHERE r.couponId = ? ORDER BY r.createdAt DESC LIMIT 500');
        $statement->execute([$coupon['id']]);
    }
    $uses = array_map(static fn(array $row): array => [
        'id' => $row['id'],
        'userId' => $row['userId'],
        'name' => $row['userName'],
        'email' => $row['userEmail'] ?? $row['email'],
        'orderId' => $row['orderId'],
        'orderCode' => $row['orderCode'],
        'orderTotalCents' => $row['orderTotalCents'] === null ? null : (int) $row['orderTotalCents'],
        'amountOffCents' => (int) $row['amountOffCents'],
        'createdAt' => orange_iso_date($row['createdAt']),
    ], $statement->fetchAll());
    orange_json(200, ['coupon' => orange_coupon_payload($coupon), 'uses' => $uses]);
}

function orange_coupons_route(string $method, string $path): bool
{
    if ($path === '/api/coupons/validate') {
        if ($method !== 'POST') {
            orange_fail(405, 'Use POST para validar um cupom.');
        }
        orange_coupons_public_validate();
    }

    if ($path !== '/api/admin/coupons' && !str_starts_with($path, '/api/admin/coupons/')) {
        return false;
    }
    $admin = orange_require_permission('coupons.manage');
    $db = orange_db();

    if ($path === '/api/admin/coupons/welcome-batch') {
        if ($method === 'GET') {
            orange_json(200, orange_coupon_welcome_counts($db));
        }
        if ($method === 'POST') {
            orange_coupon_welcome_generate($db, $admin, orange_body());
        }
        orange_fail(405, 'Método não permitido.');
    }

    if ($path === '/api/admin/coupons') {
        if ($method === 'GET') {
            orange_coupons_list($db);
        }
        if ($method === 'POST') {
            $input = orange_coupon_input(orange_body(), false);
            $code = $input['code'] !== '' ? $input['code'] : orange_coupon_unique_code($db, 'ORANGE-');
            if (orange_coupon_code_exists($db, $code)) {
                orange_fail(409, "Já existe um cupom com o código {$code}.");
            }
            $id = orange_uuid();
            $now = orange_now();
            try {
                $db->prepare(
                    'INSERT INTO coupons (id, code, description, percentOff, validFrom, validUntil, maxUses, userId, batch, active, createdBy, createdByEmail, createdAt, updatedAt)
                     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?)',
                )->execute([
                    $id, $code, $input['description'] ?: null, $input['percentOff'], $input['validFrom'], $input['validUntil'],
                    $input['maxUses'], $input['active'] ? 1 : 0, $admin['id'] ?? null, $admin['email'] ?? null, $now, $now,
                ]);
            } catch (PDOException $error) {
                if (orange_coupon_is_duplicate($error)) {
                    orange_fail(409, "Já existe um cupom com o código {$code}.");
                }
                throw $error;
            }
            orange_audit($admin, 'coupon.create', 'coupon', $id, [
                'codigo' => $code, 'desconto' => $input['percentOff'], 'limite' => $input['maxUses'],
            ]);
            orange_json(201, ['coupon' => orange_coupon_payload(orange_coupon_find($db, $id)), 'message' => "Cupom {$code} criado."]);
        }
        orange_fail(405, 'Método não permitido.');
    }

    if (preg_match('#^/api/admin/coupons/([^/]+)(/uses)?$#', $path, $match) !== 1) {
        orange_fail(404, 'Rota não encontrada.');
    }
    $coupon = orange_coupon_find($db, $match[1]);
    $couponId = (string) $coupon['id'];

    if (($match[2] ?? '') === '/uses') {
        if ($method !== 'GET') {
            orange_fail(405, 'Método não permitido.');
        }
        orange_coupons_uses($db, $coupon);
    }

    if ($method === 'GET') {
        orange_json(200, ['coupon' => orange_coupon_payload($coupon)]);
    }

    if ($method === 'PATCH') {
        $body = orange_body();
        $current = orange_coupon_row_as_input($coupon);
        $input = orange_coupon_input(array_merge($current, $body), true);
        if ($input['code'] !== $coupon['code']) {
            if ((int) $coupon['usedCount'] > 0) {
                orange_fail(409, 'Este cupom já foi usado, então o código não pode mudar. Crie um cupom novo.');
            }
            if (orange_coupon_code_exists($db, $input['code'], $couponId)) {
                orange_fail(409, "Já existe um cupom com o código {$input['code']}.");
            }
        }
        if (!empty($coupon['batch']) && $input['maxUses'] !== 1) {
            orange_fail(400, 'Cupom de boas-vindas vale um uso só, por cliente.');
        }
        try {
            $db->prepare(
                'UPDATE coupons SET code = ?, description = ?, percentOff = ?, validFrom = ?, validUntil = ?, maxUses = ?, active = ?, updatedAt = ? WHERE id = ?',
            )->execute([
                $input['code'], $input['description'] ?: null, $input['percentOff'], $input['validFrom'], $input['validUntil'],
                $input['maxUses'], $input['active'] ? 1 : 0, orange_now(), $couponId,
            ]);
        } catch (PDOException $error) {
            if (orange_coupon_is_duplicate($error)) {
                orange_fail(409, "Já existe um cupom com o código {$input['code']}.");
            }
            throw $error;
        }
        $changed = [];
        foreach ($current as $key => $value) {
            if (array_key_exists($key, $body) && ($key === 'code' ? $input['code'] : $body[$key]) != $value) {
                $changed[] = $key;
            }
        }
        orange_audit($admin, 'coupon.update', 'coupon', $couponId, ['codigo' => $input['code'], 'campos' => $changed]);
        orange_json(200, ['coupon' => orange_coupon_payload(orange_coupon_find($db, $couponId)), 'message' => 'Cupom atualizado.']);
    }

    if ($method === 'DELETE') {
        if ((int) $coupon['active'] !== 1) {
            orange_json(200, ['coupon' => orange_coupon_payload($coupon), 'message' => 'Este cupom já estava desativado.']);
        }
        $db->prepare('UPDATE coupons SET active = 0, updatedAt = ? WHERE id = ?')->execute([orange_now(), $couponId]);
        orange_audit($admin, 'coupon.deactivate', 'coupon', $couponId, ['codigo' => $coupon['code'], 'usos' => (int) $coupon['usedCount']]);
        orange_json(200, [
            'coupon' => orange_coupon_payload(orange_coupon_find($db, $couponId)),
            'message' => "Cupom {$coupon['code']} desativado. Os usos antigos continuam no histórico.",
        ]);
    }

    orange_fail(405, 'Método não permitido.');
}
