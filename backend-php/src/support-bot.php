<?php

declare(strict_types=1);

// Bot de atendimento e configurações do suporte.
//
// O bot é por regras, sem IA: cada "resposta pronta" (intent) tem palavras-chave; a mensagem do cliente
// que bater com mais palavras recebe aquela resposta. Se nada bater, se o cliente pedir uma pessoa
// ou se o bot já respondeu demais, a conversa passa para a equipe (botState = HANDOFF).
// Quando alguém da equipe responde, o bot sai da conversa (botState = OFF).
//
// Painel:
//   GET    /api/admin/support/settings            configurações + respostas do bot   (support.configure)
//   PATCH  /api/admin/support/settings            só os campos enviados              (support.configure)
//   POST   /api/admin/support/intents             nova resposta do bot               (support.configure)
//   PATCH  /api/admin/support/intents/{id}                                           (support.configure)
//   DELETE /api/admin/support/intents/{id}                                           (support.configure)
//   POST   /api/admin/support/bot/test            {text, first} simula o bot, não grava (support.configure)
//   GET    /api/admin/support/quick-replies       respostas rápidas da equipe         (support.manage)
//   POST   /api/admin/support/quick-replies                                          (support.configure)
//   PATCH  /api/admin/support/quick-replies/{id}                                     (support.configure)
//   DELETE /api/admin/support/quick-replies/{id}                                     (support.configure)
//   GET    /api/admin/support/agents              quem pode atender                   (support.manage)
//   GET    /api/admin/support/stats?days=30       desempenho do atendimento           (support.manage)

const ORANGE_SUPPORT_DEFAULTS = [
    'botEnabled' => false,
    'botName' => 'Laranjinha',
    'greeting' => 'Oi, {nome}! Sou a Laranjinha, assistente da Orange. Seu protocolo é {protocolo}. Já vou te ajudando por aqui.',
    'followUpMessage' => 'Isso respondeu sua dúvida? Responda "sim" para encerrar ou "atendente" para falar com a equipe.',
    'noMatchMessage' => 'Não tenho uma resposta pronta para isso. Já chamei alguém da equipe, é só aguardar por aqui.',
    'handoffMessage' => 'Beleza! Passei sua conversa para a equipe Orange. Alguém responde por aqui em breve.',
    'resolvedMessage' => 'Que bom que ajudou! Marquei como resolvido. Se precisar de mais alguma coisa, é só responder aqui.',
    'outOfHoursMessage' => 'Agora estamos fora do horário de atendimento. Sua mensagem fica registrada e a equipe responde assim que voltar.',
    'handoffKeywords' => 'atendente, humano, pessoa, falar com alguem, nao, nao resolveu, nao ajudou, reclamacao',
    'confirmKeywords' => 'sim, resolveu, resolvido, ajudou, obrigado, obrigada, valeu, perfeito, era isso',
    'maxBotReplies' => 3,
    'outOfHoursAutoReply' => true,
    'autoAssignOnReply' => true,
    'autoCloseDays' => 7,
    'whatsappEnabled' => true,
    'emailNotifyEnabled' => true,
    'whatsappTemplate' => "Oi, {nome}! Aqui é {atendente}, da equipe Orange. Estou falando sobre o seu atendimento {protocolo}: \"{assunto}\".\n\nSua última mensagem: \"{ultima_mensagem}\"\n\nPodemos continuar por aqui?",
    'hours' => [
        'mon' => ['open' => '09:00', 'close' => '18:00'],
        'tue' => ['open' => '09:00', 'close' => '18:00'],
        'wed' => ['open' => '09:00', 'close' => '18:00'],
        'thu' => ['open' => '09:00', 'close' => '18:00'],
        'fri' => ['open' => '09:00', 'close' => '18:00'],
        'sat' => null,
        'sun' => null,
    ],
];

const ORANGE_SUPPORT_TEXT_FIELDS = [
    'greeting' => 'Saudação', 'followUpMessage' => 'Pergunta depois da resposta', 'noMatchMessage' => 'Sem resposta pronta',
    'handoffMessage' => 'Passando para a equipe', 'resolvedMessage' => 'Resolvido pelo bot', 'outOfHoursMessage' => 'Fora do horário',
];

function orange_support_settings(bool $refresh = false): array
{
    static $cache = null;
    if ($cache !== null && !$refresh) {
        return $cache;
    }
    $settings = ORANGE_SUPPORT_DEFAULTS;
    try {
        foreach (orange_db()->query('SELECT `key`, `value` FROM support_settings')->fetchAll() as $row) {
            if (array_key_exists($row['key'], $settings)) {
                $decoded = json_decode((string) $row['value'], true);
                if ($decoded !== null || $row['value'] === 'null') {
                    $settings[$row['key']] = $decoded;
                }
            }
        }
    } catch (PDOException $error) {
        // Antes da migration a tabela não existe: o atendimento segue com o padrão (bot desligado).
        error_log('Orange support settings: ' . $error->getCode());
    }
    $settings['hours'] = orange_pickup_decode_hours(json_encode($settings['hours']));
    return $cache = $settings;
}

function orange_support_bool(mixed $value, string $label): bool
{
    if (!is_bool($value)) {
        orange_fail(400, "{$label}: envie verdadeiro ou falso.");
    }
    return $value;
}

function orange_support_int(mixed $value, string $label, int $min, int $max): int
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

function orange_support_text(mixed $value, string $label, int $min, int $max): string
{
    $text = is_string($value) ? trim($value) : '';
    $length = orange_text_length($text);
    if ($length < $min || $length > $max) {
        orange_fail(400, "{$label}: use entre {$min} e {$max} caracteres.");
    }
    return $text;
}

function orange_support_whatsapp_template(mixed $value): string
{
    $text = orange_support_text($value, 'Mensagem do WhatsApp', 10, 1500);
    if (!str_contains($text, '{protocolo}')) {
        orange_fail(400, 'Mensagem do WhatsApp: inclua {protocolo}, é ele que liga a conversa ao chamado.');
    }
    return $text;
}

function orange_support_save_settings(array $admin, array $body): array
{
    $changes = [];
    foreach ($body as $key => $value) {
        $changes[$key] = match ($key) {
            'botEnabled' => orange_support_bool($value, 'Bot ligado'),
            'outOfHoursAutoReply' => orange_support_bool($value, 'Aviso fora do horário'),
            'autoAssignOnReply' => orange_support_bool($value, 'Assumir ao responder'),
            'whatsappEnabled' => orange_support_bool($value, 'Atendimento pelo WhatsApp'),
            'emailNotifyEnabled' => orange_support_bool($value, 'Avisar o cliente por e-mail'),
            'whatsappTemplate' => orange_support_whatsapp_template($value),
            'botName' => orange_support_text($value, 'Nome do bot', 2, 40),
            'greeting', 'followUpMessage', 'noMatchMessage', 'handoffMessage', 'resolvedMessage', 'outOfHoursMessage'
                => orange_support_text($value, ORANGE_SUPPORT_TEXT_FIELDS[$key], 2, 1000),
            'handoffKeywords' => orange_support_text($value, 'Palavras para chamar a equipe', 0, 500),
            'confirmKeywords' => orange_support_text($value, 'Palavras de "resolveu"', 0, 500),
            'maxBotReplies' => orange_support_int($value, 'Respostas do bot por conversa', 1, 10),
            'autoCloseDays' => orange_support_int($value, 'Encerrar resolvidos após', 0, 90),
            'hours' => orange_pickup_normalize_hours($value),
            default => orange_fail(400, 'Configuração desconhecida: ' . $key . '.'),
        };
    }
    if ($changes === []) {
        orange_fail(400, 'Nenhuma configuração enviada.');
    }
    $upsert = orange_db()->prepare(
        'INSERT INTO support_settings (`key`, `value`, updatedAt, updatedBy) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE `value` = VALUES(`value`), updatedAt = VALUES(updatedAt), updatedBy = VALUES(updatedBy)',
    );
    foreach ($changes as $key => $value) {
        $upsert->execute([$key, json_encode($value, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR), orange_now(), $admin['id']]);
    }
    orange_audit($admin, 'support.settings', 'support', null, ['campos' => array_keys($changes)]);
    return orange_support_settings(true);
}

// ---------------------------------------------------------------------------------------------
// Entendendo a mensagem
// ---------------------------------------------------------------------------------------------

/** minúsculas, sem acento e só letras/números separados por um espaço. */
function orange_support_normalize(string $text): string
{
    $text = mb_strtolower($text, 'UTF-8');
    $text = strtr($text, [
        'á' => 'a', 'à' => 'a', 'â' => 'a', 'ã' => 'a', 'ä' => 'a', 'é' => 'e', 'è' => 'e', 'ê' => 'e', 'ë' => 'e',
        'í' => 'i', 'ì' => 'i', 'î' => 'i', 'ï' => 'i', 'ó' => 'o', 'ò' => 'o', 'ô' => 'o', 'õ' => 'o', 'ö' => 'o',
        'ú' => 'u', 'ù' => 'u', 'û' => 'u', 'ü' => 'u', 'ç' => 'c', 'ñ' => 'n',
    ]);
    $text = preg_replace('/[^a-z0-9%]+/u', ' ', $text) ?? '';
    return trim($text);
}

/** "cupom, primeira compra" => ['cupom', 'primeira compra'] já normalizadas. */
function orange_support_keywords(string $list): array
{
    $keywords = [];
    foreach (preg_split('/[,;\n]+/', $list) ?: [] as $item) {
        $normalized = orange_support_normalize($item);
        if ($normalized !== '') {
            $keywords[$normalized] = true;
        }
    }
    return array_keys($keywords);
}

/** Pontuação = soma do tamanho das palavras-chave que aparecem inteiras no texto. */
function orange_support_score(string $normalizedText, array $keywords): int
{
    $haystack = ' ' . $normalizedText . ' ';
    $score = 0;
    foreach ($keywords as $keyword) {
        if (str_contains($haystack, ' ' . $keyword . ' ')) {
            $score += strlen($keyword);
        }
    }
    return $score;
}

function orange_support_intents(bool $activeOnly): array
{
    try {
        $sql = 'SELECT * FROM support_bot_intents' . ($activeOnly ? ' WHERE active = true' : '') . ' ORDER BY sortOrder ASC, createdAt ASC';
        return orange_db()->query($sql)->fetchAll();
    } catch (PDOException) {
        return [];
    }
}

function orange_support_best_intent(string $text, array $intents): ?array
{
    $normalized = orange_support_normalize($text);
    $best = null;
    $bestScore = 0;
    foreach ($intents as $intent) {
        $score = orange_support_score($normalized, orange_support_keywords((string) $intent['keywords']));
        if ($score > $bestScore) {
            $best = $intent;
            $bestScore = $score;
        }
    }
    return $best;
}

function orange_support_fill(string $template, string $firstName, string $protocol = ''): string
{
    $name = $firstName !== '' ? $firstName : 'tudo bem';
    $text = str_replace(['{nome}', '{Nome}'], $name, $template);
    if ($protocol !== '') {
        $text = str_replace('{protocolo}', $protocol, $text);
    }
    // "Oi, tudo bem!" fica estranho: sem nome, tira a vírgula do cumprimento.
    return $firstName === '' ? str_replace(['Oi, tudo bem!', 'Olá, tudo bem!'], ['Oi!', 'Olá!'], $text) : $text;
}

/**
 * Decide o que o bot faz, sem gravar nada (o painel usa o mesmo caminho para simular).
 * $botReplies = quantas respostas o bot já deu nesta conversa.
 * Devolve ['action' => answer|resolve|handoff, 'messages' => string[], 'intent' => ?array, 'outOfHours' => bool].
 */
function orange_support_bot_decide(array $settings, string $text, bool $isFirst, int $botReplies, string $firstName, ?bool $openNow = null, ?array $intents = null): array
{
    $openNow ??= orange_support_open_state($settings)['openNow'];
    $outOfHours = $openNow === false;
    $normalized = orange_support_normalize($text);
    $messages = $isFirst ? [orange_support_fill($settings['greeting'], $firstName)] : [];
    $handoff = static function (string $message) use (&$messages, $settings, $outOfHours, $firstName): array {
        $messages[] = orange_support_fill($message, $firstName);
        if ($outOfHours) {
            $messages[] = orange_support_fill($settings['outOfHoursMessage'], $firstName);
        }
        return ['action' => 'handoff', 'messages' => $messages, 'intent' => null, 'outOfHours' => $outOfHours];
    };

    if (!$isFirst) {
        if (orange_support_score($normalized, orange_support_keywords($settings['handoffKeywords'])) > 0) {
            return $handoff($settings['handoffMessage']);
        }
        if (orange_support_score($normalized, orange_support_keywords($settings['confirmKeywords'])) > 0) {
            return ['action' => 'resolve', 'messages' => [orange_support_fill($settings['resolvedMessage'], $firstName)], 'intent' => null, 'outOfHours' => $outOfHours];
        }
    }
    if ($botReplies >= (int) $settings['maxBotReplies']) {
        return $handoff($settings['handoffMessage']);
    }
    $intent = orange_support_best_intent($text, $intents ?? orange_support_intents(true));
    if ($intent === null) {
        return $handoff($settings['noMatchMessage']);
    }
    $messages[] = orange_support_fill((string) $intent['answer'], $firstName);
    $messages[] = orange_support_fill($settings['followUpMessage'], $firstName);
    return ['action' => 'answer', 'messages' => $messages, 'intent' => $intent, 'outOfHours' => $outOfHours];
}

/** Roda o bot depois que o cliente escreveu. Uma falha aqui nunca derruba a mensagem do cliente. */
function orange_support_bot_after_customer(string $ticketId, array $customer, string $text, bool $isFirst): void
{
    try {
        $settings = orange_support_settings();
        $db = orange_db();
        $firstName = orange_first_name($customer['name'] ?? null);
        $ticket = orange_ticket_find($ticketId);

        if (($ticket['botState'] ?? 'OFF') !== 'ACTIVE') {
            // Bot desligado: no máximo avisa, na abertura, que está fora do horário.
            if ($isFirst && $settings['outOfHoursAutoReply'] && orange_support_open_state($settings)['openNow'] === false) {
                orange_ticket_insert_message($db, $ticketId, null, 'SYSTEM', orange_support_fill($settings['outOfHoursMessage'], $firstName, (string) ($ticket['protocol'] ?? '')), orange_now_offset(10));
                orange_ticket_touch($db, $ticketId, ['customerReadAt' => orange_now_offset(12)]);
            }
            return;
        }

        $count = $db->prepare('SELECT COUNT(*) FROM ticket_messages WHERE ticketId = ? AND kind = \'BOT\'');
        $count->execute([$ticketId]);
        $botMessages = (int) $count->fetchColumn();
        // Cada resposta do bot gera 2 mensagens (resposta + pergunta); a saudação conta como meia.
        $botReplies = intdiv(max(0, $botMessages - 1), 2);
        $decision = orange_support_bot_decide($settings, $text, $isFirst, $botReplies, $firstName);
        $protocol = (string) ($ticket['protocol'] ?? '');
        $decision['messages'] = array_map(static fn(string $message): string => str_replace('{protocolo}', $protocol, $message), $decision['messages']);

        $db->beginTransaction();
        foreach ($decision['messages'] as $index => $message) {
            orange_ticket_insert_message($db, $ticketId, null, 'BOT', $message, orange_now_offset(10 + $index * 2));
        }
        $after = orange_now_offset(10 + count($decision['messages']) * 2);
        // O cliente recebe as respostas do bot na própria resposta do envio: já contam como lidas.
        $set = ['updatedAt' => $after, 'customerReadAt' => $after];
        if ($decision['action'] === 'handoff') {
            $set['botState'] = 'HANDOFF';
        } elseif ($decision['action'] === 'resolve') {
            $set['botState'] = 'OFF';
            $set['status'] = 'RESOLVED';
        }
        orange_ticket_touch($db, $ticketId, $set);
        if ($decision['intent'] !== null) {
            $hit = $db->prepare('UPDATE support_bot_intents SET hits = hits + 1 WHERE id = ?');
            $hit->execute([$decision['intent']['id']]);
        }
        $db->commit();
    } catch (Throwable $error) {
        if (orange_db()->inTransaction()) {
            orange_db()->rollBack();
        }
        error_log('Orange support bot: ' . get_class($error) . ': ' . $error->getMessage());
    }
}

function orange_support_open_state(array $settings): array
{
    return orange_pickup_open_state($settings['hours']);
}

function orange_support_public_info(): array
{
    $settings = orange_support_settings();
    $state = orange_support_open_state($settings);
    return [
        'botEnabled' => (bool) $settings['botEnabled'],
        'botName' => $settings['botName'],
        'openNow' => $state['openNow'],
        'nextChange' => $state['nextChange'],
        'week' => orange_pickup_week($settings['hours']),
    ];
}

// ---------------------------------------------------------------------------------------------
// Respostas do bot, respostas rápidas e equipe
// ---------------------------------------------------------------------------------------------

function orange_support_intent_payload(array $row): array
{
    return [
        'id' => $row['id'],
        'title' => $row['title'],
        'keywords' => $row['keywords'],
        'answer' => $row['answer'],
        'active' => (bool) $row['active'],
        'sortOrder' => (int) $row['sortOrder'],
        'hits' => (int) $row['hits'],
        'updatedAt' => orange_iso_date($row['updatedAt']),
    ];
}

function orange_support_intent_input(array $body, ?array $current): array
{
    $input = [];
    if ($current === null || array_key_exists('title', $body)) {
        $input['title'] = orange_support_text($body['title'] ?? null, 'Título', 2, 120);
    }
    if ($current === null || array_key_exists('keywords', $body)) {
        $input['keywords'] = orange_support_text($body['keywords'] ?? null, 'Palavras-chave', 2, 1000);
        if (orange_support_keywords($input['keywords']) === []) {
            orange_fail(400, 'Palavras-chave: informe pelo menos uma, separadas por vírgula.');
        }
    }
    if ($current === null || array_key_exists('answer', $body)) {
        $input['answer'] = orange_support_text($body['answer'] ?? null, 'Resposta', 2, 2000);
    }
    if (array_key_exists('active', $body)) {
        $input['active'] = orange_support_bool($body['active'], 'Ativa') ? 1 : 0;
    }
    if (array_key_exists('sortOrder', $body)) {
        $input['sortOrder'] = orange_support_int($body['sortOrder'], 'Ordem', 0, 10000);
    }
    return $input;
}

function orange_support_quick_payload(array $row): array
{
    return [
        'id' => $row['id'],
        'title' => $row['title'],
        'shortcut' => $row['shortcut'],
        'content' => $row['content'],
        'sortOrder' => (int) $row['sortOrder'],
    ];
}

function orange_support_quick_input(array $body, ?array $current): array
{
    $input = [];
    if ($current === null || array_key_exists('title', $body)) {
        $input['title'] = orange_support_text($body['title'] ?? null, 'Título', 2, 80);
    }
    if ($current === null || array_key_exists('content', $body)) {
        $input['content'] = orange_support_text($body['content'] ?? null, 'Texto', 2, 4000);
    }
    if (array_key_exists('shortcut', $body)) {
        $shortcut = orange_support_normalize(is_string($body['shortcut']) ? $body['shortcut'] : '');
        $shortcut = str_replace(' ', '-', $shortcut);
        if (strlen($shortcut) > 30) {
            orange_fail(400, 'Atalho: use até 30 caracteres.');
        }
        $input['shortcut'] = $shortcut === '' ? null : $shortcut;
    }
    if (array_key_exists('sortOrder', $body)) {
        $input['sortOrder'] = orange_support_int($body['sortOrder'], 'Ordem', 0, 10000);
    }
    return $input;
}

/** CRUD simples das duas tabelas de textos (intents e respostas rápidas). */
function orange_support_text_table_write(array $admin, string $method, string $table, ?string $id, array $body): never
{
    $isIntent = $table === 'support_bot_intents';
    $db = orange_db();
    $current = null;
    if ($id !== null) {
        if (!orange_valid_uuid($id)) {
            orange_fail(400, 'Identificador inválido.');
        }
        $find = $db->prepare("SELECT * FROM {$table} WHERE id = ? LIMIT 1");
        $find->execute([$id]);
        $current = $find->fetch() ?: null;
        if ($current === null) {
            orange_fail(404, $isIntent ? 'Resposta do bot não encontrada.' : 'Resposta rápida não encontrada.');
        }
    }
    $auditKind = $isIntent ? 'support.intent' : 'support.quick_reply';
    if ($method === 'DELETE') {
        $delete = $db->prepare("DELETE FROM {$table} WHERE id = ?");
        $delete->execute([$id]);
        orange_audit($admin, $auditKind . '.delete', $isIntent ? 'intent' : 'quick_reply', $id, ['titulo' => $current['title']]);
        orange_json(200, ['deleted' => true]);
    }
    $input = $isIntent ? orange_support_intent_input($body, $current) : orange_support_quick_input($body, $current);
    $now = orange_now();
    if ($current === null) {
        $id = orange_uuid();
        $input += ['sortOrder' => (int) $db->query("SELECT COALESCE(MAX(sortOrder), 0) + 10 FROM {$table}")->fetchColumn()];
        $input += ['id' => $id, 'createdAt' => $now, 'updatedAt' => $now];
        if (!$isIntent) {
            $input['createdBy'] = $admin['id'];
        }
        $columns = array_keys($input);
        $insert = $db->prepare(sprintf(
            'INSERT INTO %s (%s) VALUES (%s)',
            $table,
            implode(', ', array_map(static fn(string $column): string => "`{$column}`", $columns)),
            implode(', ', array_fill(0, count($columns), '?')),
        ));
        $insert->execute(array_values($input));
        orange_audit($admin, $auditKind . '.create', $isIntent ? 'intent' : 'quick_reply', $id, ['titulo' => $input['title']]);
    } else {
        if ($input === []) {
            orange_fail(400, 'Nada para atualizar.');
        }
        $input['updatedAt'] = $now;
        $columns = implode(', ', array_map(static fn(string $column): string => "`{$column}` = ?", array_keys($input)));
        $update = $db->prepare("UPDATE {$table} SET {$columns} WHERE id = ?");
        $update->execute([...array_values($input), $id]);
        orange_audit($admin, $auditKind . '.update', $isIntent ? 'intent' : 'quick_reply', $id, ['campos' => array_keys($input)]);
    }
    $find = $db->prepare("SELECT * FROM {$table} WHERE id = ? LIMIT 1");
    $find->execute([$id]);
    $row = $find->fetch();
    orange_json($current === null ? 201 : 200, $isIntent ? orange_support_intent_payload($row) : orange_support_quick_payload($row));
}

/** Contas da equipe, ativas, com permissão de atender chamados. */
function orange_support_agents(): array
{
    $rows = orange_db()->query(
        'SELECT id, email, name, role, adminLevel, permissions FROM users
         WHERE role = \'ADMIN\' AND disabledAt IS NULL ORDER BY name IS NULL, name ASC, email ASC',
    )->fetchAll();
    $agents = [];
    foreach ($rows as $row) {
        if (orange_has_permission($row, 'support.manage')) {
            $agents[] = ['id' => $row['id'], 'email' => $row['email'], 'name' => $row['name'], 'canConfigure' => orange_has_permission($row, 'support.configure')];
        }
    }
    return $agents;
}

// ---------------------------------------------------------------------------------------------
// Desempenho
// ---------------------------------------------------------------------------------------------

function orange_support_median(array $values): ?float
{
    if ($values === []) {
        return null;
    }
    sort($values);
    $middle = intdiv(count($values), 2);
    return count($values) % 2 ? (float) $values[$middle] : ($values[$middle - 1] + $values[$middle]) / 2;
}

function orange_support_stats(int $days): array
{
    $db = orange_db();
    $since = gmdate('Y-m-d H:i:s', time() - $days * 86400);

    $status = array_fill_keys(ORANGE_TICKET_STATUSES, 0);
    foreach ($db->query('SELECT status, COUNT(*) AS total FROM support_tickets GROUP BY status')->fetchAll() as $row) {
        $status[$row['status']] = (int) $row['total'];
    }

    $created = $db->prepare('SELECT id, status, botState, createdAt, firstResponseAt FROM support_tickets WHERE createdAt >= ?');
    $created->execute([$since]);
    $tickets = $created->fetchAll();
    $responseMinutes = [];
    foreach ($tickets as $ticket) {
        if ($ticket['firstResponseAt'] !== null) {
            $responseMinutes[] = max(0, orange_timestamp($ticket['firstResponseAt']) - orange_timestamp($ticket['createdAt'])) / 60;
        }
    }

    $bot = $db->prepare(
        'SELECT
           COUNT(DISTINCT t.id) AS talked,
           COUNT(DISTINCT CASE WHEN t.status IN (\'RESOLVED\', \'CLOSED\') AND t.firstResponseAt IS NULL THEN t.id END) AS solved
         FROM support_tickets t JOIN ticket_messages m ON m.ticketId = t.id AND m.kind = \'BOT\'
         WHERE t.createdAt >= ?',
    );
    $bot->execute([$since]);
    $botRow = $bot->fetch() ?: ['talked' => 0, 'solved' => 0];

    $waiting = $db->query(
        'SELECT COUNT(*) AS total, MIN(t.lastCustomerMessageAt) AS oldest FROM support_tickets t
         WHERE t.status IN (\'OPEN\', \'IN_PROGRESS\') AND t.botState <> \'ACTIVE\'
           AND (SELECT CASE WHEN m.kind = \'USER\' AND m.authorId <> t.userId THEN 0 ELSE 1 END
                FROM ticket_messages m WHERE m.ticketId = t.id AND m.kind <> \'NOTE\'
                ORDER BY m.createdAt DESC LIMIT 1) = 1',
    )->fetch();

    $agentRows = $db->prepare(
        'SELECT m.authorId, u.name, u.email, COUNT(*) AS replies, COUNT(DISTINCT m.ticketId) AS tickets
         FROM ticket_messages m JOIN users u ON u.id = m.authorId
         WHERE m.kind = \'USER\' AND u.role = \'ADMIN\' AND m.createdAt >= ?
         GROUP BY m.authorId, u.name, u.email ORDER BY replies DESC',
    );
    $agentRows->execute([$since]);
    $assigned = [];
    foreach ($db->query('SELECT assignedTo, COUNT(*) AS total FROM support_tickets WHERE assignedTo IS NOT NULL AND status IN (\'OPEN\', \'IN_PROGRESS\') GROUP BY assignedTo')->fetchAll() as $row) {
        $assigned[$row['assignedTo']] = (int) $row['total'];
    }
    $agents = [];
    foreach ($agentRows->fetchAll() as $row) {
        $agents[$row['authorId']] = [
            'id' => $row['authorId'], 'name' => $row['name'], 'email' => $row['email'],
            'replies' => (int) $row['replies'], 'tickets' => (int) $row['tickets'], 'openAssigned' => $assigned[$row['authorId']] ?? 0,
        ];
    }
    foreach (orange_support_agents() as $agent) {
        $agents[$agent['id']] ??= [
            'id' => $agent['id'], 'name' => $agent['name'], 'email' => $agent['email'],
            'replies' => 0, 'tickets' => 0, 'openAssigned' => $assigned[$agent['id']] ?? 0,
        ];
    }

    return [
        'days' => $days,
        'status' => $status,
        'created' => count($tickets),
        'firstResponse' => [
            'answered' => count($responseMinutes),
            'medianMinutes' => orange_support_median($responseMinutes),
            'averageMinutes' => $responseMinutes === [] ? null : array_sum($responseMinutes) / count($responseMinutes),
        ],
        'bot' => ['talked' => (int) $botRow['talked'], 'solved' => (int) $botRow['solved']],
        'waiting' => ['total' => (int) ($waiting['total'] ?? 0), 'oldest' => orange_iso_date($waiting['oldest'] ?? null)],
        'agents' => array_values($agents),
        'intents' => array_map(static fn(array $row): array => [
            'id' => $row['id'], 'title' => $row['title'], 'hits' => (int) $row['hits'], 'active' => (bool) $row['active'],
        ], orange_support_intents(false)),
    ];
}

// ---------------------------------------------------------------------------------------------
// Rotas
// ---------------------------------------------------------------------------------------------

function orange_support_admin_route(string $method, string $path): bool
{
    if (!str_starts_with($path, '/api/admin/support/')) {
        return false;
    }
    if ($path === '/api/admin/support/settings' && $method === 'GET') {
        orange_require_permission('support.configure');
        orange_json(200, [
            'settings' => orange_support_settings(),
            'intents' => array_map('orange_support_intent_payload', orange_support_intents(false)),
            'openState' => orange_support_open_state(orange_support_settings()),
        ]);
    }
    if ($path === '/api/admin/support/settings' && $method === 'PATCH') {
        $admin = orange_require_permission('support.configure');
        $settings = orange_support_save_settings($admin, orange_body());
        orange_json(200, ['settings' => $settings, 'openState' => orange_support_open_state($settings)]);
    }
    if ($path === '/api/admin/support/intents' && $method === 'POST') {
        orange_support_text_table_write(orange_require_permission('support.configure'), 'POST', 'support_bot_intents', null, orange_body());
    }
    if (preg_match('#^/api/admin/support/intents/([^/]+)$#', $path, $match) === 1 && in_array($method, ['PATCH', 'DELETE'], true)) {
        $admin = orange_require_permission('support.configure');
        orange_support_text_table_write($admin, $method, 'support_bot_intents', $match[1], $method === 'PATCH' ? orange_body() : []);
    }
    if ($path === '/api/admin/support/bot/test' && $method === 'POST') {
        orange_require_permission('support.configure');
        $body = orange_body();
        $text = orange_support_text($body['text'] ?? null, 'Mensagem de teste', 1, 4000);
        $settings = orange_support_settings();
        $decision = orange_support_bot_decide($settings, $text, (bool) ($body['first'] ?? true), 0, 'Ana');
        $decision['messages'] = array_map(static fn(string $message): string => str_replace('{protocolo}', 'AT-261129-EX3M', $message), $decision['messages']);
        orange_json(200, [
            'action' => $decision['action'],
            'messages' => $decision['messages'],
            'intent' => $decision['intent'] ? ['id' => $decision['intent']['id'], 'title' => $decision['intent']['title']] : null,
            'outOfHours' => $decision['outOfHours'],
            'botEnabled' => (bool) $settings['botEnabled'],
        ]);
    }
    if ($path === '/api/admin/support/quick-replies' && $method === 'GET') {
        orange_require_permission('support.manage');
        $rows = orange_db()->query('SELECT * FROM support_quick_replies ORDER BY sortOrder ASC, title ASC')->fetchAll();
        orange_json(200, array_map('orange_support_quick_payload', $rows));
    }
    if ($path === '/api/admin/support/quick-replies' && $method === 'POST') {
        orange_support_text_table_write(orange_require_permission('support.configure'), 'POST', 'support_quick_replies', null, orange_body());
    }
    if (preg_match('#^/api/admin/support/quick-replies/([^/]+)$#', $path, $match) === 1 && in_array($method, ['PATCH', 'DELETE'], true)) {
        $admin = orange_require_permission('support.configure');
        orange_support_text_table_write($admin, $method, 'support_quick_replies', $match[1], $method === 'PATCH' ? orange_body() : []);
    }
    if ($path === '/api/admin/support/agents' && $method === 'GET') {
        orange_require_permission('support.manage');
        orange_json(200, orange_support_agents());
    }
    if ($path === '/api/admin/support/stats' && $method === 'GET') {
        orange_require_permission('support.manage');
        $days = (int) ($_GET['days'] ?? 30);
        orange_json(200, orange_support_stats(in_array($days, [7, 30, 90], true) ? $days : 30));
    }
    return false;
}
