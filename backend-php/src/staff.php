<?php

declare(strict_types=1);

// Equipe: criar contas de funcionários, mudar nível/permissões, bloquear (GET/POST/PATCH /api/admin/staff...).
// Rotas protegidas com orange_require_permission('...') (src/permissions.php).
// Toda alteração feita pelo painel registra orange_audit(...) (src/audit.php).

function orange_staff_route(string $method, string $path): bool
{
    return false;
}
