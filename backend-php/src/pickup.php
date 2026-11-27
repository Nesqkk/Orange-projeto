<?php

declare(strict_types=1);

// Pontos de retirada e máquinas (GET/POST/PATCH/DELETE /api/admin/pickup-points...).
// Rotas protegidas com orange_require_permission('...') (src/permissions.php).
// Toda alteração feita pelo painel registra orange_audit(...) (src/audit.php).

function orange_pickup_route(string $method, string $path): bool
{
    return false;
}
