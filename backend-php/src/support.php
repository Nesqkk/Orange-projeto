<?php

declare(strict_types=1);

// Atendimento (chamados) em tempo real.
//
// Cliente (sessão de cliente):
//   GET   /api/support/info                          nome do bot e se a equipe está no horário
//   GET   /api/support/tickets                       chamados do cliente
//   POST  /api/support/tickets                       abre chamado (o bot responde na hora, se ligado)
//   GET   /api/support/tickets/{id}
//   POST  /api/support/tickets/{id}/messages
//   POST  /api/support/tickets/{id}/typing           "digitando…" (vale por ORANGE_TYPING_SECONDS)
//   POST  /api/support/tickets/{id}/read             marca as mensagens como lidas
//   GET   /api/support/sync?since=&open=             só o que mudou desde `since`
// Equipe (support.manage):
//   GET   /api/admin/operations/tickets
//   GET   /api/admin/operations/tickets/sync?since=&open=
//   PATCH /api/admin/operations/tickets/{id}/status  {status}
//   PATCH /api/admin/operations/tickets/{id}/assign  {assignedTo: id | "me" | null}
//   POST  /api/admin/operations/tickets/{id}/notes   nota interna, o cliente não vê
//   GET   /api/admin/operations/tickets/{id}/whatsapp  prévia da mensagem com protocolo e contexto
//   POST  /api/admin/operations/tickets/{id}/whatsapp  {text} registra o contato e devolve o link wa.me
// Cliente, contato por WhatsApp (opcional):
//   GET   /api/support/contact                       número salvo na conta, para preencher o formulário
//   PATCH /api/support/tickets/{id}/contact          {whatsapp, contactPreference: CHAT|WHATSAPP}
//
// Cada chamado tem um protocolo (ex.: AT-261129-7K3Q) que o cliente vê e que vai na mensagem do WhatsApp.
//
// Tempo real: a hospedagem compartilhada não mantém WebSocket nem conexão longa aberta, então o navegador
// pergunta "o que mudou?" a cada poucos segundos. A consulta usa o índice de changedAt e devolve só os
// chamados alterados; changedAt muda a cada mensagem, nota, status, responsável ou leitura.

const ORANGE_TICKET_STATUSES = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'];
const ORANGE_TYPING_SECONDS = 6;
// Margem de segurança do sync: uma mensagem gravada perto do instante do sync anterior ainda aparece.
const ORANGE_SYNC_OVERLAP_SECONDS = 5;

/** Data UTC de agora + $ms milissegundos (o bot grava logo depois do cliente, na ordem certa). */
function orange_now_offset(int $ms): string
{
    return (new DateTimeImmutable('now', new DateTimeZone('UTC')))
        ->modify(sprintf('+%d milliseconds', $ms))
        ->format('Y-m-d H:i:s.v');
}

function orange_ticket_valid_id(string $ticketId): void
{
    if (!orange_valid_uuid($ticketId)) {
        orange_fail(400, 'Identificador de solicitação inválido.');
    }
}

const ORANGE_PROTOCOL_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** Protocolo curto e fácil de ditar: AT-AAMMDD-XXXX (sem 0/O, 1/I/L). */
function orange_ticket_new_protocol(PDO $db): string
{
    $check = $db->prepare('SELECT 1 FROM support_tickets WHERE protocol = ? LIMIT 1');
    for ($attempt = 0; $attempt < 8; $attempt++) {
        $suffix = '';
        for ($index = 0; $index < 4; $index++) {
            $suffix .= ORANGE_PROTOCOL_ALPHABET[random_int(0, strlen(ORANGE_PROTOCOL_ALPHABET) - 1)];
        }
        $protocol = 'AT-' . gmdate('ymd') . '-' . $suffix;
        $check->execute([$protocol]);
        if ($check->fetchColumn() === false) {
            return $protocol;
        }
    }
    throw new RuntimeException('Could not generate a unique ticket protocol.');
}

/**
 * WhatsApp brasileiro normalizado para 55 + DDD + número (12 ou 13 dígitos). Vazio devolve null.
 * Aceita "(61) 99999-9999", "+55 61 99999 9999" etc.
 */
function orange_whatsapp_normalize(mixed $value): ?string
{
    if ($value === null) {
        return null;
    }
    if (!is_string($value)) {
        orange_fail(400, 'Informe o WhatsApp como texto.');
    }
    $digits = preg_replace('/\D+/', '', $value) ?? '';
    if ($digits === '') {
        return null;
    }
    if (strlen($digits) === 10 || strlen($digits) === 11) {
        $digits = '55' . $digits;
    }
    $ddd = (int) substr($digits, 2, 2);
    $local = substr($digits, 4);
    $mobile = strlen($local) === 9 && $local[0] === '9';
    $landline = strlen($local) === 8 && in_array($local[0], ['2', '3', '4', '5'], true);
    if (!str_starts_with($digits, '55') || $ddd < 11 || $ddd > 99 || !($mobile || $landline)) {
        orange_fail(400, 'WhatsApp inválido. Use DDD + número, ex.: (61) 99999-9999.');
    }
    return $digits;
}

function orange_whatsapp_label(?string $digits): ?string
{
    if ($digits === null || $digits === '') {
        return null;
    }
    $local = substr($digits, 4);
    $split = strlen($local) - 4;
    return '(' . substr($digits, 2, 2) . ') ' . substr($local, 0, $split) . '-' . substr($local, $split);
}

function orange_ticket_message_text(array $body, int $min = 2): string
{
    $content = orange_string($body, 'content');
    $length = orange_text_length($content);
    if ($length < $min || $length > 4000) {
        orange_fail(400, "A mensagem precisa ter entre {$min} e 4000 caracteres.");
    }
    return $content;
}

function orange_ticket_insert_message(PDO $db, string $ticketId, ?string $authorId, string $kind, string $content, ?string $at = null): void
{
    $insert = $db->prepare(
        'INSERT INTO ticket_messages (id, ticketId, authorId, kind, content, createdAt) VALUES (?, ?, ?, ?, ?, ?)',
    );
    $insert->execute([orange_uuid(), $ticketId, $authorId, $kind, $content, $at ?? orange_now()]);
}

/** Atualiza colunas do chamado e marca changedAt (o sync de todos os lados enxerga a mudança). */
function orange_ticket_touch(PDO $db, string $ticketId, array $set = []): void
{
    $set['changedAt'] = orange_now_offset(5);
    $columns = implode(', ', array_map(static fn(string $column): string => "`{$column}` = ?", array_keys($set)));
    $update = $db->prepare("UPDATE support_tickets SET {$columns} WHERE id = ?");
    $update->execute([...array_values($set), $ticketId]);
}

function orange_ticket_find(string $ticketId): array
{
    $statement = orange_db()->prepare('SELECT * FROM support_tickets WHERE id = ? LIMIT 1');
    $statement->execute([$ticketId]);
    $ticket = $statement->fetch();
    if (!$ticket) {
        orange_fail(404, 'Solicitação não encontrada.');
    }
    return $ticket;
}

function orange_can_handle_support(array $user): bool
{
    return $user['role'] === 'ADMIN' && orange_has_permission($user, 'support.manage');
}

/** Chamado que a pessoa pode ver: o próprio, ou qualquer um para quem atende. */
function orange_ticket_for(array $user, string $ticketId): array
{
    orange_ticket_valid_id($ticketId);
    $ticket = orange_ticket_find($ticketId);
    if (!orange_can_handle_support($user) && $ticket['userId'] !== $user['id']) {
        orange_fail(404, 'Solicitação não encontrada.');
    }
    return $ticket;
}

/**
 * Monta a resposta de vários chamados com 3 consultas no total (chamados, mensagens, pessoas).
 * $forStaff inclui notas internas, dados do cliente e do responsável.
 */
function orange_ticket_payloads(array $rows, bool $forStaff): array
{
    if ($rows === []) {
        return [];
    }
    $db = orange_db();
    $ids = array_column($rows, 'id');
    $marks = implode(',', array_fill(0, count($ids), '?'));
    $noteFilter = $forStaff ? '' : " AND m.kind <> 'NOTE'";
    $messageQuery = $db->prepare(
        "SELECT m.id, m.ticketId, m.authorId, m.kind, m.content, m.createdAt, u.email, u.name, u.role
         FROM ticket_messages m LEFT JOIN users u ON u.id = m.authorId
         WHERE m.ticketId IN ({$marks}){$noteFilter}
         ORDER BY m.createdAt ASC, m.id ASC",
    );
    $messageQuery->execute($ids);
    $byTicket = [];
    foreach ($messageQuery->fetchAll() as $message) {
        $byTicket[$message['ticketId']][] = $message;
    }

    $people = [];
    if ($forStaff) {
        $personIds = array_values(array_unique(array_filter(array_merge(
            array_column($rows, 'userId'),
            array_column($rows, 'assignedTo'),
        ))));
        if ($personIds !== []) {
            $personMarks = implode(',', array_fill(0, count($personIds), '?'));
            $personQuery = $db->prepare("SELECT id, email, name FROM users WHERE id IN ({$personMarks})");
            $personQuery->execute($personIds);
            foreach ($personQuery->fetchAll() as $person) {
                $people[$person['id']] = $person;
            }
        }
    }

    $botName = orange_support_settings()['botName'];
    $result = [];
    foreach ($rows as $row) {
        $messages = [];
        $unread = 0;
        $lastPublic = null;
        $readMark = $forStaff ? $row['staffReadAt'] : $row['customerReadAt'];
        foreach ($byTicket[$row['id']] ?? [] as $message) {
            $kind = $message['kind'] ?: 'USER';
            $isCustomer = $kind === 'USER' && $message['authorId'] === $row['userId'];
            if ($kind === 'BOT') {
                $author = ['id' => null, 'email' => '', 'name' => $botName, 'role' => 'BOT'];
            } elseif ($kind === 'SYSTEM') {
                $author = ['id' => null, 'email' => '', 'name' => 'Orange', 'role' => 'SYSTEM'];
            } else {
                $author = [
                    'id' => $message['authorId'],
                    // O cliente não precisa ver o e-mail de quem atende.
                    'email' => $forStaff || $isCustomer ? (string) $message['email'] : '',
                    'name' => $message['name'],
                    'role' => $message['role'] ?? 'ADMIN',
                ];
            }
            $messages[] = [
                'id' => $message['id'],
                'ticketId' => $message['ticketId'],
                'kind' => $kind,
                'content' => $message['content'],
                'createdAt' => orange_iso_date($message['createdAt']),
                'author' => $author,
            ];
            if ($kind !== 'NOTE') {
                $lastPublic = ['kind' => $kind, 'fromCustomer' => $isCustomer];
                $fromOtherSide = $forStaff ? $isCustomer : !$isCustomer;
                if ($fromOtherSide && ($readMark === null || $message['createdAt'] > $readMark)) {
                    $unread++;
                }
            }
        }
        $active = in_array($row['status'], ['OPEN', 'IN_PROGRESS'], true);
        $payload = [
            'id' => $row['id'],
            'protocol' => $row['protocol'] ?? null,
            'subject' => $row['subject'],
            'contactPreference' => $row['contactPreference'] ?? 'CHAT',
            'whatsapp' => $row['whatsapp'] ?? null,
            'whatsappLabel' => orange_whatsapp_label($row['whatsapp'] ?? null),
            'whatsappContactedAt' => orange_iso_date($row['whatsappContactedAt'] ?? null),
            'status' => $row['status'],
            'botState' => $row['botState'] ?? 'OFF',
            'createdAt' => orange_iso_date($row['createdAt']),
            'updatedAt' => orange_iso_date($row['updatedAt']),
            'changedAt' => orange_iso_date($row['changedAt'] ?? $row['updatedAt']),
            'unread' => $unread,
            // Esperando a equipe: ativo, sem o bot cuidando e a última mensagem não é de alguém da equipe.
            'waiting' => $active && ($row['botState'] ?? 'OFF') !== 'ACTIVE'
                && $lastPublic !== null && ($lastPublic['fromCustomer'] || $lastPublic['kind'] !== 'USER'),
            'otherReadAt' => orange_iso_date($forStaff ? $row['customerReadAt'] : $row['staffReadAt']),
            'messages' => $messages,
        ];
        if ($forStaff) {
            $customer = $people[$row['userId']] ?? null;
            $payload['user'] = $customer ?? ['id' => $row['userId'], 'email' => '', 'name' => null];
            $assignee = $row['assignedTo'] ? ($people[$row['assignedTo']] ?? null) : null;
            $payload['assignedTo'] = $assignee ? ['id' => $assignee['id'], 'name' => $assignee['name'], 'email' => $assignee['email']] : null;
            $payload['firstResponseAt'] = orange_iso_date($row['firstResponseAt'] ?? null);
            $payload['lastCustomerMessageAt'] = orange_iso_date($row['lastCustomerMessageAt'] ?? null);
        }
        $result[] = $payload;
    }
    return $result;
}

function orange_ticket_payload(string $ticketId, bool $forStaff): array
{
    return orange_ticket_payloads([orange_ticket_find($ticketId)], $forStaff)[0];
}

function orange_ticket_rows(string $whereSql, array $parameters, int $limit = 500): array
{
    $statement = orange_db()->prepare(
        'SELECT t.* FROM support_tickets t ' . $whereSql . ' ORDER BY t.updatedAt DESC LIMIT ' . max(1, $limit),
    );
    $statement->execute($parameters);
    return $statement->fetchAll();
}

function orange_create_ticket(array $user, array $body): never
{
    orange_rate_limit('support:create', 5, 60);
    if ($user['role'] !== 'CUSTOMER') {
        orange_fail(403, 'Somente clientes podem abrir chamados.');
    }
    $subject = orange_string($body, 'subject');
    $subjectLength = orange_text_length($subject);
    if ($subjectLength < 4 || $subjectLength > 160) {
        orange_fail(400, 'O assunto precisa ter entre 4 e 160 caracteres.');
    }
    $content = orange_ticket_message_text($body, 10);
    $settings = orange_support_settings();
    $wantsWhatsapp = ($body['contactPreference'] ?? 'CHAT') === 'WHATSAPP';
    $whatsapp = $settings['whatsappEnabled'] ? orange_whatsapp_normalize($body['whatsapp'] ?? null) : null;
    if ($wantsWhatsapp && $whatsapp === null) {
        orange_fail(400, 'Para ser atendido pelo WhatsApp, informe o número com DDD.');
    }
    $preference = $wantsWhatsapp ? 'WHATSAPP' : 'CHAT';

    $db = orange_db();
    $ticketId = orange_uuid();
    $now = orange_now();
    $db->beginTransaction();
    try {
        $insertTicket = $db->prepare(
            'INSERT INTO support_tickets
               (id, protocol, userId, subject, status, botState, whatsapp, contactPreference,
                createdAt, updatedAt, changedAt, lastCustomerMessageAt, customerReadAt)
             VALUES (?, ?, ?, ?, \'OPEN\', ?, ?, ?, ?, ?, ?, ?, ?)',
        );
        $insertTicket->execute([
            $ticketId, orange_ticket_new_protocol($db), $user['id'], $subject, $settings['botEnabled'] ? 'ACTIVE' : 'OFF',
            $whatsapp, $preference, $now, $now, $now, $now, $now,
        ]);
        if ($whatsapp !== null) {
            // Guarda na conta para preencher o próximo chamado.
            $saveNumber = $db->prepare('UPDATE users SET whatsapp = ? WHERE id = ?');
            $saveNumber->execute([$whatsapp, $user['id']]);
        }
        orange_ticket_insert_message($db, $ticketId, $user['id'], 'USER', $content, $now);
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
    orange_support_bot_after_customer($ticketId, $user, $subject . "\n" . $content, true);
    orange_json(201, orange_ticket_payload($ticketId, false));
}

function orange_add_ticket_message(array $user, string $ticketId, array $body): never
{
    orange_rate_limit('support:message', 20, 60);
    orange_ticket_valid_id($ticketId);
    $content = orange_ticket_message_text($body);
    $isStaff = $user['role'] === 'ADMIN';
    // A equipe responde pela mesma rota do cliente: exige a permissão de atendimento.
    if ($isStaff && !orange_has_permission($user, 'support.manage')) {
        orange_fail(403, 'Seu nível de acesso não permite esta ação. Peça ao dono da conta para liberar "'
            . ORANGE_PERMISSIONS['support.manage'][0] . '".');
    }
    $ticket = orange_ticket_for($user, $ticketId);
    if ($ticket['status'] === 'CLOSED') {
        orange_fail(403, 'Esta solicitação foi encerrada.');
    }

    $db = orange_db();
    $now = orange_now();
    $set = ['updatedAt' => $now];
    if ($isStaff) {
        $set['status'] = $ticket['status'] === 'OPEN' ? 'IN_PROGRESS' : $ticket['status'];
        $set['botState'] = 'OFF';
        $set['staffReadAt'] = $now;
        $set['staffTypingAt'] = null;
        if ($ticket['firstResponseAt'] === null) {
            $set['firstResponseAt'] = $now;
        }
        if ($ticket['assignedTo'] === null && orange_support_settings()['autoAssignOnReply']) {
            $set['assignedTo'] = $user['id'];
        }
    } else {
        $set['status'] = $ticket['status'] === 'RESOLVED' ? 'OPEN' : $ticket['status'];
        $set['lastCustomerMessageAt'] = $now;
        $set['customerReadAt'] = $now;
        $set['customerTypingAt'] = null;
    }
    $db->beginTransaction();
    try {
        orange_ticket_insert_message($db, $ticketId, $user['id'], 'USER', $content, $now);
        orange_ticket_touch($db, $ticketId, $set);
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
    if ($isStaff) {
        $details = ['caracteres' => orange_text_length($content)];
        if ($set['status'] !== $ticket['status']) {
            $details['status'] = ['de' => $ticket['status'], 'para' => $set['status']];
        }
        orange_audit($user, 'ticket.reply', 'ticket', $ticketId, $details);
        orange_support_notify_customer($ticketId, $content);
    } elseif (($ticket['botState'] ?? 'OFF') === 'ACTIVE') {
        orange_support_bot_after_customer($ticketId, $user, $content, false);
    }
    orange_json(200, orange_ticket_payload($ticketId, $isStaff));
}

/** Converte o `since` do navegador (ISO) em data do banco, com a margem de segurança. */
function orange_sync_since(): ?string
{
    $raw = isset($_GET['since']) && is_string($_GET['since']) ? trim($_GET['since']) : '';
    if ($raw === '' || strlen($raw) > 40) {
        return null;
    }
    try {
        $date = new DateTimeImmutable($raw);
    } catch (Exception) {
        return null;
    }
    return $date->setTimezone(new DateTimeZone('UTC'))
        ->modify('-' . ORANGE_SYNC_OVERLAP_SECONDS . ' seconds')
        ->format('Y-m-d H:i:s.v');
}

function orange_support_sync(array $user, bool $forStaff): never
{
    // O cursor é pego antes das consultas: o que for gravado durante o sync vem no próximo.
    $cursor = orange_now();
    $since = orange_sync_since();
    $where = [];
    $parameters = [];
    if (!$forStaff) {
        $where[] = 't.userId = ?';
        $parameters[] = $user['id'];
    }
    if ($since !== null) {
        $where[] = 'COALESCE(t.changedAt, t.updatedAt) >= ?';
        $parameters[] = $since;
    } elseif ($forStaff) {
        orange_support_auto_close();
    }
    $rows = orange_ticket_rows($where === [] ? '' : 'WHERE ' . implode(' AND ', $where), $parameters);

    $open = null;
    $openId = isset($_GET['open']) && is_string($_GET['open']) ? $_GET['open'] : '';
    if ($openId !== '' && orange_valid_uuid($openId)) {
        $statement = orange_db()->prepare(
            'SELECT id, userId, customerTypingAt, staffTypingAt, staffTypingName FROM support_tickets WHERE id = ? LIMIT 1',
        );
        $statement->execute([$openId]);
        $row = $statement->fetch();
        if ($row && !$forStaff && $row['userId'] === $user['id'] && ($_GET['visible'] ?? '') === '1') {
            // Presença: com a conversa aberta e visível, a resposta da equipe não vira e-mail.
            // Grava no máximo a cada 8 s para não escrever no banco a cada sincronização.
            // Se a migration 2026-11-29-13 ainda não rodou, só perde o aviso por e-mail: o chat segue.
            try {
                $seen = orange_db()->prepare(
                    'UPDATE support_tickets SET customerSeenAt = ? WHERE id = ? AND (customerSeenAt IS NULL OR customerSeenAt < ?)',
                );
                $seen->execute([orange_now(), $row['id'], gmdate('Y-m-d H:i:s', time() - 8)]);
            } catch (PDOException $error) {
                error_log('Orange support presence: ' . $error->getCode());
            }
        }
        if ($row && ($forStaff || $row['userId'] === $user['id'])) {
            $typingAt = $forStaff ? $row['customerTypingAt'] : $row['staffTypingAt'];
            $typing = $typingAt !== null && orange_timestamp((string) $typingAt) >= time() - ORANGE_TYPING_SECONDS;
            $open = [
                'id' => $row['id'],
                'typing' => $typing,
                'typingName' => $typing ? ($forStaff ? null : ($row['staffTypingName'] ?: 'Equipe Orange')) : null,
            ];
        }
    }
    orange_json(200, [
        'now' => orange_iso_date($cursor),
        'full' => $since === null,
        'tickets' => orange_ticket_payloads($rows, $forStaff),
        'open' => $open,
    ]);
}

function orange_ticket_typing(array $user, string $ticketId): never
{
    $ticket = orange_ticket_for($user, $ticketId);
    $now = orange_now();
    if ($user['role'] === 'ADMIN') {
        $update = orange_db()->prepare('UPDATE support_tickets SET staffTypingAt = ?, staffTypingName = ? WHERE id = ?');
        $update->execute([$now, mb_substr((orange_first_name($user['name']) ?: 'Equipe Orange'), 0, 120), $ticket['id']]);
    } else {
        $update = orange_db()->prepare('UPDATE support_tickets SET customerTypingAt = ? WHERE id = ?');
        $update->execute([$now, $ticket['id']]);
    }
    orange_json(200, ['ok' => true]);
}

function orange_ticket_read(array $user, string $ticketId): never
{
    $ticket = orange_ticket_for($user, $ticketId);
    $isStaff = $user['role'] === 'ADMIN';
    orange_ticket_touch(orange_db(), $ticket['id'], [$isStaff ? 'staffReadAt' : 'customerReadAt' => orange_now()]);
    orange_json(200, orange_ticket_payload($ticket['id'], $isStaff));
}

function orange_ticket_set_status(array $admin, string $ticketId, array $body): never
{
    orange_ticket_valid_id($ticketId);
    $status = orange_string($body, 'status');
    if (!in_array($status, ORANGE_TICKET_STATUSES, true)) {
        orange_fail(400, 'Status de solicitação inválido.');
    }
    $previous = orange_ticket_find($ticketId);
    $set = ['status' => $status, 'updatedAt' => orange_now()];
    if (in_array($status, ['RESOLVED', 'CLOSED'], true)) {
        $set['botState'] = 'OFF';
    }
    orange_ticket_touch(orange_db(), $ticketId, $set);
    if ($previous['status'] !== $status) {
        orange_audit($admin, 'ticket.status', 'ticket', $ticketId, [
            'assunto' => $previous['subject'],
            'status' => ['de' => $previous['status'], 'para' => $status],
        ]);
    }
    orange_json(200, orange_ticket_payload($ticketId, true));
}

function orange_ticket_assign(array $admin, string $ticketId, array $body): never
{
    orange_ticket_valid_id($ticketId);
    $ticket = orange_ticket_find($ticketId);
    $target = $body['assignedTo'] ?? null;
    if ($target === 'me') {
        $target = $admin['id'];
    }
    if ($target !== null && (!is_string($target) || !orange_valid_uuid($target))) {
        orange_fail(400, 'Responsável inválido.');
    }
    // Assumir ou largar um atendimento é de quem atende; passar para outra pessoa é de quem configura o suporte.
    $handingOver = $target !== null && $target !== $admin['id'];
    $releasingOther = $target === null && $ticket['assignedTo'] !== null && $ticket['assignedTo'] !== $admin['id'];
    if (($handingOver || $releasingOther) && !orange_has_permission($admin, 'support.configure')) {
        orange_fail(403, 'Para passar o atendimento para outra pessoa, peça ao dono da conta para liberar "'
            . ORANGE_PERMISSIONS['support.configure'][0] . '".');
    }
    if ($target !== null && !in_array($target, array_column(orange_support_agents(), 'id'), true)) {
        orange_fail(400, 'Essa pessoa não atende chamados.');
    }
    if ($ticket['assignedTo'] !== $target) {
        orange_ticket_touch(orange_db(), $ticketId, ['assignedTo' => $target]);
        orange_audit($admin, 'ticket.assign', 'ticket', $ticketId, [
            'assunto' => $ticket['subject'],
            'responsavel' => ['de' => $ticket['assignedTo'], 'para' => $target],
        ]);
    }
    orange_json(200, orange_ticket_payload($ticketId, true));
}

function orange_ticket_add_note(array $admin, string $ticketId, array $body): never
{
    orange_rate_limit('support:note', 30, 60);
    orange_ticket_valid_id($ticketId);
    $content = orange_ticket_message_text($body);
    orange_ticket_find($ticketId);
    $db = orange_db();
    $db->beginTransaction();
    try {
        orange_ticket_insert_message($db, $ticketId, $admin['id'], 'NOTE', $content);
        orange_ticket_touch($db, $ticketId, ['staffReadAt' => orange_now()]);
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
    orange_audit($admin, 'ticket.note', 'ticket', $ticketId, ['caracteres' => orange_text_length($content)]);
    orange_json(201, orange_ticket_payload($ticketId, true));
}

function orange_ticket_set_contact(array $user, string $ticketId, array $body): never
{
    orange_rate_limit('support:contact', 10, 60);
    orange_ticket_valid_id($ticketId);
    $ticket = orange_ticket_find($ticketId);
    if ($user['role'] !== 'CUSTOMER' || $ticket['userId'] !== $user['id']) {
        orange_fail(404, 'Solicitação não encontrada.');
    }
    if ($ticket['status'] === 'CLOSED') {
        orange_fail(403, 'Esta solicitação foi encerrada.');
    }
    if (!orange_support_settings()['whatsappEnabled']) {
        orange_fail(403, 'O atendimento pelo WhatsApp não está disponível no momento.');
    }
    $whatsapp = array_key_exists('whatsapp', $body) ? orange_whatsapp_normalize($body['whatsapp']) : $ticket['whatsapp'];
    $preference = ($body['contactPreference'] ?? $ticket['contactPreference']) === 'WHATSAPP' ? 'WHATSAPP' : 'CHAT';
    if ($preference === 'WHATSAPP' && $whatsapp === null) {
        orange_fail(400, 'Para ser atendido pelo WhatsApp, informe o número com DDD.');
    }
    $db = orange_db();
    if ($whatsapp !== $ticket['whatsapp'] || $preference !== $ticket['contactPreference']) {
        $db->beginTransaction();
        try {
            $note = $preference === 'WHATSAPP'
                ? 'Você pediu para continuar pelo WhatsApp ' . orange_whatsapp_label($whatsapp)
                    . '. A equipe vai chamar citando o protocolo ' . $ticket['protocol'] . '.'
                : 'Você preferiu continuar o atendimento por aqui.';
            orange_ticket_insert_message($db, $ticketId, null, 'SYSTEM', $note);
            orange_ticket_touch($db, $ticketId, [
                'whatsapp' => $whatsapp, 'contactPreference' => $preference, 'customerReadAt' => orange_now_offset(10),
            ]);
            if ($whatsapp !== null) {
                $saveNumber = $db->prepare('UPDATE users SET whatsapp = ? WHERE id = ?');
                $saveNumber->execute([$whatsapp, $user['id']]);
            }
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $error;
        }
    }
    orange_json(200, orange_ticket_payload($ticketId, false));
}

/** Mensagem do WhatsApp com protocolo, assunto e a última mensagem do cliente (modelo em support_settings). */
function orange_ticket_whatsapp_text(array $ticket, array $admin): string
{
    $customer = orange_db()->prepare('SELECT name FROM users WHERE id = ? LIMIT 1');
    $customer->execute([$ticket['userId']]);
    $last = orange_db()->prepare(
        "SELECT content FROM ticket_messages WHERE ticketId = ? AND kind = 'USER' AND authorId = ? ORDER BY createdAt DESC LIMIT 1",
    );
    $last->execute([$ticket['id'], $ticket['userId']]);
    $lastText = trim(preg_replace('/\s+/u', ' ', (string) $last->fetchColumn()) ?? '');
    if (orange_text_length($lastText) > 220) {
        $lastText = mb_substr($lastText, 0, 217, 'UTF-8') . '...';
    }
    return strtr(orange_support_settings()['whatsappTemplate'], [
        '{nome}' => orange_first_name((string) $customer->fetchColumn()) ?: 'tudo bem',
        '{atendente}' => orange_first_name($admin['name'] ?? null) ?: 'Equipe Orange',
        '{protocolo}' => (string) $ticket['protocol'],
        '{assunto}' => (string) $ticket['subject'],
        '{ultima_mensagem}' => $lastText,
    ]);
}

function orange_ticket_whatsapp(array $admin, string $ticketId, string $method, array $body): never
{
    orange_ticket_valid_id($ticketId);
    $ticket = orange_ticket_find($ticketId);
    if ($ticket['whatsapp'] === null) {
        orange_fail(409, 'O cliente não informou WhatsApp neste chamado.');
    }
    if ($method === 'GET') {
        orange_json(200, [
            'number' => $ticket['whatsapp'],
            'label' => orange_whatsapp_label($ticket['whatsapp']),
            'protocol' => $ticket['protocol'],
            'text' => orange_ticket_whatsapp_text($ticket, $admin),
        ]);
    }
    orange_rate_limit('support:whatsapp', 20, 60);
    $text = array_key_exists('text', $body)
        ? orange_support_text($body['text'], 'Mensagem do WhatsApp', 2, 1500)
        : orange_ticket_whatsapp_text($ticket, $admin);
    if (!str_contains($text, (string) $ticket['protocol'])) {
        // O protocolo é o que liga a conversa do WhatsApp a este chamado: a mensagem nunca sai sem ele.
        $text .= "\n\nProtocolo: " . $ticket['protocol'];
    }
    $db = orange_db();
    $now = orange_now();
    $db->beginTransaction();
    try {
        orange_ticket_insert_message($db, $ticketId, $admin['id'], 'NOTE',
            'Chamou o cliente no WhatsApp ' . orange_whatsapp_label($ticket['whatsapp']) . ":\n" . $text, $now);
        if ($ticket['whatsappContactedAt'] === null) {
            $staffName = orange_first_name($admin['name'] ?? null) ?: 'A equipe Orange';
            orange_ticket_insert_message($db, $ticketId, null, 'SYSTEM',
                $staffName . ' vai continuar seu atendimento pelo WhatsApp (final ' . substr((string) $ticket['whatsapp'], -4)
                    . '), protocolo ' . $ticket['protocol'] . '.',
                orange_now_offset(5));
        }
        $set = ['whatsappContactedAt' => $now, 'updatedAt' => $now, 'staffReadAt' => $now, 'botState' => 'OFF'];
        if ($ticket['status'] === 'OPEN') {
            $set['status'] = 'IN_PROGRESS';
        }
        if ($ticket['firstResponseAt'] === null) {
            $set['firstResponseAt'] = $now;
        }
        if ($ticket['assignedTo'] === null && orange_support_settings()['autoAssignOnReply']) {
            $set['assignedTo'] = $admin['id'];
        }
        orange_ticket_touch($db, $ticketId, $set);
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
    orange_audit($admin, 'ticket.whatsapp', 'ticket', $ticketId, ['protocolo' => $ticket['protocol']]);
    orange_json(200, [
        'url' => 'https://wa.me/' . $ticket['whatsapp'] . '?text=' . rawurlencode($text),
        'ticket' => orange_ticket_payload($ticketId, true),
    ]);
}

// ---------------------------------------------------------------------------------------------
// Aviso por e-mail quando a equipe responde e o cliente não está com a conversa aberta
// ---------------------------------------------------------------------------------------------

/** O cliente está olhando a conversa se o navegador dele sincronizou com ela aberta e visível há pouco. */
const ORANGE_CUSTOMER_PRESENCE_SECONDS = 20;
/** No máximo um e-mail por chamado nesse intervalo, enquanto o cliente não ler. */
const ORANGE_CUSTOMER_NOTIFY_MINUTES = 15;

/**
 * Decide se manda o e-mail. Regras puras (sem banco) para o self-test:
 * não manda com o aviso desligado, com o cliente olhando agora, nem se já avisou há pouco e ele ainda não leu.
 */
function orange_support_should_notify(bool $enabled, ?string $seenAt, ?string $notifiedAt, ?string $readAt, int $now): bool
{
    if (!$enabled) {
        return false;
    }
    if ($seenAt !== null && orange_timestamp($seenAt) >= $now - ORANGE_CUSTOMER_PRESENCE_SECONDS) {
        return false;
    }
    $readSinceNotice = $notifiedAt !== null && $readAt !== null && $readAt > $notifiedAt;
    if ($notifiedAt !== null && !$readSinceNotice && orange_timestamp($notifiedAt) >= $now - ORANGE_CUSTOMER_NOTIFY_MINUTES * 60) {
        return false;
    }
    return true;
}

function orange_support_reply_email_html(string $origin, string $name, string $protocol, string $subject, string $excerpt, string $link): string
{
    return orange_email_html(
        $origin,
        $name,
        'A equipe Orange respondeu o seu atendimento ' . $protocol . '.',
        'Respondemos ',
        'seu atendimento.',
        'A equipe Orange respondeu o atendimento ' . $protocol . ' ("' . $subject . '"):',
        '"' . $excerpt . '"',
        'Ver a conversa',
        $link,
        'Responda pela Central de Operações; este e-mail não recebe respostas.',
    );
}

/**
 * Manda o aviso depois que a resposta da equipe já foi gravada. Roda depois de devolver a resposta
 * para quem atende (quando o servidor permite), e uma falha de SMTP nunca derruba a resposta.
 */
function orange_support_notify_customer(string $ticketId, string $content): void
{
    register_shutdown_function(static function () use ($ticketId, $content): void {
        if (function_exists('litespeed_finish_request')) {
            litespeed_finish_request();
        } elseif (function_exists('fastcgi_finish_request')) {
            fastcgi_finish_request();
        }
        try {
            $settings = orange_support_settings();
            $statement = orange_db()->prepare(
                'SELECT t.id, t.protocol, t.subject, t.status, t.customerSeenAt, t.customerNotifiedAt, t.customerReadAt,
                        u.id AS userId, u.email, u.name, u.disabledAt
                 FROM support_tickets t JOIN users u ON u.id = t.userId WHERE t.id = ? LIMIT 1',
            );
            $statement->execute([$ticketId]);
            $row = $statement->fetch();
            if (!$row || !empty($row['disabledAt']) || !orange_validate_email((string) $row['email'])
                || !orange_support_should_notify((bool) $settings['emailNotifyEnabled'], $row['customerSeenAt'], $row['customerNotifiedAt'], $row['customerReadAt'], time())) {
                return;
            }
            // Marca antes de enviar: dois pedidos ao mesmo tempo não mandam dois e-mails.
            $claim = orange_db()->prepare(
                'UPDATE support_tickets SET customerNotifiedAt = ? WHERE id = ? AND customerNotifiedAt <=> ?',
            );
            $claim->execute([orange_now(), $ticketId, $row['customerNotifiedAt']]);
            if ($claim->rowCount() !== 1) {
                return;
            }
            $excerpt = trim(preg_replace('/\s+/u', ' ', $content) ?? '');
            if (orange_text_length($excerpt) > 280) {
                $excerpt = mb_substr($excerpt, 0, 277, 'UTF-8') . '...';
            }
            $origin = orange_origin();
            $link = rtrim($origin, '/') . '/central-de-operacoes/?chamado=' . rawurlencode($ticketId);
            $name = (string) (orange_first_name($row['name']) ?: '');
            $protocol = (string) ($row['protocol'] ?? '');
            orange_email_context('support_reply', $row['userId'], $ticketId);
            orange_send_email(
                (string) $row['email'],
                'Respondemos seu atendimento ' . $protocol . ' — Orange',
                ($name !== '' ? "Olá, {$name}. " : 'Olá. ') . "A equipe Orange respondeu o atendimento {$protocol} (\"{$row['subject']}\"):\n\n\"{$excerpt}\"\n\nVeja e responda pela Central de Operações: {$link}\n\nEste e-mail não recebe respostas.",
                orange_support_reply_email_html($origin, $name, $protocol, (string) $row['subject'], $excerpt, $link),
            );
        } catch (Throwable $error) {
            error_log('Orange support notify: ' . get_class($error) . ': ' . $error->getMessage());
        }
    });
}

/** Encerra chamados resolvidos e parados há mais de N dias (roda no carregamento completo da fila). */
function orange_support_auto_close(): void
{
    $days = (int) orange_support_settings()['autoCloseDays'];
    if ($days <= 0) {
        return;
    }
    $limit = gmdate('Y-m-d H:i:s', time() - $days * 86400);
    $update = orange_db()->prepare(
        'UPDATE support_tickets SET status = \'CLOSED\', botState = \'OFF\', changedAt = ?
         WHERE status = \'RESOLVED\' AND updatedAt < ? LIMIT 200',
    );
    $update->execute([orange_now(), $limit]);
}

function orange_support_route(string $method, string $path): bool
{
    if ($path === '/api/support/info' && $method === 'GET') {
        orange_json(200, orange_support_public_info());
    }
    if ($path === '/api/support/tickets' && $method === 'GET') {
        $user = orange_auth_user();
        orange_json(200, orange_ticket_payloads(orange_ticket_rows('WHERE t.userId = ?', [$user['id']]), false));
    }
    if ($path === '/api/support/tickets' && $method === 'POST') {
        orange_create_ticket(orange_auth_user(), orange_body());
    }
    if ($path === '/api/support/contact' && $method === 'GET') {
        $user = orange_auth_user();
        $statement = orange_db()->prepare('SELECT whatsapp FROM users WHERE id = ? LIMIT 1');
        $statement->execute([$user['id']]);
        $number = $statement->fetchColumn() ?: null;
        orange_json(200, [
            'whatsapp' => $number,
            'whatsappLabel' => orange_whatsapp_label($number),
            'enabled' => (bool) orange_support_settings()['whatsappEnabled'],
        ]);
    }
    if (preg_match('#^/api/support/tickets/([^/]+)/contact$#', $path, $match) === 1 && $method === 'PATCH') {
        orange_ticket_set_contact(orange_auth_user(), $match[1], orange_body());
    }
    if ($path === '/api/support/sync' && $method === 'GET') {
        orange_support_sync(orange_auth_user(), false);
    }
    if (preg_match('#^/api/support/tickets/([^/]+)$#', $path, $match) === 1 && $method === 'GET') {
        $user = orange_auth_user();
        $ticket = orange_ticket_for($user, $match[1]);
        $forStaff = orange_can_handle_support($user);
        orange_json(200, orange_ticket_payloads([$ticket], $forStaff)[0]);
    }
    if (preg_match('#^/api/support/tickets/([^/]+)/messages$#', $path, $match) === 1 && $method === 'POST') {
        orange_add_ticket_message(orange_auth_user(), $match[1], orange_body());
    }
    if (preg_match('#^/api/support/tickets/([^/]+)/typing$#', $path, $match) === 1 && $method === 'POST') {
        $user = orange_auth_user();
        if ($user['role'] === 'ADMIN' && !orange_can_handle_support($user)) {
            orange_fail(403, 'Seu nível de acesso não permite atender chamados.');
        }
        orange_ticket_typing($user, $match[1]);
    }
    if (preg_match('#^/api/support/tickets/([^/]+)/read$#', $path, $match) === 1 && $method === 'POST') {
        orange_ticket_read(orange_auth_user(), $match[1]);
    }
    if ($path === '/api/admin/operations/tickets' && $method === 'GET') {
        orange_require_permission('support.manage');
        orange_support_auto_close();
        orange_json(200, orange_ticket_payloads(orange_ticket_rows('', []), true));
    }
    if ($path === '/api/admin/operations/tickets/sync' && $method === 'GET') {
        orange_support_sync(orange_require_permission('support.manage'), true);
    }
    if (preg_match('#^/api/admin/operations/tickets/([^/]+)/status$#', $path, $match) === 1 && $method === 'PATCH') {
        orange_ticket_set_status(orange_require_permission('support.manage'), $match[1], orange_body());
    }
    if (preg_match('#^/api/admin/operations/tickets/([^/]+)/assign$#', $path, $match) === 1 && $method === 'PATCH') {
        orange_ticket_assign(orange_require_permission('support.manage'), $match[1], orange_body());
    }
    if (preg_match('#^/api/admin/operations/tickets/([^/]+)/whatsapp$#', $path, $match) === 1 && in_array($method, ['GET', 'POST'], true)) {
        orange_ticket_whatsapp(orange_require_permission('support.manage'), $match[1], $method, $method === 'POST' ? orange_body() : []);
    }
    if (preg_match('#^/api/admin/operations/tickets/([^/]+)/notes$#', $path, $match) === 1 && $method === 'POST') {
        orange_ticket_add_note(orange_require_permission('support.manage'), $match[1], orange_body());
    }
    return false;
}
