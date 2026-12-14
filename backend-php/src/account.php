<?php

declare(strict_types=1);

/**
 * Conta do cliente: aceite das políticas, exclusão, exportação dos dados, troca do
 * e-mail de entrada e a lista de aparelhos conectados.
 *
 * Fica fora de auth.php porque são assuntos independentes do login e o arquivo de lá já
 * passa de 700 linhas. Todos pedem a senha de novo (orange_confirm_password): é o mesmo
 * raciocínio em todos, escrito uma vez no comentário daquela função.
 *
 * O aceite é prova de consentimento: guarda QUANDO e QUAL texto. A exclusão é um
 * direito da LGPD e por isso não pode depender de abrir chamado — mas também não pode
 * ser um botão que apaga na hora, senão um clique errado (ou alguém com o aparelho
 * destravado) destrói a conta sem volta. Daí a carência: a conta continua funcionando,
 * a pessoa recebe e-mail do pedido e pode cancelar até a data marcada.
 */

/**
 * Versão das políticas que o cadastro apresenta hoje.
 *
 * É a data do texto mais recente entre /termos (5 de dezembro de 2026) e /privacidade
 * (13 de dezembro de 2026). Ao publicar uma versão nova de qualquer um dos dois, mude
 * aqui também: as contas antigas continuam com a versão que aceitaram, e é justamente
 * isso que o registro serve para provar.
 */
const ORANGE_TERMS_VERSION = '2026-12-13';

/** Dias entre o pedido de exclusão e o apagamento de verdade. */
const ORANGE_ACCOUNT_DELETION_DAYS = 30;

/**
 * Confere o aceite das políticas no cadastro.
 *
 * Exigido no corpo e não apenas marcado na tela: a checkbox do site é conveniência,
 * e qualquer cliente pode chamar a API direto. Sem este campo não há consentimento
 * registrado, e é ele que o aceite guarda.
 */
function orange_require_terms(array $body): void
{
    if (($body['acceptedTerms'] ?? null) !== true) {
        orange_fail(400, 'É preciso aceitar os Termos de uso e a Política de privacidade para criar a conta.');
    }
}

/** Data/versão do aceite, para o INSERT do cadastro. */
function orange_terms_accepted_columns(string $now): array
{
    return [$now, ORANGE_TERMS_VERSION];
}

/**
 * Confirma a senha (e o MFA, quando ativo) de quem já está na sessão.
 *
 * Igual ao que orange_elevate_session faz, mas devolve a linha do banco em vez de
 * marcar a sessão: a exclusão pede a senha no mesmo pedido, para não existir uma
 * janela de minutos em que um clique apaga a conta.
 */
function orange_confirm_password(array $user, array $body): array
{
    $password = is_string($body['password'] ?? null) ? $body['password'] : '';
    $statement = orange_db()->prepare('SELECT * FROM users WHERE id = ? LIMIT 1');
    $statement->execute([$user['id']]);
    $record = $statement->fetch();
    if (!$record || $password === '' || !password_verify($password, (string) $record['passwordHash'])) {
        orange_fail(401, 'Senha incorreta.');
    }
    if ((bool) $record['mfaEnabled']) {
        $code = orange_string($body, 'code');
        if ($code === '') {
            orange_fail(401, 'Informe também o código do app autenticador.', 'reauth_mfa');
        }
        if (!orange_verify_mfa($record, $code, false)) {
            orange_fail(401, 'Código do app autenticador inválido.', 'reauth_mfa');
        }
    }
    return $record;
}

/** Identidade atual com os campos da exclusão, para a tela se atualizar sem recarregar. */
function orange_account_identity(string $userId): array
{
    $statement = orange_db()->prepare('SELECT * FROM users WHERE id = ? LIMIT 1');
    $statement->execute([$userId]);
    $record = $statement->fetch();
    if (!$record) {
        orange_fail(404, 'Conta não encontrada.');
    }
    return orange_identity($record);
}

/** `POST /api/auth/account/delete` — agenda a exclusão da própria conta. */
function orange_account_delete_request(array $user, array $body): never
{
    orange_auth_rate('account-delete', 5);
    if (($user['role'] ?? '') === 'ADMIN') {
        // Conta da equipe sai pelo painel, por quem tem permissão de equipe: assim o
        // dono não perde o acesso administrativo por um clique e fica o registro de quem removeu.
        orange_fail(403, 'Contas da equipe são removidas no painel, pela pessoa responsável.');
    }
    orange_confirm_password($user, $body);
    // Palavra digitada à mão. O diálogo da tela já avisa; isto é a última catraca
    // contra o clique acidental e contra um POST disparado de fora sem intenção.
    if (orange_string($body, 'confirm') !== 'APAGAR') {
        orange_fail(400, 'Digite APAGAR para confirmar a exclusão.');
    }

    $now = orange_now();
    $scheduled = gmdate('Y-m-d H:i:s', time() + ORANGE_ACCOUNT_DELETION_DAYS * 24 * 60 * 60);
    $update = orange_db()->prepare(
        'UPDATE users SET deletionRequestedAt = ?, deletionScheduledAt = ?, updatedAt = ? WHERE id = ?',
    );
    $update->execute([$now, $scheduled, $now, $user['id']]);
    orange_audit($user, 'account.delete.request', 'user', (string) $user['id'], ['scheduledAt' => $scheduled]);

    // O aviso por e-mail não é enfeite: é como a pessoa descobre o pedido se não foi ela
    // que fez. Falha de SMTP não desfaz a exclusão, só vai para o log.
    try {
        orange_send_account_deletion_notice((string) $user['email'], (string) ($user['name'] ?? ''), $scheduled);
    } catch (Throwable $mailError) {
        error_log('Orange account delete: aviso não enviado: ' . $mailError->getMessage());
    }

    orange_json(200, orange_account_identity((string) $user['id']));
}

/** `POST /api/auth/account/delete/cancel` — desiste da exclusão agendada. */
function orange_account_delete_cancel(array $user): never
{
    $now = orange_now();
    $update = orange_db()->prepare(
        'UPDATE users SET deletionRequestedAt = NULL, deletionScheduledAt = NULL, updatedAt = ?
         WHERE id = ? AND deletionScheduledAt IS NOT NULL',
    );
    $update->execute([$now, $user['id']]);
    if ($update->rowCount() === 0) {
        orange_fail(409, 'Não há exclusão marcada para esta conta.');
    }
    orange_audit($user, 'account.delete.cancel', 'user', (string) $user['id']);
    try {
        orange_send_account_deletion_cancelled((string) $user['email'], (string) ($user['name'] ?? ''));
    } catch (Throwable $mailError) {
        error_log('Orange account delete: aviso de cancelamento não enviado: ' . $mailError->getMessage());
    }
    orange_json(200, orange_account_identity((string) $user['id']));
}

/**
 * Apaga uma conta e desliga dos registros que precisam ficar.
 *
 * O que sai junto pela chave estrangeira (ON DELETE CASCADE): sessões, desafios de MFA,
 * tokens de senha e de confirmação, contas do Google ligadas, chamados do suporte e as
 * mensagens escritas pela pessoa.
 *
 * O que fica, sem o nome: pedidos e cupons usados. São registro fiscal e contábil — a
 * linha continua, o cliente não. `orders.customerEmail` é NOT NULL, então entra um
 * marcador derivado do id (que é aleatório), nunca do e-mail: não há como voltar atrás.
 *
 * Não mexe em `email_unsubscribes`: é a lista de quem pediu para não receber e-mail. Se
 * o endereço saísse de lá, um comunicado futuro poderia alcançar de novo quem saiu.
 */
function orange_purge_account(PDO $db, string $userId): void
{
    $marcador = 'apagado-' . substr(sha1($userId), 0, 12) . '@invalido.local';
    $passos = [
        ['UPDATE orders SET userId = NULL, customerName = NULL, customerEmail = ?, customerPhone = NULL WHERE userId = ?', [$marcador, $userId]],
        ['UPDATE coupon_redemptions SET userId = NULL, email = NULL WHERE userId = ?', [$userId]],
        ['UPDATE email_log SET userId = NULL, toEmail = ? WHERE userId = ?', [$marcador, $userId]],
        ['UPDATE audit_log SET actorEmail = NULL WHERE actorId = ?', [$userId]],
        ['DELETE FROM broadcast_recipients WHERE userId = ?', [$userId]],
        ['DELETE FROM users WHERE id = ?', [$userId]],
    ];
    $db->beginTransaction();
    try {
        foreach ($passos as [$sql, $params]) {
            $statement = $db->prepare($sql);
            $statement->execute($params);
        }
        // Registro de que a exclusão aconteceu, sem nada que identifique a pessoa: o id
        // é um uuid aleatório e a conta que ele apontava não existe mais.
        $log = $db->prepare(
            'INSERT INTO audit_log (id, actorId, actorEmail, action, targetType, targetId, details, ip, createdAt)
             VALUES (?, NULL, NULL, \'account.purged\', \'user\', ?, NULL, NULL, ?)',
        );
        $log->execute([orange_uuid(), $userId, orange_now()]);
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }
}

/**
 * Apaga as contas cujo prazo venceu. Devolve os ids apagados.
 *
 * Chamado pelo cron (tools/purgar-contas.php) e também no login: se o cron parar, a
 * conta não volta a ser usada — a tentativa de entrar apaga antes de responder.
 */
function orange_purge_due_accounts(int $limit = 50): array
{
    $db = orange_db();
    $statement = $db->prepare(
        'SELECT id FROM users
         WHERE deletionScheduledAt IS NOT NULL AND deletionScheduledAt <= ? AND role = \'CUSTOMER\'
         ORDER BY deletionScheduledAt LIMIT ' . max(1, min(500, $limit)),
    );
    $statement->execute([orange_now()]);
    $ids = $statement->fetchAll(PDO::FETCH_COLUMN);
    foreach ($ids as $id) {
        orange_purge_account($db, (string) $id);
    }
    return array_map('strval', $ids);
}

/**
 * Esta conta já passou da data marcada para ser apagada?
 *
 * Aceita linhas de consultas enxutas: quando a coluna não vem, a resposta é "não" —
 * quem decide apagar é sempre uma consulta que trouxe a coluna.
 */
function orange_account_deletion_due(array $user): bool
{
    $scheduled = $user['deletionScheduledAt'] ?? null;
    if ($scheduled === null || $scheduled === '' || ($user['role'] ?? 'CUSTOMER') !== 'CUSTOMER') {
        return false;
    }
    return orange_timestamp((string) $scheduled) <= time();
}

/** Dias que faltam para a conta ser apagada (0 quando a data já passou). */
function orange_deletion_days_left(?string $scheduledAt): int
{
    if ($scheduledAt === null || $scheduledAt === '') {
        return 0;
    }
    return max(0, (int) ceil((orange_timestamp($scheduledAt) - time()) / 86400));
}

function orange_send_account_deletion_notice(string $email, string $name, string $scheduledAt): void
{
    orange_email_default_kind('account_deletion');
    $origin = orange_origin();
    $quando = orange_email_date($scheduledAt);
    $corpo = "Recebemos o pedido para apagar sua conta Orange. Ela será apagada em {$quando}, junto com seus atendimentos."
        . ' Até essa data nada muda: você continua entrando normalmente.'
        . ' Se não foi você que pediu, entre na sua conta e cancele — e troque sua senha.';
    orange_send_email(
        $email,
        'Sua conta Orange será apagada — Bebaorange',
        "Olá, {$name}. {$corpo}\n\nCancelar: {$origin}/central-de-operacoes\n",
        orange_email_html(
            $origin,
            $name,
            'Sua conta será apagada em ' . $quando,
            'Pedido de exclusão recebido',
            $quando,
            'Esta é a data em que sua conta e seus atendimentos serão apagados.',
            $corpo,
            'Cancelar a exclusão',
            $origin . '/central-de-operacoes',
            'Pedidos já feitos continuam registrados por obrigação fiscal, sem seu nome, e-mail ou telefone.',
        ),
    );
}

function orange_send_account_deletion_cancelled(string $email, string $name): void
{
    orange_email_default_kind('account_deletion');
    $origin = orange_origin();
    $corpo = 'A exclusão da sua conta Orange foi cancelada. Nada foi apagado e sua conta segue normal.'
        . ' Se não foi você que cancelou, troque sua senha agora.';
    orange_send_email(
        $email,
        'Exclusão cancelada — Bebaorange',
        "Olá, {$name}. {$corpo}\n\nSua conta: {$origin}/central-de-operacoes\n",
        orange_email_html(
            $origin,
            $name,
            'A exclusão da sua conta foi cancelada',
            'Exclusão cancelada',
            'Nada foi apagado',
            'Sua conta e seus atendimentos continuam no lugar.',
            $corpo,
            'Abrir minha conta',
            $origin . '/central-de-operacoes',
            'Você pode pedir a exclusão de novo quando quiser, em Minha conta.',
        ),
    );
}

/** "5 de dezembro de 2026" a partir do DATETIME do banco (UTC). */
function orange_email_date(string $value): string
{
    $meses = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
        'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
    $tempo = orange_timestamp($value);
    return gmdate('j', $tempo) . ' de ' . $meses[(int) gmdate('n', $tempo) - 1] . ' de ' . gmdate('Y', $tempo);
}

// ---------------------------------------------------------------------------------------------
// Exportar meus dados (LGPD art. 18, II e V)
// ---------------------------------------------------------------------------------------------

/**
 * `POST /api/auth/account/export` — devolve tudo que a Orange guarda sobre a pessoa.
 *
 * Pede a senha (e o MFA) pelo mesmo motivo da exclusão: o pacote reúne num arquivo só o
 * endereço, o telefone, os pedidos e as conversas com o atendimento. Quem pegar um
 * aparelho destravado não leva isso com um clique.
 *
 * Sai como JSON e não como CSV porque há listas dentro de listas (itens do pedido,
 * mensagens do atendimento) — o formato precisa ser legível por máquina para servir de
 * portabilidade, e é o navegador que salva o arquivo.
 */
function orange_account_export(array $user, array $body): never
{
    orange_auth_rate('account-export', 5);
    orange_confirm_password($user, $body);
    $db = orange_db();
    $id = (string) $user['id'];

    $conta = $db->prepare(
        'SELECT id, email, pendingEmail, name, whatsapp, role, emailVerified, mfaEnabled,
                termsAcceptedAt, termsVersion, signupMethod, signupReferrer,
                utmSource, utmMedium, utmCampaign, passwordChangedAt,
                deletionRequestedAt, deletionScheduledAt, lastLoginAt, createdAt, updatedAt
         FROM users WHERE id = ? LIMIT 1',
    );
    $conta->execute([$id]);
    $linha = $conta->fetch();
    if (!is_array($linha)) {
        orange_fail(404, 'Conta não encontrada.');
    }
    // Nunca entram no pacote, mesmo sendo "dados da pessoa": passwordHash, mfaSecret,
    // mfaPendingSecret e mfaBackupCodes. São credenciais — entregar isso num arquivo que
    // a pessoa vai guardar na pasta de downloads é entregar a conta junto.
    $linha['emailVerified'] = (bool) $linha['emailVerified'];
    $linha['mfaEnabled'] = (bool) $linha['mfaEnabled'];
    foreach (['termsAcceptedAt', 'passwordChangedAt', 'deletionRequestedAt', 'deletionScheduledAt', 'lastLoginAt', 'createdAt', 'updatedAt'] as $campo) {
        $linha[$campo] = orange_iso_date($linha[$campo] === null ? null : (string) $linha[$campo]);
    }

    $pedidos = $db->prepare(
        'SELECT o.code, o.items, o.subtotalCents, o.discountCents, o.totalCents, o.couponCode,
                o.paymentStatus, o.deliveryStatus, o.customerName, o.customerEmail, o.customerPhone,
                o.foundersNumber, o.createdAt, o.paidAt, o.deliveredAt,
                p.name AS pontoNome, p.address AS pontoEndereco
         FROM orders o LEFT JOIN pickup_points p ON p.id = o.pickupPointId
         WHERE o.userId = ? ORDER BY o.createdAt',
    );
    $pedidos->execute([$id]);
    $listaPedidos = array_map(static fn (array $r): array => [
        'codigo' => $r['code'],
        'itens' => function_exists('orange_order_items') ? orange_order_items($r['items']) : $r['items'],
        'subtotalCentavos' => (int) $r['subtotalCents'],
        'descontoCentavos' => (int) $r['discountCents'],
        'totalCentavos' => (int) $r['totalCents'],
        'cupom' => $r['couponCode'],
        'pagamento' => $r['paymentStatus'],
        'entrega' => $r['deliveryStatus'],
        'nomeInformado' => $r['customerName'],
        'emailInformado' => $r['customerEmail'],
        'telefoneInformado' => $r['customerPhone'],
        'numeroFounders' => $r['foundersNumber'] === null ? null : (int) $r['foundersNumber'],
        'pontoDeRetirada' => $r['pontoNome'] === null ? null : ['nome' => $r['pontoNome'], 'endereco' => $r['pontoEndereco']],
        'criadoEm' => orange_iso_date($r['createdAt'] === null ? null : (string) $r['createdAt']),
        'pagoEm' => orange_iso_date($r['paidAt'] === null ? null : (string) $r['paidAt']),
        'entregueEm' => orange_iso_date($r['deliveredAt'] === null ? null : (string) $r['deliveredAt']),
    ], $pedidos->fetchAll());

    // Atendimentos com as mensagens, inclusive as da equipe: a conversa é dado da pessoa.
    // Ficam de fora as notas internas (kind NOTE), que são comunicação interna da Orange.
    $chamados = $db->prepare(
        'SELECT id, protocol, subject, status, contactPreference, whatsapp, createdAt, updatedAt
         FROM support_tickets WHERE userId = ? ORDER BY createdAt',
    );
    $chamados->execute([$id]);
    $listaChamados = [];
    $mensagens = $db->prepare(
        'SELECT kind, content, createdAt, authorId FROM ticket_messages
         WHERE ticketId = ? AND kind <> \'NOTE\' ORDER BY createdAt',
    );
    foreach ($chamados->fetchAll() as $chamado) {
        $mensagens->execute([$chamado['id']]);
        $listaChamados[] = [
            'protocolo' => $chamado['protocol'],
            'assunto' => $chamado['subject'],
            'situacao' => $chamado['status'],
            'contatoPreferido' => $chamado['contactPreference'],
            'whatsapp' => $chamado['whatsapp'],
            'criadoEm' => orange_iso_date($chamado['createdAt'] === null ? null : (string) $chamado['createdAt']),
            'atualizadoEm' => orange_iso_date($chamado['updatedAt'] === null ? null : (string) $chamado['updatedAt']),
            'mensagens' => array_map(static fn (array $m): array => [
                // authorId nulo = bot ou mensagem automática; igual ao id da pessoa = ela mesma.
                'de' => ((string) ($m['authorId'] ?? '')) === $id ? 'voce' : 'orange',
                'tipo' => $m['kind'],
                'texto' => $m['content'],
                'quando' => orange_iso_date($m['createdAt'] === null ? null : (string) $m['createdAt']),
            ], $mensagens->fetchAll()),
        ];
    }

    $cupons = $db->prepare(
        'SELECT c.code, r.amountOffCents, r.createdAt FROM coupon_redemptions r
         JOIN coupons c ON c.id = r.couponId WHERE r.userId = ? ORDER BY r.createdAt',
    );
    $cupons->execute([$id]);
    $listaCupons = array_map(static fn (array $r): array => [
        'codigo' => $r['code'],
        'descontoCentavos' => (int) $r['amountOffCents'],
        'usadoEm' => orange_iso_date($r['createdAt'] === null ? null : (string) $r['createdAt']),
    ], $cupons->fetchAll());

    // Só assunto e data: o conteúdo das mensagens não é guardado, e o relatório serve
    // para a pessoa conferir o que a Orange mandou para o endereço dela.
    $emails = $db->prepare(
        'SELECT subject, kind, status, createdAt FROM email_log
         WHERE userId = ? OR toEmail = ? ORDER BY createdAt',
    );
    $emails->execute([$id, strtolower((string) $user['email'])]);
    $listaEmails = array_map(static fn (array $r): array => [
        'assunto' => $r['subject'],
        'tipo' => $r['kind'],
        'situacao' => $r['status'],
        'quando' => orange_iso_date($r['createdAt'] === null ? null : (string) $r['createdAt']),
    ], $emails->fetchAll());

    $sessoes = $db->prepare('SELECT userAgent, ip, createdAt, lastSeenAt, expiresAt FROM auth_sessions WHERE userId = ? ORDER BY createdAt');
    $sessoes->execute([$id]);
    $listaSessoes = array_map(static fn (array $r): array => [
        'aparelho' => $r['userAgent'],
        'ip' => $r['ip'],
        'entrouEm' => orange_iso_date($r['createdAt'] === null ? null : (string) $r['createdAt']),
        'ultimoUsoEm' => orange_iso_date($r['lastSeenAt'] === null ? null : (string) $r['lastSeenAt']),
        'expiraEm' => orange_iso_date($r['expiresAt'] === null ? null : (string) $r['expiresAt']),
    ], $sessoes->fetchAll());

    orange_audit($user, 'account.export', 'user', $id, [
        'pedidos' => count($listaPedidos),
        'atendimentos' => count($listaChamados),
    ]);

    orange_json(200, [
        'geradoEm' => orange_iso_date(orange_now()),
        'sobre' => 'Cópia dos dados que a Orange guarda sobre esta conta, pedida pela própria pessoa (LGPD, art. 18).',
        'naoIncluido' => 'Senha, segredo do MFA e códigos de recuperação não entram neste arquivo: são credenciais de acesso.',
        'conta' => $linha,
        'pedidos' => $listaPedidos,
        'atendimentos' => $listaChamados,
        'cuponsUsados' => $listaCupons,
        'emailsRecebidos' => $listaEmails,
        'sessoesAbertas' => $listaSessoes,
    ]);
}

// ---------------------------------------------------------------------------------------------
// Trocar o e-mail da conta
// ---------------------------------------------------------------------------------------------

/** Horas que o link de confirmação do e-mail novo continua valendo. */
const ORANGE_EMAIL_CHANGE_HOURS = 24;

/**
 * `POST /api/auth/email/change` — pede a troca do e-mail da conta.
 *
 * O endereço novo só vale depois de confirmado no link que chega NELE: é a prova de que
 * a pessoa abre aquela caixa. Até lá a conta continua inteira no endereço antigo, que
 * também recebe um aviso — é assim que a pessoa descobre uma troca que não pediu, que é
 * exatamente como se rouba uma conta (trocar o e-mail e depois pedir "esqueci a senha").
 *
 * Guarda em users.pendingEmail e não no token: um lugar só com o endereço, e a tela
 * consegue mostrar "aguardando confirmação" sem procurar token nenhum.
 */
function orange_email_change_request(array $user, array $body): never
{
    orange_auth_rate('email-change', 5);
    if (($user['role'] ?? '') === 'ADMIN') {
        orange_fail(403, 'O e-mail de contas da equipe é alterado no painel.');
    }
    orange_confirm_password($user, $body);
    // O que a pessoa digitou vem antes do que o servidor tem: um endereço torto merece
    // "confira o e-mail", não "o servidor de e-mail está fora".
    $novo = strtolower(orange_string($body, 'email'));
    if (!orange_validate_email($novo)) {
        orange_fail(400, 'Informe um endereço de e-mail válido.');
    }
    if ($novo === strtolower((string) $user['email'])) {
        orange_fail(400, 'Este já é o e-mail da sua conta.');
    }
    if (!orange_smtp_configured()) {
        orange_fail(503, 'O envio de e-mail não está configurado. Tente novamente mais tarde.');
    }

    $db = orange_db();
    $now = orange_now();
    $db->beginTransaction();
    try {
        // Trava a conta e confere que ninguém usa o endereço novo. A conferência se repete
        // na confirmação: entre o pedido e o clique, alguém pode ter se cadastrado com ele.
        $lock = $db->prepare('SELECT id FROM users WHERE id = ? LIMIT 1 FOR UPDATE');
        $lock->execute([$user['id']]);
        $lock->fetch();
        $ocupado = $db->prepare('SELECT 1 FROM users WHERE email = ? AND id <> ? LIMIT 1');
        $ocupado->execute([$novo, $user['id']]);
        if ($ocupado->fetchColumn()) {
            // Mesma resposta de um endereço livre seria melhor contra enumeração, mas aqui
            // a pessoa precisa saber por que a troca não vai acontecer. Já está autenticada
            // e com a senha confirmada, então isto não entrega nada a um desconhecido.
            orange_fail(409, 'Este e-mail já está em uso por outra conta.');
        }
        $update = $db->prepare('UPDATE users SET pendingEmail = ?, updatedAt = ? WHERE id = ?');
        $update->execute([$novo, $now, $user['id']]);
        $apagar = $db->prepare('DELETE FROM email_change_tokens WHERE userId = ?');
        $apagar->execute([$user['id']]);
        $token = orange_random_token();
        $insert = $db->prepare(
            'INSERT INTO email_change_tokens (id, tokenHash, userId, expiresAt, createdAt) VALUES (?, ?, ?, ?, ?)',
        );
        $insert->execute([
            orange_uuid(),
            orange_token_hash($token),
            $user['id'],
            gmdate('Y-m-d H:i:s', time() + ORANGE_EMAIL_CHANGE_HOURS * 3600),
            $now,
        ]);
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }

    $nome = (string) ($user['name'] ?? '');
    // O link é o que faz a troca acontecer: se ele não sai, a troca não anda, então aqui
    // a falha de SMTP derruba o pedido (ao contrário do aviso da exclusão, que é só aviso).
    try {
        orange_send_email_change_confirm($novo, $nome, $token);
    } catch (Throwable $mailError) {
        $limpar = orange_db()->prepare('UPDATE users SET pendingEmail = NULL WHERE id = ?');
        $limpar->execute([$user['id']]);
        $apagar = orange_db()->prepare('DELETE FROM email_change_tokens WHERE userId = ?');
        $apagar->execute([$user['id']]);
        error_log('Orange email change: link não enviado: ' . $mailError->getMessage());
        orange_fail(503, 'Não conseguimos enviar o link para o e-mail novo. Confira o endereço e tente de novo.');
    }
    // Aviso ao endereço ANTIGO. Falhar aqui não desfaz nada: o link já foi, e a troca
    // ainda depende de ser confirmada.
    try {
        orange_send_email_change_notice((string) $user['email'], $nome, $novo);
    } catch (Throwable $mailError) {
        error_log('Orange email change: aviso ao endereço antigo não enviado: ' . $mailError->getMessage());
    }

    orange_audit($user, 'account.email.change_request', 'user', (string) $user['id']);
    orange_json(200, orange_account_identity((string) $user['id']));
}

/**
 * `POST /api/auth/email/change/confirm` — aplica a troca com o token do e-mail novo.
 *
 * Sem exigir sessão: o link é aberto na caixa nova, que pode estar em outro aparelho.
 * O token é a autorização, e ele só chegou lá porque a senha já havia sido confirmada.
 */
function orange_email_change_confirm(array $body): never
{
    orange_auth_rate('email-change-confirm', 10);
    $token = orange_string($body, 'token');
    if (strlen($token) < 32 || strlen($token) > 128) {
        orange_fail(400, 'Link inválido ou expirado.');
    }
    $db = orange_db();
    $db->beginTransaction();
    try {
        $statement = $db->prepare(
            'SELECT id, userId FROM email_change_tokens
             WHERE tokenHash = ? AND usedAt IS NULL AND expiresAt > ? LIMIT 1',
        );
        $statement->execute([orange_token_hash($token), orange_now()]);
        $record = $statement->fetch();
        if (!$record) {
            orange_fail(401, 'Link inválido ou expirado.');
        }
        $lock = $db->prepare('SELECT id, email, pendingEmail, name FROM users WHERE id = ? LIMIT 1 FOR UPDATE');
        $lock->execute([$record['userId']]);
        $pessoa = $lock->fetch();
        if (!is_array($pessoa) || $pessoa['pendingEmail'] === null || $pessoa['pendingEmail'] === '') {
            orange_fail(409, 'Não há troca de e-mail pendente nesta conta.');
        }
        $novo = strtolower((string) $pessoa['pendingEmail']);
        $antigo = (string) $pessoa['email'];
        $ocupado = $db->prepare('SELECT 1 FROM users WHERE email = ? AND id <> ? LIMIT 1');
        $ocupado->execute([$novo, $pessoa['id']]);
        if ($ocupado->fetchColumn()) {
            $limpar = $db->prepare('UPDATE users SET pendingEmail = NULL, updatedAt = ? WHERE id = ?');
            $limpar->execute([orange_now(), $pessoa['id']]);
            $db->commit();
            orange_fail(409, 'Este e-mail foi usado por outra conta enquanto você confirmava. Peça a troca de novo com outro endereço.');
        }
        $now = orange_now();
        $usar = $db->prepare('UPDATE email_change_tokens SET usedAt = ? WHERE id = ? AND usedAt IS NULL');
        $usar->execute([$now, $record['id']]);
        if ($usar->rowCount() !== 1) {
            orange_fail(401, 'Link inválido ou expirado.');
        }
        // emailVerified continua true: o endereço novo acabou de provar que recebe.
        $trocar = $db->prepare(
            'UPDATE users SET email = ?, pendingEmail = NULL, emailVerified = true, updatedAt = ? WHERE id = ?',
        );
        $trocar->execute([$novo, $now, $pessoa['id']]);
        // Derruba todas as sessões: se a troca foi obra de outra pessoa, ela sai junto —
        // e quem é dono da caixa nova entra de novo com a senha, que não mudou.
        $sessoes = $db->prepare('DELETE FROM auth_sessions WHERE userId = ?');
        $sessoes->execute([$pessoa['id']]);
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        throw $error;
    }

    orange_clear_cookie('orange_session');
    orange_json(200, ['ok' => true, 'email' => $novo, 'antigo' => $antigo]);
}

/** `POST /api/auth/email/change/cancel` — desiste da troca pendente. */
function orange_email_change_cancel(array $user): never
{
    $now = orange_now();
    $db = orange_db();
    $update = $db->prepare(
        'UPDATE users SET pendingEmail = NULL, updatedAt = ? WHERE id = ? AND pendingEmail IS NOT NULL',
    );
    $update->execute([$now, $user['id']]);
    if ($update->rowCount() === 0) {
        orange_fail(409, 'Não há troca de e-mail pendente nesta conta.');
    }
    $apagar = $db->prepare('DELETE FROM email_change_tokens WHERE userId = ?');
    $apagar->execute([$user['id']]);
    orange_audit($user, 'account.email.change_cancel', 'user', (string) $user['id']);
    orange_json(200, orange_account_identity((string) $user['id']));
}

function orange_send_email_change_confirm(string $email, string $name, string $token): void
{
    orange_email_default_kind('email_change');
    $origin = orange_origin();
    $link = $origin . '/trocar-email?token=' . rawurlencode($token);
    $corpo = 'Você pediu para usar este endereço na sua conta Orange. Confirme no botão abaixo e ele passa a ser'
        . ' o e-mail de entrada. O link vale por ' . ORANGE_EMAIL_CHANGE_HOURS . ' horas.'
        . ' Se não foi você, ignore esta mensagem: nada muda sem este clique.';
    orange_send_email(
        $email,
        'Confirme seu novo e-mail — Bebaorange',
        "Olá, {$name}. {$corpo}\n\nConfirmar: {$link}\n",
        orange_email_html(
            $origin,
            $name,
            'Confirme seu novo e-mail da conta Orange',
            'Confirme seu novo e-mail',
            'Vale por ' . ORANGE_EMAIL_CHANGE_HOURS . ' horas',
            'Depois disso o link expira e a troca precisa ser pedida de novo.',
            $corpo,
            'Confirmar este e-mail',
            $link,
            'Ao confirmar, todos os aparelhos conectados saem da conta e você entra de novo com a mesma senha.',
        ),
    );
}

function orange_send_email_change_notice(string $email, string $name, string $novo): void
{
    orange_email_default_kind('email_change');
    $origin = orange_origin();
    $corpo = "Pediram para trocar o e-mail da sua conta Orange para {$novo}. A troca só acontece quando o"
        . ' endereço novo confirmar o link que enviamos para ele. Se não foi você, entre na sua conta agora,'
        . ' cancele a troca e troque sua senha.';
    orange_send_email(
        $email,
        'Pediram para trocar o e-mail da sua conta — Bebaorange',
        "Olá, {$name}. {$corpo}\n\nSua conta: {$origin}/central-de-operacoes\n",
        orange_email_html(
            $origin,
            $name,
            'Pediram para trocar o e-mail da sua conta Orange',
            'Pediram para trocar seu e-mail',
            $novo,
            'É este o endereço que passaria a entrar na sua conta.',
            $corpo,
            'Abrir minha conta',
            $origin . '/central-de-operacoes',
            'Enquanto a troca não for confirmada, sua conta continua inteira neste endereço.',
        ),
    );
}

// ---------------------------------------------------------------------------------------------
// Aparelhos conectados
// ---------------------------------------------------------------------------------------------

/**
 * Nome curto do aparelho a partir do User-Agent, para a pessoa se reconhecer na lista.
 *
 * Não é identificação: é só "Chrome no Android". User-Agent é texto que o cliente manda,
 * então nada aqui pode ser confiado — por isso só sai desta função o que está na tabela
 * abaixo, nunca um pedaço do texto recebido.
 */
function orange_session_device(?string $userAgent): string
{
    $ua = (string) $userAgent;
    if ($ua === '') {
        return 'Aparelho desconhecido';
    }
    $sistema = '';
    foreach ([
        'Android' => 'Android', 'iPhone' => 'iPhone', 'iPad' => 'iPad', 'Macintosh' => 'Mac',
        'Windows' => 'Windows', 'CrOS' => 'ChromeOS', 'Linux' => 'Linux',
    ] as $marca => $rotulo) {
        if (stripos($ua, $marca) !== false) {
            $sistema = $rotulo;
            break;
        }
    }
    $navegador = '';
    foreach ([
        'Edg' => 'Edge', 'OPR' => 'Opera', 'SamsungBrowser' => 'Samsung Internet',
        'Firefox' => 'Firefox', 'Chrome' => 'Chrome', 'Safari' => 'Safari',
    ] as $marca => $rotulo) {
        if (stripos($ua, $marca) !== false) {
            $navegador = $rotulo;
            break;
        }
    }
    if ($navegador !== '' && $sistema !== '') {
        return $navegador . ' no ' . $sistema;
    }
    // Um dos dois reconhecido já ajuda; nenhum, e a lista diz só a data e o ip.
    return $navegador !== '' ? $navegador : ($sistema !== '' ? $sistema : 'Aparelho não identificado');
}

/** `GET /api/auth/sessions` — aparelhos com a conta aberta agora. */
function orange_sessions_list(array $user): never
{
    $atual = orange_token_hash((string) orange_cookie('orange_session'));
    $statement = orange_db()->prepare(
        'SELECT tokenHash, userAgent, ip, createdAt, lastSeenAt, expiresAt FROM auth_sessions
         WHERE userId = ? AND expiresAt > ? ORDER BY createdAt DESC',
    );
    $statement->execute([$user['id'], orange_now()]);
    $sessoes = array_map(static fn (array $r): array => [
        // O tokenHash nunca sai daqui: ele é o equivalente da senha da sessão.
        'atual' => hash_equals((string) $r['tokenHash'], $atual),
        'aparelho' => orange_session_device($r['userAgent'] === null ? null : (string) $r['userAgent']),
        'ip' => $r['ip'],
        'entrouEm' => orange_iso_date($r['createdAt'] === null ? null : (string) $r['createdAt']),
        'ultimoUsoEm' => orange_iso_date($r['lastSeenAt'] === null ? null : (string) $r['lastSeenAt']),
        'expiraEm' => orange_iso_date($r['expiresAt'] === null ? null : (string) $r['expiresAt']),
    ], $statement->fetchAll());
    orange_json(200, ['sessions' => $sessoes]);
}

/** `POST /api/auth/sessions/revoke-others` — tira a conta de todos os outros aparelhos. */
function orange_sessions_revoke_others(array $user): never
{
    orange_auth_rate('sessions-revoke', 10);
    $atual = orange_token_hash((string) orange_cookie('orange_session'));
    $delete = orange_db()->prepare('DELETE FROM auth_sessions WHERE userId = ? AND tokenHash <> ?');
    $delete->execute([$user['id'], $atual]);
    $quantas = $delete->rowCount();
    // Desafios de MFA pendentes caem junto: um login pela metade também é um acesso aberto.
    $challenges = orange_db()->prepare('DELETE FROM auth_challenges WHERE userId = ?');
    $challenges->execute([$user['id']]);
    orange_audit($user, 'account.sessions.revoke_others', 'user', (string) $user['id'], ['sessoes' => $quantas]);
    orange_json(200, ['ok' => true, 'encerradas' => $quantas]);
}

function orange_account_route(string $method, string $path): bool
{
    if ($method === 'POST' && $path === '/api/auth/account/delete') {
        orange_account_delete_request(orange_auth_user(), orange_body());
    }
    if ($method === 'POST' && $path === '/api/auth/account/delete/cancel') {
        orange_account_delete_cancel(orange_auth_user());
    }
    if ($method === 'POST' && $path === '/api/auth/account/export') {
        orange_account_export(orange_auth_user(), orange_body());
    }
    if ($method === 'POST' && $path === '/api/auth/email/change') {
        orange_email_change_request(orange_auth_user(), orange_body());
    }
    // Sem sessão: o link chega na caixa nova, que pode estar em outro aparelho.
    if ($method === 'POST' && $path === '/api/auth/email/change/confirm') {
        orange_email_change_confirm(orange_body());
    }
    if ($method === 'POST' && $path === '/api/auth/email/change/cancel') {
        orange_email_change_cancel(orange_auth_user());
    }
    if ($path === '/api/auth/sessions') {
        if ($method !== 'GET') {
            orange_fail(405, 'Use GET para ver os aparelhos conectados.');
        }
        orange_sessions_list(orange_auth_user());
    }
    if ($method === 'POST' && $path === '/api/auth/sessions/revoke-others') {
        orange_sessions_revoke_others(orange_auth_user());
    }
    return false;
}
