<?php

declare(strict_types=1);

// Ver erros da API pelo painel (GET /api/admin/errors).
// Rotas protegidas com orange_require_permission('...') (src/permissions.php).
// Toda alteração feita pelo painel registra orange_audit(...) (src/audit.php).

function orange_api_errors_route(string $method, string $path): bool
{
    return false;
}
