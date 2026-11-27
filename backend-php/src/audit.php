<?php

declare(strict_types=1);

// Registro de ações da equipe (auditoria).
// Toda rota que ALTERA dados pelo painel deve chamar:
//   orange_audit($admin, 'customer.update', 'user', $id, ['campos' => ['name']]);
// Nunca grave senhas, tokens ou segredos em $details.

function orange_audit(array $actor, string $action, ?string $targetType = null, ?string $targetId = null, array $details = []): void
{
    try {
        $insert = orange_db()->prepare(
            'INSERT INTO audit_log (id, actorId, actorEmail, action, targetType, targetId, details, ip, createdAt)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        );
        $insert->execute([
            orange_uuid(),
            $actor['id'] ?? null,
            $actor['email'] ?? null,
            substr($action, 0, 80),
            $targetType !== null ? substr($targetType, 0, 40) : null,
            $targetId,
            $details === [] ? null : json_encode($details, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE),
            substr((string) ($_SERVER['REMOTE_ADDR'] ?? ''), 0, 64) ?: null,
            orange_now(),
        ]);
    } catch (Throwable $error) {
        // A auditoria nunca derruba a ação principal.
        error_log('Orange audit: não foi possível registrar ' . $action . ' (' . get_class($error) . ').');
    }
}

/** Rotas da tela "Auditoria" (GET /api/admin/audit). Implementação: agente de auditoria. */
function orange_audit_route(string $method, string $path): bool
{
    return false;
}
