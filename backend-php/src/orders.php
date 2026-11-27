<?php

declare(strict_types=1);

// Pedidos da pré-venda do Kit Founders (GET/PATCH /api/admin/orders...).
// Rotas protegidas com orange_require_permission('...') (src/permissions.php).
// Toda alteração feita pelo painel registra orange_audit(...) (src/audit.php).

function orange_orders_route(string $method, string $path): bool
{
    return false;
}
