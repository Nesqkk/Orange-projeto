<?php

declare(strict_types=1);

/**
 * Conta do cliente: aceite das políticas e exclusão pedida pela própria pessoa.
 *
 * Fica fora de auth.php porque são dois assuntos independentes do login e o arquivo
 * de lá já passa de 700 linhas.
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

function orange_account_route(string $method, string $path): bool
{
    if ($method === 'POST' && $path === '/api/auth/account/delete') {
        orange_account_delete_request(orange_auth_user(), orange_body());
    }
    if ($method === 'POST' && $path === '/api/auth/account/delete/cancel') {
        orange_account_delete_cancel(orange_auth_user());
    }
    return false;
}
