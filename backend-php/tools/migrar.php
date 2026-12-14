<?php

declare(strict_types=1);

/**
 * Executor de uma migration no servidor, para rodar pelo cron.
 *
 * Só CLI; pela web responde 404 (o .htaccess já bloqueia a pasta, isto é a segunda tranca).
 *
 * Uso no cron, com o nome do arquivo em migrations/ como primeiro argumento:
 *
 *   /opt/alt/php83/usr/bin/php .../tools/migrar.php <arquivo.sql> <tabela[.coluna],...>
 *
 * O 2o argumento lista o que a migration precisa ter criado; o resumo falha se faltar.
 *
 * Idempotente: as migrations do projeto usam IF NOT EXISTS, então rodar de novo não faz
 * nada. O cron guarda apenas a ÚLTIMA linha da saída, por isso o resumo sai no fim, numa
 * linha só, e o detalhe vai para o log fora do public_html.
 *
 * Este arquivo é temporário: sai do servidor no deploy seguinte à migration.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once dirname(__DIR__) . '/src/common.php';

$registro = dirname(__DIR__, 2) . '/orange-api-logs/migrar.log';
$anotar = static function (string $texto) use ($registro): void {
    @file_put_contents($registro, gmdate('c') . ' ' . $texto . PHP_EOL, FILE_APPEND);
};

// Só o nome do arquivo, nunca um caminho: basename corta qualquer ../ que venha de fora.
$nome = basename((string) ($argv[1] ?? ''));
$caminho = dirname(__DIR__) . '/migrations/' . $nome;

try {
    if ($nome === '' || !preg_match('/^[\w.-]+\.sql$/', $nome) || !is_file($caminho)) {
        throw new RuntimeException("migration não encontrada: {$nome}");
    }
    $sql = (string) file_get_contents($caminho);
    $db = orange_db();

    // As colunas de antes, para o resumo dizer o que mudou de fato.
    $antes = $db->query('SHOW COLUMNS FROM users')->fetchAll(PDO::FETCH_COLUMN);
    $anotar('antes: ' . implode(',', $antes));

    $comandos = array_values(array_filter(
        array_map('trim', preg_split('/;\s*\R/', $sql) ?: []),
        static function (string $parte): bool {
            // Fora blocos que são só comentário ou linha vazia.
            return trim((string) preg_replace('/^\s*--.*$/m', '', $parte)) !== '';
        },
    ));
    foreach ($comandos as $i => $comando) {
        $db->exec(rtrim($comando, "; \t\n\r"));
        $anotar('comando ' . ($i + 1) . '/' . count($comandos) . ' ok');
    }

    $depois = $db->query('SHOW COLUMNS FROM users')->fetchAll(PDO::FETCH_COLUMN);
    $novas = array_values(array_diff($depois, $antes));
    $anotar('depois: ' . implode(',', $depois));

    // O que a migration precisa ter criado, no segundo argumento: itens separados por
    // vírgula, cada um "tabela" ou "tabela.coluna". Sem isto o resumo diria "OK" mesmo
    // se o ALTER tivesse passado batido, que foi o risco da versão anterior deste arquivo.
    $esperadas = array_values(array_filter(array_map('trim', explode(',', (string) ($argv[2] ?? '')))));
    $faltando = [];
    foreach ($esperadas as $alvo) {
        [$tabela, $coluna] = array_pad(explode('.', $alvo, 2), 2, null);
        if (!preg_match('/^\\w+$/', (string) $tabela) || ($coluna !== null && !preg_match('/^\\w+$/', $coluna))) {
            $faltando[] = $alvo . ' (nome inválido)';
            continue;
        }
        $existe = $db->query('SHOW TABLES LIKE ' . $db->quote((string) $tabela))->fetchColumn() !== false;
        if ($existe && $coluna !== null) {
            $existe = $db->query('SHOW COLUMNS FROM `' . $tabela . '` LIKE ' . $db->quote($coluna))->fetchColumn() !== false;
        }
        if (!$existe) {
            $faltando[] = $alvo;
        }
    }
    $conferido = $esperadas === [] ? 'nada conferido (sem 2o argumento)' : count($esperadas) . ' item(ns) conferido(s)';
    $resumo = $faltando === []
        ? 'migrar OK ' . $nome . ' | novas em users=' . (implode(',', $novas) ?: 'nenhuma') . ' | ' . $conferido
        : 'migrar INCOMPLETA ' . $nome . ' | faltando=' . implode(',', $faltando);
    $anotar($resumo);
    echo $resumo . PHP_EOL;
    exit($faltando === [] ? 0 : 1);
} catch (Throwable $erro) {
    // Uma linha, sem senha: host/banco/usuário ajudam a ver se é o banco certo.
    $onde = orange_config('DB_HOST', 'localhost') . '/' . orange_config('DB_NAME') . ' como ' . orange_config('DB_USER');
    $resumo = 'migrar FALHOU ' . $nome . ' em ' . $onde . ' | ' . $erro->getMessage();
    $anotar($resumo);
    echo $resumo . PHP_EOL;
    exit(1);
}
