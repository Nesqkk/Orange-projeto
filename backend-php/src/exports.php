<?php

declare(strict_types=1);

// Exportação CSV de clientes (GET /api/admin/exports/customers.csv).
// Rotas protegidas com orange_require_permission('...') (src/permissions.php).
// Toda alteração feita pelo painel registra orange_audit(...) (src/audit.php).

function orange_exports_route(string $method, string $path): bool
{
    return false;
}
