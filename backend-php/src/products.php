<?php

declare(strict_types=1);

// Loja da pré-venda (Kit Founders): produto editável no painel, checkout com Mercado Pago e "meus pedidos".
// Público:
//   GET    /api/products/{slug}               produto (preço, parcelas, à venda, vendidos, imagem)
//   GET    /api/products/{slug}/image         imagem do produto (guardada no banco)
// Cliente logado:
//   POST   /api/checkout                      {product, pickupPoint (slug), couponCode?, phone?} -> {order, checkoutUrl}
//   GET    /api/orders/mine                   pedidos do cliente
// Painel (permissão products.manage, tudo vai para a auditoria):
//   GET    /api/admin/products/{slug}
//   PATCH  /api/admin/products/{slug}         {name?, description?, priceCents?, maxInstallments?, active?, stockLimit?}
//   POST   /api/admin/products/{slug}/image   corpo = o arquivo da imagem (JPEG, PNG ou WebP, até 3 MB)
//   DELETE /api/admin/products/{slug}/image
// O pagamento é confirmado pelo webhook em orders.php (external_reference = id do pedido).
// Precisa no orange-config.php: MERCADOPAGO_ACCESS_TOKEN e MERCADOPAGO_WEBHOOK_SECRET.

const ORANGE_PRODUCT_IMAGE_TYPES = [IMAGETYPE_JPEG => 'image/jpeg', IMAGETYPE_PNG => 'image/png', IMAGETYPE_WEBP => 'image/webp'];
const ORANGE_PRODUCT_IMAGE_MAX_BYTES = 3145728;
// Pedido aguardando pagamento segura a unidade por este tempo; depois disso, se não pagou, volta para a venda.
const ORANGE_PRODUCT_RESERVE_MINUTES = 30;
const ORANGE_CHECKOUT_LINK_HOURS = 24;

function orange_product_sku(string $slug): string
{
    if (preg_match('/^[a-z0-9]+(?:-[a-z0-9]+){0,5}$/', $slug) !== 1 || strlen($slug) > 40) {
        orange_fail(404, 'Produto não encontrado.');
    }
    return strtoupper($slug);
}

function orange_product_find(PDO $db, string $sku, bool $lock = false): array
{
    $statement = $db->prepare(
        'SELECT id, sku, name, description, priceCents, maxInstallments, active, stockLimit, imageType, imageUpdatedAt, createdAt, updatedAt
         FROM products WHERE sku = ? LIMIT 1' . ($lock ? ' FOR UPDATE' : ''),
    );
    $statement->execute([$sku]);
    $row = $statement->fetch();
    if (!$row) {
        orange_fail(404, 'Produto não encontrado.');
    }
    return $row;
}

/** [pagos, reservados]: reservados = aguardando pagamento há menos de ORANGE_PRODUCT_RESERVE_MINUTES. */
function orange_product_counts(PDO $db, string $sku): array
{
    $statement = $db->prepare(
        "SELECT
           COALESCE(SUM(CASE WHEN paymentStatus = 'PAID' THEN 1 ELSE 0 END), 0) AS paid,
           COALESCE(SUM(CASE WHEN paymentStatus = 'PENDING' AND createdAt > ? THEN 1 ELSE 0 END), 0) AS reserved
         FROM orders WHERE items LIKE ?",
    );
    $since = gmdate('Y-m-d H:i:s', time() - ORANGE_PRODUCT_RESERVE_MINUTES * 60);
    $statement->execute([$since, '%"sku":' . json_encode($sku) . '%']);
    $row = $statement->fetch() ?: ['paid' => 0, 'reserved' => 0];
    return [(int) $row['paid'], (int) $row['reserved']];
}

/**
 * Pedidos aguardando pagamento que seguram um uso do cupom: criados há menos de ORANGE_PRODUCT_RESERVE_MINUTES e ainda
 * sem uso registrado (o uso só entra quando o pagamento confirma). Devolve [todos, os deste cliente].
 * Sem isso, um cupom de uso limitado valeria em quantos pedidos abertos a pessoa criasse antes de pagar o primeiro.
 */
function orange_coupon_open_holds(PDO $db, string $couponId, string $customerId): array
{
    $statement = $db->prepare(
        "SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN userId = ? THEN 1 ELSE 0 END), 0) AS mine
         FROM orders WHERE couponId = ? AND paymentStatus = 'PENDING' AND createdAt > ?",
    );
    $since = gmdate('Y-m-d H:i:s', time() - ORANGE_PRODUCT_RESERVE_MINUTES * 60);
    $statement->execute([$customerId, $couponId, $since]);
    $row = $statement->fetch() ?: ['total' => 0, 'mine' => 0];
    return [(int) $row['total'], (int) $row['mine']];
}

function orange_product_image_url(array $row): ?string
{
    if (empty($row['imageType'])) {
        return null;
    }
    $base = rtrim(orange_config('API_URL', 'https://api-app.bebaorange.com'), '/');
    $version = orange_timestamp((string) $row['imageUpdatedAt']);
    return $base . '/api/products/' . strtolower((string) $row['sku']) . '/image?v=' . $version;
}

function orange_product_payload(PDO $db, array $row, bool $admin = false): array
{
    [$paid, $reserved] = orange_product_counts($db, (string) $row['sku']);
    $limit = $row['stockLimit'] === null ? null : (int) $row['stockLimit'];
    $soldOut = $limit !== null && $paid + $reserved >= $limit;
    $payload = [
        'sku' => $row['sku'],
        'slug' => strtolower((string) $row['sku']),
        'name' => $row['name'],
        'description' => $row['description'],
        'priceCents' => (int) $row['priceCents'],
        'maxInstallments' => (int) $row['maxInstallments'],
        'available' => (int) $row['active'] === 1 && !$soldOut,
        'onSale' => (int) $row['active'] === 1,
        'soldOut' => $soldOut,
        'stockLimit' => $limit,
        'sold' => $paid,
        // Próximo número da Founders Edition livre (os números saem na ordem de pagamento confirmado).
        'nextNumber' => (int) $db->query('SELECT COALESCE(MAX(foundersNumber), 0) + 1 FROM orders')->fetchColumn(),
        'imageUrl' => orange_product_image_url($row),
    ];
    if ($admin) {
        $payload['reserved'] = $reserved;
        $payload['updatedAt'] = orange_iso_date($row['updatedAt']);
        $payload['paymentReady'] = orange_config('MERCADOPAGO_ACCESS_TOKEN') !== '';
        $payload['webhookReady'] = orange_config('MERCADOPAGO_WEBHOOK_SECRET') !== '';
    }
    return $payload;
}

function orange_product_input(array $body, array $current): array
{
    $changes = [];
    if (array_key_exists('name', $body)) {
        $name = orange_string($body, 'name');
        if (orange_text_length($name) < 2 || orange_text_length($name) > 120) {
            orange_fail(400, 'O nome precisa ter entre 2 e 120 caracteres.');
        }
        $changes['name'] = $name;
    }
    if (array_key_exists('description', $body)) {
        $description = orange_string($body, 'description');
        if (orange_text_length($description) > 2000) {
            orange_fail(400, 'A descrição pode ter no máximo 2.000 caracteres.');
        }
        $changes['description'] = $description === '' ? null : $description;
    }
    if (array_key_exists('priceCents', $body)) {
        $price = $body['priceCents'];
        if (!is_int($price) || $price < 100 || $price > 10000000) {
            orange_fail(400, 'O preço precisa ficar entre R$ 1,00 e R$ 100.000,00.');
        }
        $changes['priceCents'] = $price;
    }
    if (array_key_exists('maxInstallments', $body)) {
        $installments = $body['maxInstallments'];
        if (!is_int($installments) || $installments < 1 || $installments > 12) {
            orange_fail(400, 'As parcelas precisam ficar entre 1 e 12.');
        }
        $changes['maxInstallments'] = $installments;
    }
    if (array_key_exists('active', $body)) {
        if (!is_bool($body['active'])) {
            orange_fail(400, 'Informe se o produto está à venda (sim ou não).');
        }
        $changes['active'] = $body['active'] ? 1 : 0;
    }
    if (array_key_exists('stockLimit', $body)) {
        $limit = $body['stockLimit'];
        if ($limit !== null && (!is_int($limit) || $limit < 1 || $limit > 1000000)) {
            orange_fail(400, 'O limite precisa ser um número a partir de 1, ou vazio para não ter limite.');
        }
        $changes['stockLimit'] = $limit;
    }
    if ($changes === []) {
        orange_fail(400, 'Nada para alterar.');
    }
    // Só o que mudou de verdade (o banco devolve números como texto: compara como texto, com null à parte).
    return array_filter($changes, static fn($value, string $key): bool
        => ($value === null) !== ($current[$key] === null) || (string) $value !== (string) $current[$key], ARRAY_FILTER_USE_BOTH);
}

function orange_product_image_serve(PDO $db, string $sku): never
{
    $statement = $db->prepare('SELECT imageData, imageType FROM products WHERE sku = ? LIMIT 1');
    $statement->execute([$sku]);
    $row = $statement->fetch();
    if (!$row || empty($row['imageData'])) {
        orange_fail(404, 'Imagem não encontrada.');
    }
    http_response_code(200);
    header('Content-Type: ' . $row['imageType']);
    header('Content-Length: ' . strlen((string) $row['imageData']));
    header('Cache-Control: public, max-age=86400');
    header('X-Content-Type-Options: nosniff');
    echo $row['imageData'];
    exit;
}

function orange_product_image_upload(PDO $db, array $admin, array $product): never
{
    $raw = file_get_contents('php://input', false, null, 0, ORANGE_PRODUCT_IMAGE_MAX_BYTES + 1);
    if ($raw === false || $raw === '') {
        orange_fail(400, 'Envie o arquivo da imagem.');
    }
    if (strlen($raw) > ORANGE_PRODUCT_IMAGE_MAX_BYTES) {
        orange_fail(413, 'A imagem pode ter no máximo 3 MB.');
    }
    $info = @getimagesizefromstring($raw);
    $type = is_array($info) ? (ORANGE_PRODUCT_IMAGE_TYPES[$info[2]] ?? null) : null;
    if ($type === null) {
        orange_fail(415, 'Use uma imagem JPEG, PNG ou WebP.');
    }
    if ($info[0] < 200 || $info[1] < 200 || $info[0] > 6000 || $info[1] > 6000) {
        orange_fail(400, 'A imagem precisa ter entre 200 e 6.000 pixels de largura e de altura.');
    }
    $now = orange_now();
    $db->prepare('UPDATE products SET imageData = ?, imageType = ?, imageUpdatedAt = ?, updatedAt = ? WHERE id = ?')
        ->execute([$raw, $type, $now, $now, $product['id']]);
    orange_audit($admin, 'product.image', 'product', (string) $product['id'], [
        'produto' => $product['name'], 'tipo' => $type, 'tamanho' => $info[0] . 'x' . $info[1], 'bytes' => strlen($raw),
    ]);
    orange_json(200, ['product' => orange_product_payload($db, orange_product_find($db, (string) $product['sku']), true),
        'message' => 'Imagem atualizada.']);
}

// ---------------------------------------------------------------------------------------------
// Checkout
// ---------------------------------------------------------------------------------------------

/** Cria a preferência de pagamento no Mercado Pago e devolve o link do checkout. */
function orange_checkout_preference(array $order, array $product, array $customer): array
{
    $origin = orange_origin();
    $api = rtrim(orange_config('API_URL', 'https://api-app.bebaorange.com'), '/');
    $back = $origin . '/kit-founders/pedido/?codigo=' . rawurlencode((string) $order['code']);
    [$status, $response] = orange_mercadopago_request('POST', '/checkout/preferences', [
        'items' => [[
            'id' => $product['sku'],
            'title' => $product['name'],
            'description' => 'Pedido ' . $order['code'],
            'quantity' => 1,
            'currency_id' => 'BRL',
            'unit_price' => round(((int) $order['totalCents']) / 100, 2),
        ]],
        'payer' => array_filter(['email' => $customer['email'], 'name' => $customer['name'] ?: null]),
        'external_reference' => $order['id'],
        'notification_url' => $api . '/api/payments/webhook?gateway=mercadopago',
        'back_urls' => ['success' => $back, 'pending' => $back, 'failure' => $back],
        'auto_return' => 'approved',
        'payment_methods' => ['installments' => (int) $product['maxInstallments']],
        'statement_descriptor' => 'ORANGE',
        'metadata' => ['order_code' => $order['code']],
    ], (string) $order['id']);
    if (!in_array($status, [200, 201], true) || !is_array($response)) {
        throw new OrangeApiError(502, 'O Mercado Pago não gerou o link de pagamento agora (HTTP ' . $status . '). Tente de novo em instantes.');
    }
    // Credencial de teste (TEST-...) abre o checkout de teste; a de produção, o checkout real.
    $test = str_starts_with(orange_config('MERCADOPAGO_ACCESS_TOKEN'), 'TEST-');
    $url = (string) ($test ? ($response['sandbox_init_point'] ?? '') : ($response['init_point'] ?? ''));
    if (preg_match('#^https://#', $url) !== 1 || strlen($url) > 500) {
        throw new OrangeApiError(502, 'O Mercado Pago devolveu um link de pagamento inválido.');
    }
    return [$url, (string) ($response['id'] ?? '')];
}

function orange_checkout_create(): never
{
    $customer = orange_auth_user(false);
    if (($customer['role'] ?? '') !== 'CUSTOMER') {
        orange_fail(403, 'A compra é feita com uma conta de cliente. Saia da conta da equipe e entre como cliente.');
    }
    orange_rate_limit('checkout:' . $customer['id'], 10, 600);
    if (orange_config('MERCADOPAGO_ACCESS_TOKEN') === '') {
        orange_fail(503, 'O pagamento ainda não está disponível. Tente de novo mais tarde.');
    }
    $body = orange_body();
    $sku = orange_product_sku(strtolower(orange_string($body, 'product') ?: 'kit-founders'));
    // O site conhece o ponto pelo slug (a lista pública não expõe o id).
    $pickupSlug = strtolower(orange_string($body, 'pickupPoint'));
    if (preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/', $pickupSlug) !== 1 || strlen($pickupSlug) > 80) {
        orange_fail(400, 'Escolha o ponto onde você vai retirar o kit.');
    }
    $phone = preg_replace('/[^\d+() -]/', '', orange_string($body, 'phone')) ?? '';
    if ($phone !== '' && (strlen(preg_replace('/\D/', '', $phone) ?? '') < 10 || strlen($phone) > 30)) {
        orange_fail(400, 'Confira o telefone: use DDD e número (ex.: 61 99999-9999).');
    }
    $couponCode = function_exists('orange_coupon_normalize_code')
        ? orange_coupon_normalize_code(orange_string($body, 'couponCode')) : '';

    $db = orange_db();
    $db->beginTransaction();
    try {
        // Trava o produto: duas compras ao mesmo tempo não passam do limite.
        $product = orange_product_find($db, $sku, true);
        if ((int) $product['active'] !== 1) {
            orange_fail(409, 'Este produto não está à venda agora.');
        }
        // Trava o cupom junto com o produto, antes da primeira leitura de contagem: leitura travada sempre vê o dado
        // mais recente, então duas compras ao mesmo tempo também não passam do limite de usos de um cupom.
        $coupon = null;
        if ($couponCode !== '') {
            $find = $db->prepare('SELECT * FROM coupons WHERE code = ? LIMIT 1 FOR UPDATE');
            $find->execute([$couponCode]);
            $coupon = $find->fetch() ?: null;
            if ($coupon === null) {
                orange_fail(422, 'Cupom não encontrado. Confira se digitou certo.');
            }
        }
        [$paid, $reserved] = orange_product_counts($db, $sku);
        if ($product['stockLimit'] !== null && $paid + $reserved >= (int) $product['stockLimit']) {
            orange_fail(409, 'Esgotado. Todas as unidades já foram vendidas ou estão reservadas.');
        }
        $point = $db->prepare('SELECT id, name FROM pickup_points WHERE slug = ? AND active = 1 AND publicVisible = 1 LIMIT 1');
        $point->execute([$pickupSlug]);
        $pointRow = $point->fetch();
        if (!$pointRow) {
            orange_fail(400, 'Esse ponto de retirada não está disponível. Escolha outro.');
        }
        $pickupPointId = (string) $pointRow['id'];

        $price = (int) $product['priceCents'];
        $discount = 0;
        if ($coupon !== null) {
            // O uso só é contado quando o pagamento confirma; até lá, cada pedido em aberto segura um uso do cupom.
            [$held, $heldMine] = orange_coupon_open_holds($db, (string) $coupon['id'], (string) $customer['id']);
            $problem = orange_coupon_checkout_problem(
                $coupon, orange_coupon_used($db, (string) $coupon['id']), $held, $heldMine, (string) $customer['id'],
                ORANGE_PRODUCT_RESERVE_MINUTES,
            );
            if ($problem !== null) {
                orange_fail(422, $problem);
            }
            $discount = (int) round($price * (int) $coupon['percentOff'] / 100);
            if ($price - $discount < 100) {
                orange_fail(422, 'Este cupom não pode ser usado neste produto.');
            }
        }

        $now = orange_now();
        $order = [
            'id' => orange_uuid(),
            'code' => orange_order_code($db),
            'totalCents' => $price - $discount,
        ];
        $items = json_encode([[
            'sku' => $product['sku'], 'name' => $product['name'], 'quantity' => 1, 'unitCents' => $price,
        ]], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        $db->prepare(
            'INSERT INTO orders (id, code, userId, customerName, customerEmail, customerPhone, items, subtotalCents, discountCents,
               shippingCents, totalCents, currency, couponId, couponCode, paymentStatus, paymentGateway, fulfillment, pickupPointId,
               deliveryStatus, createdAt, updatedAt)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, \'BRL\', ?, ?, \'PENDING\', \'mercadopago\', \'PICKUP\', ?, \'PENDING\', ?, ?)',
        )->execute([
            $order['id'], $order['code'], $customer['id'], $customer['name'] ?: null, $customer['email'], $phone ?: null, $items,
            $price, $discount, $order['totalCents'], $coupon['id'] ?? null, $coupon['code'] ?? null, $pickupPointId, $now, $now,
        ]);
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }

    // O link é gerado fora da transação (chamada de rede). Se falhar, o pedido fica como falhou e libera a unidade.
    try {
        [$checkoutUrl, $preferenceId] = orange_checkout_preference($order, $product, $customer);
    } catch (OrangeApiError $error) {
        $db->prepare('UPDATE orders SET paymentStatus = \'FAILED\', notes = ?, updatedAt = ? WHERE id = ?')
            ->execute(['Link de pagamento não gerado: ' . $error->getMessage(), orange_now(), $order['id']]);
        throw $error;
    }
    $db->prepare('UPDATE orders SET checkoutUrl = ?, updatedAt = ? WHERE id = ?')->execute([$checkoutUrl, orange_now(), $order['id']]);
    orange_audit(['id' => $customer['id'], 'email' => $customer['email']], 'order.checkout', 'order', $order['id'], [
        'codigo' => $order['code'], 'produto' => $product['sku'], 'total' => $order['totalCents'], 'cupom' => $coupon['code'] ?? null,
        'ponto' => $pointRow['name'], 'preferencia' => $preferenceId,
    ]);
    orange_json(201, ['order' => ['id' => $order['id'], 'code' => $order['code'], 'totalCents' => $order['totalCents']],
        'checkoutUrl' => $checkoutUrl]);
}

function orange_orders_mine(): never
{
    $customer = orange_auth_user(false);
    $db = orange_db();
    $statement = $db->prepare(
        'SELECT o.id, o.code, o.items, o.subtotalCents, o.discountCents, o.totalCents, o.couponCode, o.paymentStatus,
                o.deliveryStatus, o.checkoutUrl, o.createdAt, o.paidAt, o.deliveredAt, o.foundersNumber,
                p.name AS pointName, p.address AS pointAddress, p.neighborhood AS pointNeighborhood, p.city AS pointCity
         FROM orders o LEFT JOIN pickup_points p ON p.id = o.pickupPointId
         WHERE o.userId = ? ORDER BY o.createdAt DESC LIMIT 20',
    );
    $statement->execute([$customer['id']]);
    $linkUntil = time() - ORANGE_CHECKOUT_LINK_HOURS * 3600;
    $orders = array_map(static function (array $row) use ($linkUntil): array {
        $pending = $row['paymentStatus'] === 'PENDING' && orange_timestamp((string) $row['createdAt']) > $linkUntil;
        return [
            'id' => $row['id'],
            'code' => $row['code'],
            'items' => orange_order_items($row['items']),
            'subtotalCents' => (int) $row['subtotalCents'],
            'discountCents' => (int) $row['discountCents'],
            'totalCents' => (int) $row['totalCents'],
            'couponCode' => $row['couponCode'],
            'paymentStatus' => $row['paymentStatus'],
            'paymentLabel' => ORANGE_ORDER_PAYMENT_STATUSES[$row['paymentStatus']] ?? $row['paymentStatus'],
            'deliveryStatus' => $row['deliveryStatus'],
            'deliveryLabel' => ORANGE_ORDER_DELIVERY_STATUSES[$row['deliveryStatus']] ?? $row['deliveryStatus'],
            'checkoutUrl' => $pending ? $row['checkoutUrl'] : null,
            'pickupPoint' => $row['pointName'] === null ? null : [
                'name' => $row['pointName'],
                'address' => trim($row['pointAddress'] . ' · ' . $row['pointNeighborhood'] . ', ' . $row['pointCity'], ' ·,'),
            ],
            'createdAt' => orange_iso_date($row['createdAt']),
            'paidAt' => orange_iso_date($row['paidAt']),
            'foundersNumber' => $row['foundersNumber'] === null ? null : (int) $row['foundersNumber'],
            'deliveredAt' => orange_iso_date($row['deliveredAt']),
        ];
    }, $statement->fetchAll());
    orange_json(200, ['orders' => $orders]);
}

// ---------------------------------------------------------------------------------------------
// Rotas
// ---------------------------------------------------------------------------------------------

function orange_products_route(string $method, string $path): bool
{
    if ($path === '/api/checkout') {
        if ($method !== 'POST') {
            orange_fail(405, 'Use POST para comprar.');
        }
        orange_checkout_create();
    }
    if ($path === '/api/orders/mine') {
        if ($method !== 'GET') {
            orange_fail(405, 'Método não permitido.');
        }
        orange_orders_mine();
    }
    if (preg_match('#^/api/products/([^/]+)(/image)?$#', $path, $match) === 1) {
        if ($method !== 'GET') {
            orange_fail(405, 'Método não permitido.');
        }
        $db = orange_db();
        $sku = orange_product_sku($match[1]);
        if (!empty($match[2])) {
            orange_product_image_serve($db, $sku);
        }
        orange_json(200, ['product' => orange_product_payload($db, orange_product_find($db, $sku))]);
    }
    if (preg_match('#^/api/admin/products/([^/]+)(/image)?$#', $path, $match) !== 1) {
        return false;
    }
    $admin = orange_require_permission('products.manage');
    $db = orange_db();
    $product = orange_product_find($db, orange_product_sku($match[1]));
    if (!empty($match[2])) {
        if ($method === 'POST') {
            orange_product_image_upload($db, $admin, $product);
        }
        if ($method === 'DELETE') {
            $db->prepare('UPDATE products SET imageData = NULL, imageType = NULL, imageUpdatedAt = NULL, updatedAt = ? WHERE id = ?')
                ->execute([orange_now(), $product['id']]);
            orange_audit($admin, 'product.image_remove', 'product', (string) $product['id'], ['produto' => $product['name']]);
            orange_json(200, ['product' => orange_product_payload($db, orange_product_find($db, (string) $product['sku']), true),
                'message' => 'Imagem removida.']);
        }
        orange_fail(405, 'Método não permitido.');
    }
    if ($method === 'GET') {
        orange_json(200, ['product' => orange_product_payload($db, $product, true)]);
    }
    if ($method === 'PATCH') {
        $changes = orange_product_input(orange_body(), $product);
        if ($changes === []) {
            orange_json(200, ['product' => orange_product_payload($db, $product, true), 'message' => 'Nada mudou.']);
        }
        $sets = implode(', ', array_map(static fn(string $key): string => "`{$key}` = ?", array_keys($changes)));
        $db->prepare("UPDATE products SET {$sets}, updatedAt = ? WHERE id = ?")
            ->execute([...array_values($changes), orange_now(), $product['id']]);
        $details = [];
        foreach ($changes as $key => $value) {
            $details[$key] = ['de' => $product[$key], 'para' => $value];
        }
        orange_audit($admin, 'product.update', 'product', (string) $product['id'], ['produto' => $product['name']] + $details);
        orange_json(200, ['product' => orange_product_payload($db, orange_product_find($db, (string) $product['sku']), true),
            'message' => 'Produto atualizado.']);
    }
    orange_fail(405, 'Método não permitido.');
}
