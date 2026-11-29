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
        'dashboard.view', 'customers.view', 'customers.manage', 'customers.export', 'support.manage',
        'plans.manage', 'broadcasts.send', 'coupons.manage', 'metrics.view', 'orders.manage',
        'products.manage', 'pickup.manage', 'emails.view', 'logs.view', 'audit.view',
    ],
    'STAFF' => ['dashboard.view', 'customers.view', 'support.manage', 'orders.manage'],
];

/** Lista efetiva de permissões de uma conta da equipe (OWNER recebe todas). */
function orange_staff_permissions(array $user): array
{
    if (($user['role'] ?? '') !== 'ADMIN') {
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
    if (!orange_has_permission($user, $permission)) {
        orange_fail(403, 'Seu nível de acesso não permite esta ação. Peça ao dono da conta para liberar "'
            . ORANGE_PERMISSIONS[$permission][0] . '".');
    }
    return $user;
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
