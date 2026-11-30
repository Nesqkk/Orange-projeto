<?php

declare(strict_types=1);

// Sistema de privilégios da equipe Orange.
//
// Toda conta da equipe tem role = 'ADMIN' e um nível (adminLevel):
//   OWNER   dono: acesso total, único que cria/edita contas da equipe e muda níveis.
//   MANAGER gerente: o que estiver na lista de permissões (padrão: quase tudo, menos equipe).
//   STAFF   funcionário: o que estiver na lista de permissões (padrão: só leitura e atendimento).
// As permissões ficam em users.permissions (JSON com as chaves abaixo).
//
// Uso nas rotas:  $admin = orange_require_permission('coupons.manage');

const ORANGE_ADMIN_LEVELS = ['OWNER', 'MANAGER', 'STAFF'];

/** Chave => [rótulo, grupo]. Novas áreas do painel devem registrar a chave aqui. */
const ORANGE_PERMISSIONS = [
    'dashboard.view' => ['Ver visão geral', 'Geral'],
    'customers.view' => ['Ver clientes', 'Clientes'],
    'customers.manage' => ['Criar, editar, bloquear e excluir clientes', 'Clientes'],
    'customers.export' => ['Exportar clientes (CSV)', 'Clientes'],
    'support.manage' => ['Atender chamados', 'Atendimento'],
    'support.configure' => ['Configurar atendimento, bot e respostas rápidas', 'Atendimento'],
    'plans.manage' => ['Gerenciar planos', 'Catálogo'],
    'broadcasts.send' => ['Enviar comunicados', 'Marketing'],
    'coupons.manage' => ['Gerenciar cupons', 'Marketing'],
    'metrics.view' => ['Ver métricas e origem dos leads', 'Marketing'],
    'orders.manage' => ['Gerenciar pedidos da pré-venda', 'Vendas'],
    'products.manage' => ['Editar produtos da loja (preço, imagem, à venda)', 'Vendas'],
    'pickup.manage' => ['Gerenciar pontos de retirada e máquinas', 'Operação'],
    'emails.view' => ['Ver histórico de e-mails e reenviar', 'Sistema'],
    'logs.view' => ['Ver erros da API', 'Sistema'],
    'audit.view' => ['Ver registro de ações da equipe', 'Sistema'],
    'staff.manage' => ['Gerenciar equipe e níveis de acesso', 'Sistema'],
];

const ORANGE_DEFAULT_PERMISSIONS = [
    'MANAGER' => [
        'dashboard.view', 'customers.view', 'customers.manage', 'customers.export', 'support.manage', 'support.configure',
        'plans.manage', 'broadcasts.send', 'coupons.manage', 'metrics.view', 'orders.manage',
        'products.manage', 'pickup.manage', 'emails.view', 'logs.view', 'audit.view',
    ],
    'STAFF' => ['dashboard.view', 'customers.view', 'support.manage', 'orders.manage'],
];

/**
 * Passos de segurança que faltam para a conta da equipe usar o painel:
 *   "password" = ainda está com a senha provisória que o dono criou;
 *   "mfa"      = o dono exigiu verificação em duas etapas e ela não foi ativada.
 */
function orange_staff_pending(array $user): array
{
    if (($user['role'] ?? '') !== 'ADMIN') {
        return [];
    }
    $pending = [];
    if (!empty($user['mustChangePassword'])) {
        $pending[] = 'password';
    }
    if (!empty($user['mfaRequired']) && empty($user['mfaEnabled'])) {
        $pending[] = 'mfa';
    }
    return $pending;
}

/**
 * Lista efetiva de permissões de uma conta da equipe (OWNER recebe todas).
 * Com passo de segurança pendente, a conta não tem permissão nenhuma até concluir
 * ($ignorePending = true só para mostrar a lista configurada na tela da equipe).
 */
function orange_staff_permissions(array $user, bool $ignorePending = false): array
{
    if (($user['role'] ?? '') !== 'ADMIN') {
        return [];
    }
    if (!$ignorePending && orange_staff_pending($user) !== []) {
        return [];
    }
    $level = $user['adminLevel'] ?? null;
    // Contas ADMIN antigas sem nível (antes da migration) continuam com acesso total.
    if ($level === null || $level === '' || $level === 'OWNER') {
        return array_keys(ORANGE_PERMISSIONS);
    }
    $stored = is_string($user['permissions'] ?? null) ? json_decode($user['permissions'], true) : null;
    $list = is_array($stored) ? $stored : (ORANGE_DEFAULT_PERMISSIONS[$level] ?? []);
    return array_values(array_intersect(array_keys(ORANGE_PERMISSIONS), array_map('strval', $list)));
}

function orange_is_owner(array $user): bool
{
    return ($user['role'] ?? '') === 'ADMIN' && in_array($user['adminLevel'] ?? null, [null, '', 'OWNER'], true);
}

function orange_has_permission(array $user, string $permission): bool
{
    return in_array($permission, orange_staff_permissions($user), true);
}

/** Exige sessão da equipe com a permissão pedida; devolve o usuário (com 'permissions' já resolvidas). */
function orange_require_permission(string $permission): array
{
    if (!isset(ORANGE_PERMISSIONS[$permission])) {
        throw new LogicException('Permissão desconhecida: ' . $permission);
    }
    $user = orange_auth_user(true);
    orange_require_security_done($user);
    if (!orange_has_permission($user, $permission)) {
        orange_fail(403, 'Seu nível de acesso não permite esta ação. Peça ao dono da conta para liberar "'
            . ORANGE_PERMISSIONS[$permission][0] . '".');
    }
    return $user;
}

function orange_require_security_done(array $user): void
{
    $pending = orange_staff_pending($user);
    if (in_array('password', $pending, true)) {
        orange_fail(403, 'Troque a senha provisória antes de usar o painel.', 'password_change');
    }
    if (in_array('mfa', $pending, true)) {
        orange_fail(403, 'O dono da conta exige a verificação em duas etapas. Ative em "Meu acesso" para continuar.', 'mfa_required');
    }
}

/** Ações sensíveis (mexer na equipe) pedem a senha de novo; vale por ORANGE_ELEVATION_MINUTES. */
const ORANGE_ELEVATION_MINUTES = 10;

function orange_require_elevated(array $user): void
{
    if (empty($user['elevated'])) {
        orange_fail(403, 'Confirme sua senha para mexer na equipe.', 'reauth');
    }
}

/** Resumo do acesso da própria conta: o que pode, o que não pode e o que falta. */
function orange_access_summary(array $user): array
{
    $allowed = orange_staff_permissions($user, true);
    $items = [];
    foreach (ORANGE_PERMISSIONS as $key => [$label, $group]) {
        $items[] = ['key' => $key, 'label' => $label, 'group' => $group, 'allowed' => in_array($key, $allowed, true)];
    }
    $creator = null;
    if (!empty($user['createdBy'])) {
        $statement = orange_db()->prepare('SELECT name, email FROM users WHERE id = ? LIMIT 1');
        $statement->execute([$user['createdBy']]);
        $creator = $statement->fetch() ?: null;
    }
    return [
        'level' => ($user['adminLevel'] ?? null) ?: 'OWNER',
        'isOwner' => orange_is_owner($user),
        'permissions' => $items,
        'pending' => orange_staff_pending($user),
        'mfaEnabled' => (bool) ($user['mfaEnabled'] ?? false),
        'mfaRequired' => (bool) ($user['mfaRequired'] ?? false),
        'createdBy' => $creator,
        'createdAt' => orange_iso_date($user['createdAt'] ?? null),
        'lastLoginAt' => orange_iso_date($user['lastLoginAt'] ?? null),
    ];
}

/** Normaliza uma lista vinda do painel: só chaves conhecidas, sem repetição. */
function orange_clean_permissions(mixed $value): array
{
    if (!is_array($value)) {
        orange_fail(400, 'Envie as permissões como uma lista.');
    }
    $clean = [];
    foreach ($value as $item) {
        if (!is_string($item) || !isset(ORANGE_PERMISSIONS[$item])) {
            orange_fail(400, 'Permissão inválida: ' . (is_string($item) ? $item : '?') . '.');
        }
        $clean[$item] = true;
    }
    return array_keys($clean);
}

/** Catálogo para o painel montar as caixas de seleção. */
function orange_permission_catalog(): array
{
    $items = [];
    foreach (ORANGE_PERMISSIONS as $key => [$label, $group]) {
        $items[] = ['key' => $key, 'label' => $label, 'group' => $group];
    }
    return ['levels' => ORANGE_ADMIN_LEVELS, 'permissions' => $items, 'defaults' => ORANGE_DEFAULT_PERMISSIONS];
}
