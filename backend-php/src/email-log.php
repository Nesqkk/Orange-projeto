<?php

declare(strict_types=1);

// Histórico de e-mails enviados e falhas (GET /api/admin/emails..., POST reenviar).
// Rotas protegidas com orange_require_permission('...') (src/permissions.php).
// Toda alteração feita pelo painel registra orange_audit(...) (src/audit.php).

function orange_email_log_route(string $method, string $path): bool
{
    return false;
}
