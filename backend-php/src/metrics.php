<?php

declare(strict_types=1);

// Métricas de cadastro e origem dos leads (GET /api/admin/metrics...).
// Rotas protegidas com orange_require_permission('...') (src/permissions.php).
// Toda alteração feita pelo painel registra orange_audit(...) (src/audit.php).

function orange_metrics_route(string $method, string $path): bool
{
    return false;
}
