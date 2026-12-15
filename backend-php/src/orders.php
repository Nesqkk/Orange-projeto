<?php

declare(strict_types=1);

// Pedidos da pré-venda do Kit Founders.
// Painel (permissão orders.manage, toda alteração vai para a auditoria):
//   GET    /api/admin/orders                 lista (q, payment, delivery, fulfillment, pickupPointId, page)
//   GET    /api/admin/orders/{id}            detalhe com itens, ponto de retirada, cupom e eventos de pagamento
//   PATCH  /api/admin/orders/{id}            {paymentStatus?, deliveryStatus?, notes?, reason?}
//   POST   /api/admin/orders/{id}/deliver    marca como entregue (só pedido pago)
// Gateway de pagamento (sem login, autorizado pela assinatura):
//   POST   /api/payments/webhook             ?gateway=mercadopago (padrão) ou ?gateway=generic
//
// Segredos (variável de ambiente; orange_config lê getenv primeiro e só depois o orange-config.php):
//   MERCADOPAGO_WEBHOOK_SECRET   "Assinatura secreta" das notificações Webhooks do Mercado Pago.
//   MERCADOPAGO_ACCESS_TOKEN     Access token de produção, para consultar o pagamento notificado.
//   ORANGE_PAYMENTS_WEBHOOK_SECRET  segredo do formato genérico (outro gateway ou teste manual).
// Sem o segredo do gateway, o webhook responde 503 e não grava nada.

const ORANGE_ORDER_PAYMENT_STATUSES = ['PENDING' => 'Aguardando pagamento', 'PAID' => 'Pago', 'FAILED' => 'Falhou', 'REFUNDED' => 'Reembolsado'];
const ORANGE_ORDER_DELIVERY_STATUSES = [
    'PENDING' => 'Aguardando', 'PREPARING' => 'Separando', 'READY' => 'Pronto para retirada',
    'SHIPPED' => 'Saiu para entrega', 'DELIVERED' => 'Entregue', 'CANCELLED' => 'Cancelado',
];
const ORANGE_ORDER_FULFILLMENTS = ['DELIVERY' => 'Entrega', 'PICKUP' => 'Retirada'];
// Mudanças de pagamento que o webhook aceita. Notificação atrasada (ex.: "pendente" depois de "pago") é ignorada.
const ORANGE_ORDER_PAYMENT_FLOW = [
    'PENDING' => ['PAID', 'FAILED'],
    'FAILED' => ['PENDING', 'PAID'],
    'PAID' => ['REFUNDED'],
    'REFUNDED' => [],
];
const ORANGE_WEBHOOK_TOLERANCE_SECONDS = 900;
const ORANGE_WEBHOOK_ACTOR_PREFIX = 'webhook:';
const ORANGE_FOUNDERS_SKU = 'KIT-FOUNDERS';

// ---------------------------------------------------------------------------------------------
// Ajudantes
// ---------------------------------------------------------------------------------------------

/** Código curto do pedido (KF-XXXXXX). Para o checkout da pré-venda usar ao criar o pedido. */
function orange_order_code(PDO $db): string
{
    $alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    for ($attempt = 0; $attempt < 12; $attempt++) {
        $code = 'KF-';
        for ($i = 0; $i < 6; $i++) {
            $code .= $alphabet[random_int(0, strlen($alphabet) - 1)];
        }
        $check = $db->prepare('SELECT 1 FROM orders WHERE code = ? LIMIT 1');
        $check->execute([$code]);
        if ($check->fetchColumn() === false) {
            return $code;
        }
    }
    throw new RuntimeException('Não foi possível gerar um código de pedido único.');
}

function orange_order_json(?string $value): ?array
{
    if ($value === null || $value === '') {
        return null;
    }
    $decoded = json_decode($value, true);
    return is_array($decoded) ? $decoded : null;
}

function orange_order_items(?string $value): array
{
    $items = [];
    foreach (orange_order_json($value) ?? [] as $item) {
        if (!is_array($item)) {
            continue;
        }
        $quantity = max(0, (int) ($item['quantity'] ?? 0));
        $unit = (int) ($item['unitCents'] ?? 0);
        $items[] = [
            'sku' => isset($item['sku']) ? (string) $item['sku'] : null,
            'name' => (string) ($item['name'] ?? 'Item'),
            'quantity' => $quantity,
            'unitCents' => $unit,
            'totalCents' => $quantity * $unit,
        ];
    }
    return $items;
}

/** Ponto de retirada por id; null quando a tabela da migration 09 ainda não existe. */
function orange_order_pickup_points(PDO $db, array $ids): array
{
    $ids = array_values(array_unique(array_filter($ids, static fn($id): bool => is_string($id) && $id !== '')));
    if ($ids === []) {
        return [];
    }
    try {
        $statement = $db->prepare(
            'SELECT id, name, address, neighborhood, city, uf, active FROM pickup_points WHERE id IN ('
            . implode(',', array_fill(0, count($ids), '?')) . ')',
        );
        $statement->execute($ids);
    } catch (PDOException $error) {
        if ((string) ($error->errorInfo[0] ?? '') === '42S02') {
            return [];
        }
        throw $error;
    }
    $points = [];
    foreach ($statement->fetchAll() as $row) {
        $points[$row['id']] = [
            'id' => $row['id'],
            'name' => $row['name'],
            'address' => $row['address'] . ' · ' . $row['neighborhood'] . ', ' . $row['city'] . '/' . $row['uf'],
            'active' => (int) $row['active'] === 1,
        ];
    }
    return $points;
}

function orange_order_payload(array $row, array $points, bool $full = false): array
{
    $pointId = $row['pickupPointId'] ?? null;
    $items = orange_order_items($row['items'] ?? null);
    $payload = [
        'id' => $row['id'],
        'code' => $row['code'],
        'userId' => $row['userId'],
        'customerName' => $row['customerName'],
        'customerEmail' => $row['customerEmail'],
        'customerPhone' => $row['customerPhone'],
        'itemCount' => array_sum(array_column($items, 'quantity')),
        'itemsLabel' => implode(', ', array_map(static fn(array $item): string => $item['quantity'] . '× ' . $item['name'], $items)),
        'subtotalCents' => (int) $row['subtotalCents'],
        'discountCents' => (int) $row['discountCents'],
        'shippingCents' => (int) $row['shippingCents'],
        'totalCents' => (int) $row['totalCents'],
        'currency' => $row['currency'],
        'couponCode' => $row['couponCode'],
        'paymentStatus' => $row['paymentStatus'],
        'paymentGateway' => $row['paymentGateway'],
        'paymentExternalId' => $row['paymentExternalId'],
        'paidAt' => orange_iso_date($row['paidAt']),
        'foundersNumber' => isset($row['foundersNumber']) ? (int) $row['foundersNumber'] : null,
        'fulfillment' => $row['fulfillment'],
        'pickupPoint' => is_string($pointId) && $pointId !== '' ? ($points[$pointId] ?? ['id' => $pointId, 'name' => 'Ponto removido', 'address' => '', 'active' => false]) : null,
        'deliveryStatus' => $row['deliveryStatus'],
        'deliveredAt' => orange_iso_date($row['deliveredAt']),
        'deliveredByEmail' => $row['deliveredByEmail'],
        'createdAt' => orange_iso_date($row['createdAt']),
        'updatedAt' => orange_iso_date($row['updatedAt']),
    ];
    if ($full) {
        $payload['items'] = $items;
        $payload['shippingAddress'] = orange_order_json($row['shippingAddress'] ?? null);
        $payload['notes'] = $row['notes'];
        $payload['couponId'] = $row['couponId'];
    }
    return $payload;
}

function orange_order_find(PDO $db, string $id, bool $lock = false): array
{
    if (!orange_valid_uuid($id)) {
        orange_fail(404, 'Pedido não encontrado.');
    }
    $statement = $db->prepare('SELECT * FROM orders WHERE id = ? LIMIT 1' . ($lock ? ' FOR UPDATE' : ''));
    $statement->execute([$id]);
    $row = $statement->fetch();
    if (!is_array($row)) {
        orange_fail(404, 'Pedido não encontrado.');
    }
    return $row;
}

function orange_order_detail(PDO $db, string $id): array
{
    $row = orange_order_find($db, $id);
    $points = orange_order_pickup_points($db, [$row['pickupPointId']]);
    $events = $db->prepare(
        'SELECT gateway, eventType, externalId, paymentStatus, result, message, createdAt, processedAt
         FROM payment_events WHERE orderId = ? ORDER BY createdAt DESC LIMIT 50',
    );
    $events->execute([$id]);
    $order = orange_order_payload($row, $points, true);
    $order['paymentEvents'] = array_map(static fn(array $event): array => [
        'gateway' => $event['gateway'],
        'type' => $event['eventType'],
        'externalId' => $event['externalId'],
        'paymentStatus' => $event['paymentStatus'],
        'result' => $event['result'],
        'message' => $event['message'],
        'createdAt' => orange_iso_date($event['createdAt']),
    ], $events->fetchAll());
    return $order;
}

/** Aplica o uso do cupom quando o pedido vira pago (idempotente). */
function orange_order_redeem_coupon(PDO $db, array $order): void
{
    if (empty($order['couponId']) || !function_exists('orange_coupon_redeem')) {
        return;
    }
    $counted = orange_coupon_redeem(
        $db, (string) $order['couponId'], $order['userId'] ?: null, $order['customerEmail'] ?: null,
        (string) $order['id'], (int) $order['discountCents'],
    );
    if (!$counted || !function_exists('orange_coupon_overuse')) {
        return;
    }
    // O cliente já pagou com o desconto, então o pedido segue pago e o uso fica registrado. Se este uso passou do
    // limite do cupom (pedido que ficou em aberto além da reserva e só foi pago depois), a observação avisa a equipe.
    $over = orange_coupon_overuse($db, (string) $order['couponId']);
    if ($over === null) {
        return;
    }
    $note = 'ATENÇÃO: o cupom ' . $over['code'] . ' passou do limite de usos (' . $over['used'] . ' de ' . $over['max']
        . '). Confira este pedido antes de entregar.';
    $db->prepare(
        'UPDATE orders SET notes = CASE WHEN notes IS NULL OR notes = \'\' THEN ? ELSE CONCAT(notes, ?) END WHERE id = ?',
    )->execute([$note, "\n" . $note, (string) $order['id']]);
}

/**
 * Número da Founders Edition (1, 2, 3...), dado na ordem em que os pagamentos são confirmados.
 * Chamar dentro da transação que marca o pedido como pago. Pedido sem o Kit Founders não ganha número.
 */
function orange_order_assign_founders_number(PDO $db, array $order): ?int
{
    if (!empty($order['foundersNumber'])) {
        return (int) $order['foundersNumber'];
    }
    $isKit = false;
    foreach (orange_order_items($order['items'] ?? null) as $item) {
        $isKit = $isKit || $item['sku'] === ORANGE_FOUNDERS_SKU;
    }
    if (!$isKit) {
        return null;
    }
    // FOR UPDATE: dois pagamentos ao mesmo tempo esperam um pelo outro e não pegam o mesmo número
    // (e o índice único em foundersNumber garante, se algo escapar).
    $next = (int) $db->query('SELECT COALESCE(MAX(foundersNumber), 0) + 1 FROM orders FOR UPDATE')->fetchColumn();
    $db->prepare('UPDATE orders SET foundersNumber = ? WHERE id = ?')->execute([$next, $order['id']]);
    return $next;
}

/** E-mail "pedido confirmado" para o cliente. Nunca derruba quem chamou: falha só fica no histórico de e-mails. */
function orange_order_send_paid_email(PDO $db, string $orderId): void
{
    try {
        $order = orange_order_find($db, $orderId);
        if (empty($order['customerEmail'])) {
            return;
        }
        $origin = orange_origin();
        $link = $origin . '/kit-founders/pedido/?codigo=' . rawurlencode((string) $order['code']);
        $items = implode(', ', array_map(static fn(array $item): string => $item['name'], orange_order_items($order['items'])));
        $total = 'R$ ' . number_format(((int) $order['totalCents']) / 100, 2, ',', '.');
        $pickup = '';
        if (!empty($order['pickupPointId'])) {
            $point = $db->prepare('SELECT name, address, neighborhood, city FROM pickup_points WHERE id = ? LIMIT 1');
            $point->execute([$order['pickupPointId']]);
            $row = $point->fetch();
            if (is_array($row)) {
                $pickup = "{$row['name']} ({$row['address']}, {$row['neighborhood']}, {$row['city']})";
            }
        }
        $number = empty($order['foundersNumber']) ? null : str_pad((string) $order['foundersNumber'], 4, '0', STR_PAD_LEFT);
        $name = (string) ($order['customerName'] ?? '');
        $summary = "Pedido {$order['code']}: {$items}, {$total}." . ($pickup !== '' ? " Retirada em {$pickup}." : '');
        if (function_exists('orange_email_context')) {
            orange_email_context('order_paid', $order['userId'] ?: null, (string) $order['id']);
        }
        orange_send_email(
            (string) $order['customerEmail'],
            'Pedido confirmado — ' . $order['code'],
            ($name !== '' ? "Olá, {$name}. " : 'Olá. ')
                . 'Recebemos o seu pagamento' . ($number !== null ? " e o seu número da Founders Edition é o Nº {$number}" : '') . ".\n\n"
                . $summary . "\n\nAvisamos quando o kit estiver pronto para retirar. Acompanhe o pedido em: {$link}",
            orange_email_html(
                $origin,
                $name,
                'Pagamento confirmado' . ($number !== null ? " · Nº {$number}" : '') . '.',
                'Pedido confirmado',
                '!',
                $number !== null ? "Seu Kit Founders está garantido. Você é o Nº {$number}." : 'Recebemos o seu pagamento.',
                $summary . ' Avisamos quando o kit estiver pronto para retirar.',
                'Ver meu pedido',
                $link,
                'Guarde este e-mail. Dúvidas? Responda esta mensagem ou escreva para orange@bebaorange.com.',
            ),
        );
    } catch (Throwable $error) {
        error_log('Orange pedido pago: e-mail de confirmação não enviado: ' . $error->getMessage());
    }
}

// ---------------------------------------------------------------------------------------------
// Painel
// ---------------------------------------------------------------------------------------------

function orange_orders_list(PDO $db): never
{
    $where = [];
    $params = [];
    $q = trim((string) ($_GET['q'] ?? ''));
    if ($q !== '') {
        if (orange_text_length($q) > 120) {
            orange_fail(400, 'Busca longa demais.');
        }
        $like = '%' . addcslashes($q, '%_\\') . '%';
        $where[] = '(code LIKE ? OR customerEmail LIKE ? OR customerName LIKE ? OR paymentExternalId LIKE ?)';
        array_push($params, $like, $like, $like, $like);
    }
    $payment = strtoupper((string) ($_GET['payment'] ?? ''));
    if ($payment !== '' && $payment !== 'ALL') {
        if (!isset(ORANGE_ORDER_PAYMENT_STATUSES[$payment])) {
            orange_fail(400, 'Filtro de pagamento inválido.');
        }
        $where[] = 'paymentStatus = ?';
        $params[] = $payment;
    }
    $delivery = strtoupper((string) ($_GET['delivery'] ?? ''));
    if ($delivery === 'OPEN') {
        // "Para entregar": pago e ainda não entregue nem cancelado.
        $where[] = 'paymentStatus = \'PAID\' AND deliveryStatus NOT IN (\'DELIVERED\', \'CANCELLED\')';
    } elseif ($delivery !== '' && $delivery !== 'ALL') {
        if (!isset(ORANGE_ORDER_DELIVERY_STATUSES[$delivery])) {
            orange_fail(400, 'Filtro de entrega inválido.');
        }
        $where[] = 'deliveryStatus = ?';
        $params[] = $delivery;
    }
    $fulfillment = strtoupper((string) ($_GET['fulfillment'] ?? ''));
    if ($fulfillment !== '' && $fulfillment !== 'ALL') {
        if (!isset(ORANGE_ORDER_FULFILLMENTS[$fulfillment])) {
            orange_fail(400, 'Filtro de entrega/retirada inválido.');
        }
        $where[] = 'fulfillment = ?';
        $params[] = $fulfillment;
    }
    $pointId = (string) ($_GET['pickupPointId'] ?? '');
    if ($pointId !== '') {
        if (!orange_valid_uuid($pointId)) {
            orange_fail(400, 'Ponto de retirada inválido.');
        }
        $where[] = 'pickupPointId = ?';
        $params[] = $pointId;
    }
    $page = max(1, (int) ($_GET['page'] ?? 1));
    $perPage = min(100, max(10, (int) ($_GET['perPage'] ?? 25)));
    $sqlWhere = $where === [] ? '' : ' WHERE ' . implode(' AND ', $where);

    $total = $db->prepare('SELECT COUNT(*) FROM orders' . $sqlWhere);
    $total->execute($params);
    $list = $db->prepare('SELECT * FROM orders' . $sqlWhere . ' ORDER BY createdAt DESC LIMIT ' . $perPage . ' OFFSET ' . (($page - 1) * $perPage));
    $list->execute($params);
    $rows = $list->fetchAll();
    $points = orange_order_pickup_points($db, array_column($rows, 'pickupPointId'));

    $summary = $db->query(
        'SELECT COUNT(*) AS total,
                COALESCE(SUM(paymentStatus = \'PENDING\'), 0) AS pending,
                COALESCE(SUM(paymentStatus = \'PAID\'), 0) AS paid,
                COALESCE(SUM(paymentStatus = \'FAILED\'), 0) AS failed,
                COALESCE(SUM(paymentStatus = \'REFUNDED\'), 0) AS refunded,
                COALESCE(SUM(CASE WHEN paymentStatus = \'PAID\' THEN totalCents ELSE 0 END), 0) AS paidCents,
                COALESCE(SUM(paymentStatus = \'PAID\' AND deliveryStatus NOT IN (\'DELIVERED\', \'CANCELLED\')), 0) AS toDeliver
         FROM orders',
    )->fetch() ?: [];

    // Pontos para o filtro (todos, inclusive inativos que ainda têm pedidos).
    $pointOptions = [];
    try {
        foreach ($db->query('SELECT id, name, active FROM pickup_points ORDER BY sortOrder, name')->fetchAll() as $point) {
            $pointOptions[] = ['id' => $point['id'], 'name' => $point['name'], 'active' => (int) $point['active'] === 1];
        }
    } catch (PDOException $error) {
        if ((string) ($error->errorInfo[0] ?? '') !== '42S02') {
            throw $error;
        }
    }

    orange_json(200, [
        'orders' => array_map(static fn(array $row): array => orange_order_payload($row, $points), $rows),
        'total' => (int) $total->fetchColumn(),
        'page' => $page,
        'perPage' => $perPage,
        'summary' => array_map('intval', $summary),
        'pickupPoints' => $pointOptions,
        'webhookReady' => orange_config('MERCADOPAGO_WEBHOOK_SECRET') !== '',
        'gatewayLookupReady' => orange_config('MERCADOPAGO_ACCESS_TOKEN') !== '',
    ]);
}

/** Troca de status pelo painel. Pagamento manual exige motivo (vai para a auditoria). */
function orange_orders_update(PDO $db, array $admin, string $id, array $body, bool $deliverShortcut): never
{
    if ($deliverShortcut) {
        $body = ['deliveryStatus' => 'DELIVERED'];
    }
    $allowed = ['paymentStatus', 'deliveryStatus', 'notes', 'reason'];
    foreach (array_keys($body) as $key) {
        if (!in_array($key, $allowed, true)) {
            orange_fail(400, 'Campo que não pode ser alterado por aqui: ' . $key . '.');
        }
    }
    $reason = isset($body['reason']) && is_string($body['reason']) ? trim($body['reason']) : '';
    if (orange_text_length($reason) > 300) {
        orange_fail(400, 'O motivo pode ter até 300 caracteres.');
    }

    $db->beginTransaction();
    try {
        $order = orange_order_find($db, $id, true);
        $sets = [];
        $params = [];
        $details = ['codigo' => $order['code']];
        $now = orange_now();

        $payment = $order['paymentStatus'];
        if (array_key_exists('paymentStatus', $body)) {
            $next = is_string($body['paymentStatus']) ? strtoupper($body['paymentStatus']) : '';
            if (!isset(ORANGE_ORDER_PAYMENT_STATUSES[$next])) {
                orange_fail(400, 'Status de pagamento inválido.');
            }
            if ($next !== $payment) {
                if (orange_text_length($reason) < 3) {
                    orange_fail(400, 'Para mudar o pagamento à mão, escreva o motivo (ex.: "pagou em dinheiro na retirada").');
                }
                $sets[] = 'paymentStatus = ?';
                $params[] = $next;
                if ($next === 'PAID' && empty($order['paidAt'])) {
                    $sets[] = 'paidAt = ?';
                    $params[] = $now;
                }
                $details['pagamento'] = ['de' => $payment, 'para' => $next];
                $payment = $next;
            }
        }

        if (array_key_exists('deliveryStatus', $body)) {
            $next = is_string($body['deliveryStatus']) ? strtoupper($body['deliveryStatus']) : '';
            if (!isset(ORANGE_ORDER_DELIVERY_STATUSES[$next])) {
                orange_fail(400, 'Status de entrega inválido.');
            }
            if ($next === 'SHIPPED' && $order['fulfillment'] === 'PICKUP') {
                orange_fail(400, 'Pedido de retirada não sai para entrega. Use "Pronto para retirada".');
            }
            if ($next === 'READY' && $order['fulfillment'] === 'DELIVERY') {
                orange_fail(400, 'Pedido com entrega não fica "pronto para retirada". Use "Saiu para entrega".');
            }
            if ($next === 'DELIVERED' && $payment !== 'PAID') {
                orange_fail(409, 'Só dá para entregar pedido pago. Se o cliente pagou na hora, marque o pagamento como pago antes.');
            }
            if ($next !== $order['deliveryStatus']) {
                $sets[] = 'deliveryStatus = ?';
                $params[] = $next;
                if ($next === 'DELIVERED') {
                    array_push($sets, 'deliveredAt = ?', 'deliveredByEmail = ?');
                    array_push($params, $now, $admin['email'] ?? null);
                } elseif ($order['deliveryStatus'] === 'DELIVERED') {
                    array_push($sets, 'deliveredAt = NULL', 'deliveredByEmail = NULL');
                }
                $details['entrega'] = ['de' => $order['deliveryStatus'], 'para' => $next];
            } elseif ($deliverShortcut) {
                orange_fail(409, 'Este pedido já estava marcado como entregue.');
            }
        }

        if (array_key_exists('notes', $body)) {
            if ($body['notes'] !== null && !is_string($body['notes'])) {
                orange_fail(400, 'As observações precisam ser texto.');
            }
            $notes = trim((string) ($body['notes'] ?? ''));
            if (orange_text_length($notes) > 2000) {
                orange_fail(400, 'As observações podem ter até 2.000 caracteres.');
            }
            if ($notes !== (string) ($order['notes'] ?? '')) {
                $sets[] = 'notes = ?';
                $params[] = $notes === '' ? null : $notes;
                $details['observacoes'] = 'alteradas';
            }
        }

        if ($sets === []) {
            $db->rollBack();
            orange_json(200, ['order' => orange_order_detail($db, $id), 'message' => 'Nada mudou.']);
        }
        $sets[] = 'updatedAt = ?';
        $params[] = $now;
        $params[] = $id;
        $db->prepare('UPDATE orders SET ' . implode(', ', $sets) . ' WHERE id = ?')->execute($params);
        $markedPaid = ($details['pagamento']['para'] ?? null) === 'PAID';
        if ($markedPaid) {
            orange_order_redeem_coupon($db, $order);
            $details['numeroFounders'] = orange_order_assign_founders_number($db, $order);
        }
        $db->commit();
        if ($markedPaid) {
            orange_order_send_paid_email($db, $id);
        }
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }

    if ($reason !== '') {
        $details['motivo'] = $reason;
    }
    $action = $deliverShortcut || (($details['entrega']['para'] ?? null) === 'DELIVERED') ? 'order.deliver'
        : (isset($details['pagamento']) ? 'order.payment_status' : 'order.update');
    orange_audit($admin, $action, 'order', $id, $details);
    $message = match ($action) {
        'order.deliver' => "Pedido {$order['code']} marcado como entregue.",
        'order.payment_status' => "Pagamento do pedido {$order['code']} agora está como " . mb_strtolower(ORANGE_ORDER_PAYMENT_STATUSES[$details['pagamento']['para']]) . '.',
        default => "Pedido {$order['code']} atualizado.",
    };
    orange_json(200, ['order' => orange_order_detail($db, $id), 'message' => $message]);
}

// ---------------------------------------------------------------------------------------------
// Webhook de pagamento
// ---------------------------------------------------------------------------------------------

/** Lê um parâmetro da query sem a troca de "." por "_" que o PHP faz no $_GET (ex.: data.id). */
function orange_webhook_query_param(string $name): ?string
{
    foreach (explode('&', (string) ($_SERVER['QUERY_STRING'] ?? '')) as $pair) {
        if ($pair === '') {
            continue;
        }
        [$key, $value] = array_pad(explode('=', $pair, 2), 2, '');
        if (urldecode($key) === $name) {
            return urldecode($value);
        }
    }
    return null;
}

function orange_webhook_header(string $name): string
{
    $key = 'HTTP_' . strtoupper(str_replace('-', '_', $name));
    return trim((string) ($_SERVER[$key] ?? ''));
}

/** "ts=...,v1=..." -> ['ts' => ..., 'v1' => ...] */
function orange_webhook_signature_parts(string $header): array
{
    $parts = [];
    foreach (explode(',', $header) as $piece) {
        [$key, $value] = array_pad(explode('=', trim($piece), 2), 2, '');
        if ($key !== '') {
            $parts[strtolower(trim($key))] = trim($value);
        }
    }
    return $parts;
}

function orange_webhook_fresh(string $ts): bool
{
    if (preg_match('/^\d{9,14}$/', $ts) !== 1) {
        return false;
    }
    $seconds = (int) $ts;
    if ($seconds > 100000000000) {
        $seconds = intdiv($seconds, 1000); // veio em milissegundos
    }
    return abs(time() - $seconds) <= ORANGE_WEBHOOK_TOLERANCE_SECONDS;
}

/**
 * Assinatura do Mercado Pago: header x-signature "ts=<ts>,v1=<hmac>" e x-request-id.
 * Manifesto: "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" com HMAC-SHA256 do segredo.
 */
function orange_webhook_verify_mercadopago(string $secret, ?string $dataId): bool
{
    $parts = orange_webhook_signature_parts(orange_webhook_header('x-signature'));
    $ts = $parts['ts'] ?? '';
    $v1 = strtolower($parts['v1'] ?? '');
    // Sem checar a idade do ts: o Mercado Pago reenvia a mesma notificação por horas. Repetir uma notificação
    // antiga não faz mal, porque o status sempre vem da consulta à API dele e o evento é idempotente.
    if (preg_match('/^\d{9,14}$/', $ts) !== 1 || preg_match('/^[a-f0-9]{64}$/', $v1) !== 1) {
        return false;
    }
    $manifest = '';
    if ($dataId !== null && $dataId !== '') {
        $manifest .= 'id:' . (ctype_alnum($dataId) ? strtolower($dataId) : $dataId) . ';';
    }
    $requestId = orange_webhook_header('x-request-id');
    if ($requestId !== '') {
        $manifest .= 'request-id:' . $requestId . ';';
    }
    $manifest .= 'ts:' . $ts . ';';
    return hash_equals(hash_hmac('sha256', $manifest, $secret), $v1);
}

/** Formato genérico: header X-Orange-Signature "t=<unix>,v1=<hmac>" com HMAC-SHA256 de "<t>.<corpo cru>". */
function orange_webhook_verify_generic(string $secret, string $raw): bool
{
    $parts = orange_webhook_signature_parts(orange_webhook_header('x-orange-signature'));
    $ts = $parts['t'] ?? '';
    $v1 = strtolower($parts['v1'] ?? '');
    if ($ts === '' || preg_match('/^[a-f0-9]{64}$/', $v1) !== 1 || !orange_webhook_fresh($ts)) {
        return false;
    }
    return hash_equals(hash_hmac('sha256', $ts . '.' . $raw, $secret), $v1);
}

function orange_webhook_map_mercadopago_status(string $status): ?string
{
    return match ($status) {
        'approved' => 'PAID',
        'pending', 'in_process', 'authorized', 'in_mediation' => 'PENDING',
        'rejected', 'cancelled' => 'FAILED',
        'refunded', 'charged_back' => 'REFUNDED',
        default => null,
    };
}

/**
 * Chamada à API do Mercado Pago com o access token. Devolve [status HTTP, corpo decodificado ou null].
 * MERCADOPAGO_API_URL só existe para teste local (servidor falso); em produção fica o endereço oficial.
 */
function orange_mercadopago_request(string $method, string $path, ?array $body = null, ?string $idempotencyKey = null): array
{
    $token = orange_config('MERCADOPAGO_ACCESS_TOKEN');
    if ($token === '') {
        throw new OrangeApiError(503, 'O pagamento ainda não está configurado (falta MERCADOPAGO_ACCESS_TOKEN no servidor).');
    }
    $url = rtrim(orange_config('MERCADOPAGO_API_URL', 'https://api.mercadopago.com'), '/') . $path;
    $headers = ['Authorization: Bearer ' . $token, 'Accept: application/json'];
    $payload = null;
    if ($body !== null) {
        $payload = json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        $headers[] = 'Content-Type: application/json';
    }
    if ($idempotencyKey !== null) {
        $headers[] = 'X-Idempotency-Key: ' . $idempotencyKey;
    }
    if (function_exists('curl_init')) {
        $curl = curl_init($url);
        curl_setopt_array($curl, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_TIMEOUT => 15,
            CURLOPT_CONNECTTIMEOUT => 5,
        ] + ($payload !== null ? [CURLOPT_POSTFIELDS => $payload] : []));
        $response = curl_exec($curl);
        $status = (int) curl_getinfo($curl, CURLINFO_HTTP_CODE);
        unset($curl);
    } else {
        $context = stream_context_create(['http' => ['method' => $method, 'header' => implode("\r\n", $headers),
            'timeout' => 15, 'ignore_errors' => true] + ($payload !== null ? ['content' => $payload] : [])]);
        $response = @file_get_contents($url, false, $context);
        $status = 0;
        foreach ($http_response_header ?? [] as $line) {
            if (preg_match('#^HTTP/\S+\s+(\d{3})#', $line, $m) === 1) {
                $status = (int) $m[1];
            }
        }
    }
    $decoded = is_string($response) ? json_decode($response, true) : null;
    return [$status, is_array($decoded) ? $decoded : null];
}

/** Consulta o pagamento na API do Mercado Pago. Devolve [status, externalReference, amountCents, currency]. */
function orange_webhook_fetch_mercadopago(string $token, string $paymentId): array
{
    if (preg_match('/^\d{1,30}$/', $paymentId) !== 1) {
        throw new OrangeApiError(400, 'Id de pagamento inválido.');
    }
    [$status, $payment] = orange_mercadopago_request('GET', '/v1/payments/' . $paymentId);
    if ($status !== 200) {
        throw new OrangeApiError(502, 'O Mercado Pago não respondeu a consulta do pagamento (HTTP ' . $status . ').');
    }
    if (!is_array($payment)) {
        throw new OrangeApiError(502, 'O Mercado Pago devolveu uma resposta inválida.');
    }
    $amount = $payment['transaction_amount'] ?? null;
    return [
        (string) ($payment['status'] ?? ''),
        isset($payment['external_reference']) ? (string) $payment['external_reference'] : '',
        is_int($amount) || is_float($amount) ? (int) round($amount * 100) : null,
        isset($payment['currency_id']) ? strtoupper((string) $payment['currency_id']) : null,
    ];
}

function orange_webhook_finish(PDO $db, string $eventRowId, ?string $orderId, ?string $status, string $result, string $message, bool $processed = true): void
{
    $db->prepare('UPDATE payment_events SET orderId = ?, paymentStatus = ?, result = ?, message = ?, processedAt = ? WHERE id = ?')
        ->execute([$orderId, $status, $result, mb_substr($message, 0, 300), $processed ? orange_now() : null, $eventRowId]);
}

/** Aplica o status ao pedido (dentro de transação, com o pedido travado). Devolve [result, message, orderId]. */
function orange_webhook_apply(PDO $db, string $gateway, string $reference, string $externalId, string $status, ?int $amountCents, ?string $currency): array
{
    $db->beginTransaction();
    try {
        $order = null;
        if ($reference !== '') {
            $find = $db->prepare('SELECT * FROM orders WHERE id = ? OR code = ? LIMIT 1 FOR UPDATE');
            $find->execute([$reference, strtoupper($reference)]);
            $order = $find->fetch() ?: null;
        }
        if ($order === null && $externalId !== '') {
            $find = $db->prepare('SELECT * FROM orders WHERE paymentGateway = ? AND paymentExternalId = ? LIMIT 1 FOR UPDATE');
            $find->execute([$gateway, $externalId]);
            $order = $find->fetch() ?: null;
        }
        if ($order === null) {
            $db->rollBack();
            return ['no_order', 'Nenhum pedido com a referência "' . mb_substr($reference, 0, 60) . '".', null];
        }
        $orderId = (string) $order['id'];
        if (!empty($order['paymentExternalId']) && $externalId !== '' && $order['paymentExternalId'] !== $externalId
            && $order['paymentStatus'] === 'PAID') {
            $db->rollBack();
            return ['ignored', 'Pedido já pago por outro pagamento (' . $order['paymentExternalId'] . ').', $orderId];
        }
        if ($status === 'PAID') {
            if ($amountCents !== null && $amountCents < (int) $order['totalCents']) {
                $db->rollBack();
                return ['amount_mismatch', 'Valor pago (' . $amountCents . ' centavos) menor que o total do pedido (' . $order['totalCents'] . ').', $orderId];
            }
            if ($currency !== null && $currency !== '' && $currency !== strtoupper((string) $order['currency'])) {
                $db->rollBack();
                return ['amount_mismatch', 'Moeda do pagamento (' . $currency . ') diferente da do pedido.', $orderId];
            }
        }
        $current = (string) $order['paymentStatus'];
        if ($current === $status) {
            // Mesmo status: só completa o id externo, se faltava.
            if (empty($order['paymentExternalId']) && $externalId !== '') {
                $db->prepare('UPDATE orders SET paymentGateway = ?, paymentExternalId = ?, updatedAt = ? WHERE id = ?')
                    ->execute([$gateway, $externalId, orange_now(), $orderId]);
            }
            $db->commit();
            return ['unchanged', 'Pedido já estava como ' . $status . '.', $orderId];
        }
        if (!in_array($status, ORANGE_ORDER_PAYMENT_FLOW[$current] ?? [], true)) {
            $db->rollBack();
            return ['ignored', "Mudança de {$current} para {$status} ignorada (notificação fora de ordem).", $orderId];
        }
        $now = orange_now();
        $db->prepare(
            'UPDATE orders SET paymentStatus = ?, paymentGateway = ?, paymentExternalId = COALESCE(?, paymentExternalId),
             paidAt = CASE WHEN ? = \'PAID\' AND paidAt IS NULL THEN ? ELSE paidAt END, updatedAt = ? WHERE id = ?',
        )->execute([$status, $gateway, $externalId !== '' ? $externalId : null, $status, $now, $now, $orderId]);
        $foundersNumber = null;
        if ($status === 'PAID') {
            orange_order_redeem_coupon($db, $order);
            $foundersNumber = orange_order_assign_founders_number($db, $order);
        }
        $db->commit();
        orange_audit(['id' => null, 'email' => ORANGE_WEBHOOK_ACTOR_PREFIX . $gateway], 'order.payment_webhook', 'order', $orderId, [
            'codigo' => $order['code'], 'de' => $current, 'para' => $status, 'idExterno' => $externalId, 'numeroFounders' => $foundersNumber,
        ]);
        if ($status === 'PAID') {
            orange_order_send_paid_email($db, $orderId);
        }
        return ['applied', "Pagamento {$current} → {$status}.", $orderId];
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
}

function orange_payments_webhook(): never
{
    $gateway = strtolower((string) ($_GET['gateway'] ?? 'mercadopago'));
    if (!in_array($gateway, ['mercadopago', 'generic'], true)) {
        orange_fail(400, 'Gateway desconhecido.');
    }
    $secret = orange_config($gateway === 'mercadopago' ? 'MERCADOPAGO_WEBHOOK_SECRET' : 'ORANGE_PAYMENTS_WEBHOOK_SECRET');
    if ($secret === '') {
        orange_fail(503, 'O webhook de pagamento ainda não foi configurado no servidor.');
    }
    $raw = file_get_contents('php://input');
    $raw = is_string($raw) ? $raw : '';
    if (strlen($raw) > 65536) {
        orange_fail(413, 'Notificação grande demais.');
    }
    $body = $raw === '' ? [] : json_decode($raw, true, 16);
    if (!is_array($body)) {
        $body = [];
    }

    if ($gateway === 'mercadopago') {
        $dataId = orange_webhook_query_param('data.id');
        if ($dataId === null && is_array($body['data'] ?? null) && isset($body['data']['id'])) {
            $dataId = (string) $body['data']['id'];
        }
        if (!orange_webhook_verify_mercadopago($secret, $dataId)) {
            orange_fail(401, 'Assinatura inválida.');
        }
        $type = (string) ($body['type'] ?? orange_webhook_query_param('type') ?? '');
        $eventId = isset($body['id']) && (is_string($body['id']) || is_int($body['id']))
            ? (string) $body['id']
            : $type . ':' . ($dataId ?? '') . ':' . orange_webhook_header('x-request-id');
        $externalId = (string) ($dataId ?? '');
        $eventType = mb_substr($type . (isset($body['action']) ? '/' . (string) $body['action'] : ''), 0, 60);
    } else {
        if (!orange_webhook_verify_generic($secret, $raw)) {
            orange_fail(401, 'Assinatura inválida.');
        }
        $eventId = is_string($body['eventId'] ?? null) ? trim($body['eventId']) : '';
        if ($eventId === '') {
            orange_fail(400, 'Envie eventId para a notificação ser idempotente.');
        }
        $type = 'payment';
        $externalId = is_string($body['externalId'] ?? null) ? trim($body['externalId']) : '';
        $eventType = 'generic';
    }
    $eventId = mb_substr($eventId, 0, 191);
    $externalId = mb_substr($externalId, 0, 120);

    $db = orange_db();
    $eventRowId = orange_uuid();
    try {
        $db->prepare('INSERT INTO payment_events (id, gateway, eventId, eventType, externalId, createdAt) VALUES (?, ?, ?, ?, ?, ?)')
            ->execute([$eventRowId, $gateway, $eventId, $eventType, $externalId ?: null, orange_now()]);
    } catch (PDOException $error) {
        if ((string) ($error->errorInfo[0] ?? '') !== '23000') {
            throw $error;
        }
        $existing = $db->prepare('SELECT id, processedAt, result FROM payment_events WHERE gateway = ? AND eventId = ? LIMIT 1');
        $existing->execute([$gateway, $eventId]);
        $row = $existing->fetch();
        if (is_array($row) && $row['processedAt'] !== null) {
            orange_json(200, ['ok' => true, 'duplicate' => true, 'result' => $row['result']]);
        }
        // Chegou antes e não terminou (ex.: consulta ao gateway falhou): tenta de novo.
        $eventRowId = (string) ($row['id'] ?? $eventRowId);
    }

    if ($gateway === 'mercadopago') {
        if ($type !== 'payment' || $externalId === '') {
            orange_webhook_finish($db, $eventRowId, null, null, 'ignored', 'Tipo de notificação sem efeito em pedidos: ' . ($type ?: '?') . '.');
            orange_json(200, ['ok' => true, 'result' => 'ignored']);
        }
        $token = orange_config('MERCADOPAGO_ACCESS_TOKEN');
        if ($token === '') {
            // Sem o token não dá para saber o status; fica guardado e o Mercado Pago reenvia.
            orange_webhook_finish($db, $eventRowId, null, null, 'waiting_token', 'MERCADOPAGO_ACCESS_TOKEN não configurado.', false);
            orange_fail(503, 'Falta configurar o acesso à API do Mercado Pago no servidor.');
        }
        try {
            [$gatewayStatus, $reference, $amountCents, $currency] = orange_webhook_fetch_mercadopago($token, $externalId);
        } catch (OrangeApiError $error) {
            orange_webhook_finish($db, $eventRowId, null, null, 'error', $error->getMessage(), false);
            throw $error;
        }
        $status = orange_webhook_map_mercadopago_status($gatewayStatus);
        if ($status === null) {
            orange_webhook_finish($db, $eventRowId, null, null, 'ignored', 'Status do Mercado Pago sem correspondência: ' . $gatewayStatus . '.');
            orange_json(200, ['ok' => true, 'result' => 'ignored']);
        }
    } else {
        $status = is_string($body['status'] ?? null) ? strtoupper(trim($body['status'])) : '';
        if (!isset(ORANGE_ORDER_PAYMENT_STATUSES[$status])) {
            // Não fica como processado: o remetente pode corrigir e reenviar com o mesmo eventId.
            orange_webhook_finish($db, $eventRowId, null, null, 'invalid', 'Status inválido.', false);
            orange_fail(400, 'status precisa ser PENDING, PAID, FAILED ou REFUNDED.');
        }
        $reference = is_string($body['orderId'] ?? null) ? trim($body['orderId']) : (is_string($body['reference'] ?? null) ? trim($body['reference']) : '');
        $amountCents = is_int($body['amountCents'] ?? null) ? $body['amountCents'] : null;
        $currency = is_string($body['currency'] ?? null) ? strtoupper(trim($body['currency'])) : null;
    }

    [$result, $message, $orderId] = orange_webhook_apply($db, $gateway, mb_substr($reference, 0, 191), $externalId, $status, $amountCents, $currency);
    orange_webhook_finish($db, $eventRowId, $orderId, $status, $result, $message);
    if ($result === 'amount_mismatch') {
        error_log('Orange payments: ' . $message . ' (pedido ' . ($orderId ?? '?') . ').');
    }
    // 200 mesmo sem pedido: reenviar não vai fazer o pedido aparecer, e o evento fica registrado para conferência.
    orange_json(200, ['ok' => true, 'result' => $result]);
}

// ---------------------------------------------------------------------------------------------
// Rotas
// ---------------------------------------------------------------------------------------------

function orange_orders_route(string $method, string $path): bool
{
    if ($path === '/api/payments/webhook') {
        if ($method !== 'POST') {
            orange_fail(405, 'Use POST.');
        }
        orange_payments_webhook();
    }

    if ($path !== '/api/admin/orders' && !str_starts_with($path, '/api/admin/orders/')) {
        return false;
    }
    $admin = orange_require_permission('orders.manage');
    $db = orange_db();

    if ($path === '/api/admin/orders') {
        if ($method !== 'GET') {
            orange_fail(405, 'Método não permitido.');
        }
        orange_orders_list($db);
    }

    if (preg_match('#^/api/admin/orders/([^/]+)(/deliver)?$#', $path, $match) !== 1) {
        orange_fail(404, 'Rota não encontrada.');
    }
    $id = $match[1];
    if (!orange_valid_uuid($id)) {
        orange_fail(404, 'Pedido não encontrado.');
    }
    if (($match[2] ?? '') === '/deliver') {
        if ($method !== 'POST') {
            orange_fail(405, 'Método não permitido.');
        }
        orange_orders_update($db, $admin, $id, [], true);
    }
    if ($method === 'GET') {
        orange_json(200, ['order' => orange_order_detail($db, $id)]);
    }
    if ($method === 'PATCH') {
        orange_orders_update($db, $admin, $id, orange_body(), false);
    }
    orange_fail(405, 'Método não permitido.');
}
