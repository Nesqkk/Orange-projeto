<?php

declare(strict_types=1);

// Cupons de desconto (GET/POST/PATCH/DELETE /api/admin/coupons...).
// Rotas protegidas com orange_require_permission('...') (src/permissions.php).
// Toda alteração feita pelo painel registra orange_audit(...) (src/audit.php).

function orange_coupons_route(string $method, string $path): bool
{
    return false;
}
