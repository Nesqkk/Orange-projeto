<?php

declare(strict_types=1);

/**
 * Apaga as contas cujo prazo de exclusão venceu.
 *
 * Feito para rodar no cron do servidor, uma vez por dia:
 *
 *   /opt/alt/php83/usr/bin/php /home/<usuario>/domains/api-app.bebaorange.com/public_html/tools/purgar-contas.php
 *
 * Só CLI. Pela web responde 404 — o .htaccess já bloqueia a pasta, e esta checagem é a
 * segunda tranca, para o caso de o .htaccess não ser aplicado (troca de servidor, por
 * exemplo). Nunca receba parâmetro de fora: o script não lê nada de $_GET nem de argv.
 *
 * Rodar duas vezes no mesmo dia não faz diferença: ele só olha quem já passou da data,
 * e quem foi apagado não existe mais para ser apagado de novo.
 *
 * O login também apaga a conta vencida quando alguém tenta entrar nela (src/auth.php),
 * então o cron é a garantia de que a exclusão acontece mesmo sem ninguém tentar.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once dirname(__DIR__) . '/src/common.php';
require_once dirname(__DIR__) . '/src/permissions.php';
require_once dirname(__DIR__) . '/src/audit.php';
require_once dirname(__DIR__) . '/src/account.php';

// O cron guarda só a última linha da saída: o resumo vai no fim, num fim de linha só.
$erro = null;
$apagadas = [];
try {
    // 500 por passada é o teto da própria função. Mais que isso numa base deste tamanho
    // seria sinal de problema, não de uso normal, e vale olhar antes de apagar em massa.
    $apagadas = orange_purge_due_accounts(500);
} catch (Throwable $falha) {
    // Mensagem do banco pode citar a consulta, nunca a senha: o arquivo fica fora do public_html.
    $erro = $falha->getMessage();
}

$registro = dirname(__DIR__, 2) . '/orange-api-logs/purgar-contas.log';
$linha = gmdate('c') . ' apagadas=' . count($apagadas)
    . ($apagadas === [] ? '' : ' ids=' . implode(',', $apagadas))
    . ($erro === null ? '' : ' erro=' . $erro);
@file_put_contents($registro, $linha . PHP_EOL, FILE_APPEND);

echo $erro === null
    ? 'purgar-contas: ' . count($apagadas) . ' conta(s) apagada(s).' . PHP_EOL
    : 'purgar-contas: FALHOU — ' . $erro . PHP_EOL;
exit($erro === null ? 0 : 1);
