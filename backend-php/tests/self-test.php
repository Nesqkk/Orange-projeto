<?php

declare(strict_types=1);

require_once __DIR__ . '/../src/common.php';
require_once __DIR__ . '/../src/mailer.php';
require_once __DIR__ . '/../src/auth.php';
require_once __DIR__ . '/../src/broadcasts.php';
require_once __DIR__ . '/../src/oauth.php';
require_once __DIR__ . '/../src/permissions.php';
require_once __DIR__ . '/../src/support.php';
require_once __DIR__ . '/../src/support-bot.php';
require_once __DIR__ . '/../src/pickup.php';
require_once __DIR__ . '/../src/coupons.php';

function check(bool $condition, string $message): void
{
    if (!$condition) {
        fwrite(STDERR, $message . PHP_EOL);
        exit(1);
    }
}

check(orange_totp_at('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1) === '287082', 'TOTP test vector failed.');
check(orange_timestamp('2025-01-01 00:00:00') === 1735689600, 'UTC timestamp parsing failed.');
check(orange_validate_password(str_repeat("\u{00E1}", 12)), 'Unicode password length validation failed.');
check(!orange_validate_password(str_repeat('a', 11)), 'Short password was accepted.');
check(!orange_validate_password(str_repeat('a', 129)), 'Long password was accepted.');
check(!orange_validate_password(str_repeat("\xFF", 12)), 'Invalid UTF-8 password was accepted.');
check(orange_verification_resend_allowed(null, 1735689660), 'First verification resend was blocked.');
check(!orange_verification_resend_allowed('2025-01-01 00:00:01', 1735689660), 'Verification resend cooldown was bypassed.');
check(orange_verification_resend_allowed('2025-01-01 00:00:00', 1735689660), 'Verification resend cooldown did not expire after one minute.');

$secret = orange_create_totp_secret();
check(strlen($secret) === 32, 'Generated TOTP secret length is incorrect.');
check(strlen(orange_base32_decode($secret)) === 20, 'Generated TOTP secret did not round-trip.');

$passwordHash = orange_hash_password('Orange-test-password-2026');
check(password_verify('Orange-test-password-2026', $passwordHash), 'Password hash verification failed.');
check(!password_verify('incorrect-password', $passwordHash), 'Incorrect password was accepted.');

$confirmationHtml = orange_verification_email_html(
    'https://app.bebaorange.com',
    '<Ana>',
    'https://app.bebaorange.com/confirmar-email?token=abc&next=home',
);
check(str_contains($confirmationHtml, '&lt;Ana&gt;'), 'Email name was not escaped.');
check(str_contains($confirmationHtml, 'Confirmar e ativar cupom'), 'Confirmation email CTA is missing.');
check(str_contains($confirmationHtml, 'orange-logo.png'), 'Email logo URL is missing.');
check(str_contains($confirmationHtml, 'token=abc&amp;next=home'), 'Confirmation link was not escaped.');
check(!str_contains($confirmationHtml, '/redefinir-senha'), 'Confirmation email included a password-reset link.');

$resetHtml = orange_password_reset_email_html(
    'https://app.bebaorange.com',
    'Ana',
    'https://app.bebaorange.com/redefinir-senha?token=reset-token',
);
check(str_contains($resetHtml, 'Criar senha nova'), 'Password-reset email CTA is missing.');
check(str_contains($resetHtml, '30 minutos'), 'Password-reset expiry is missing.');
check(!str_contains($resetHtml, '/confirmar-email'), 'Password-reset email included a verification link.');

$welcomeHtml = orange_welcome_email_html(
    'https://app.bebaorange.com',
    'https://api-app.bebaorange.com/api/email/unsubscribe?e=abc&t=def',
);
check(str_contains($welcomeHtml, '10% OFF'), 'Welcome discount was omitted.');
check(str_contains($welcomeHtml, 'https://app.bebaorange.com/orange-logo.png'), 'Welcome email logo URL is incorrect.');
check(str_contains($welcomeHtml, 'https://app.bebaorange.com/privacidade'), 'Privacy link was not filled in.');
check(str_contains($welcomeHtml, 'e=abc&amp;t=def'), 'Unsubscribe URL was not escaped.');
check(!str_contains($welcomeHtml, '{{privacy}}'), 'Privacy placeholder was not replaced.');
check(!str_contains($welcomeHtml, '{{unsubscribe}}'), 'Unsubscribe placeholder was not replaced.');

$customBroadcast = [
    'subject' => 'Novidades Orange',
    'headline' => 'Olá, {{nome}}',
    'highlight' => 'Oferta',
    'body' => "Primeira linha\n\nSegunda linha",
    'imageUrl' => 'https://app.bebaorange.com/banner.webp',
    'ctaLabel' => 'Ver oferta',
    'ctaUrl' => 'https://app.bebaorange.com/oferta',
    'customHtml' => '<!doctype html><html><body><h1>{{titulo}}</h1><p>{{mensagem}}</p><div>{{imagem}}</div><a href="{{cta_url}}">{{cta_label}}</a></body></html>',
];
$customHtml = orange_broadcast_html($customBroadcast, '<Ana>', 'https://api.bebaorange.com/unsubscribe?token=abc');
check(str_contains($customHtml, '<h1>Olá, &lt;Ana&gt;</h1>'), 'Custom HTML did not safely personalize the name.');
check(str_contains($customHtml, 'src="https://app.bebaorange.com/banner.webp"'), 'Custom HTML image placeholder was not filled.');
check(str_contains($customHtml, 'href="https://api.bebaorange.com/unsubscribe?token=abc"'), 'Custom HTML omitted the automatic unsubscribe link.');
check(str_contains($customHtml, '<a href="https://app.bebaorange.com/oferta">Ver oferta</a>'), 'Custom HTML CTA placeholders were not filled.');
$customText = orange_broadcast_text($customBroadcast, 'Ana', 'https://api.bebaorange.com/unsubscribe?token=abc');
check(str_contains($customText, 'Olá, Ana'), 'Custom text alternative did not personalize the name.');
check(str_contains($customText, 'https://api.bebaorange.com/unsubscribe?token=abc'), 'Custom text alternative omitted the unsubscribe link.');

putenv('MFA_ENCRYPTION_KEY=' . bin2hex(random_bytes(32)));
$encrypted = orange_encrypt_mfa($secret);
check(orange_decrypt_mfa($encrypted) === $secret, 'MFA encryption round-trip failed.');

// Fluxo de cadastro: links de confirmação/descadastro e boas-vindas tolerante a falha de SMTP.
putenv('FRONTEND_URL=https://app.bebaorange.com');
putenv('API_URL=https://api-app.bebaorange.com');
foreach (['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM'] as $smtpKey) {
    putenv($smtpKey . '=');
}
check(orange_origin() === 'https://app.bebaorange.com', 'Confirmation link origin is incorrect.');
check(strlen(orange_random_token()) === 43, 'Verification token length changed (verify accepts 32-128 chars).');
check(orange_token_hash('abc') === hash('sha256', 'abc'), 'Verification token hash changed.');
$unsubscribeUrl = orange_unsubscribe_url('Ana@Exemplo.com');
parse_str((string) parse_url($unsubscribeUrl, PHP_URL_QUERY), $unsubscribeQuery);
check(str_starts_with($unsubscribeUrl, 'https://api-app.bebaorange.com/api/email/unsubscribe?'), 'Unsubscribe URL host is incorrect.');
check(orange_base64url_decode((string) ($unsubscribeQuery['e'] ?? '')) === 'ana@exemplo.com', 'Unsubscribe URL e-mail was not normalized.');
check(hash_equals(orange_unsubscribe_token('ana@exemplo.com'), (string) ($unsubscribeQuery['t'] ?? '')), 'Unsubscribe token does not validate.');
check(orange_deliver_welcome_email('ana@exemplo.com') === false, 'Welcome e-mail failure must not throw (signup already succeeded).');
check(function_exists('orange_welcome_new_account'), 'Google signup welcome helper is missing.');

// Bot do atendimento: entende a mensagem sem banco (intents e horário passados direto).
$botSettings = ORANGE_SUPPORT_DEFAULTS;
$botIntents = [
    ['id' => 'a', 'title' => 'Cupom', 'keywords' => 'cupom, desconto, primeira compra', 'answer' => 'Resposta do cupom.'],
    ['id' => 'b', 'title' => 'Retirada', 'keywords' => 'retirar, endereço, máquina', 'answer' => 'Resposta da retirada.'],
];
check(orange_support_normalize('  Não, ENDEREÇO da Máquina?! ') === 'nao endereco da maquina', 'Support text normalization failed.');
check(orange_support_keywords('Cupom, primeira  compra;;') === ['cupom', 'primeira compra'], 'Support keyword parsing failed.');
check(orange_support_score('quero cupons', ['cupom']) === 0, 'Keyword matched inside another word.');
$first = orange_support_bot_decide($botSettings, "Dúvida\nComo uso o CUPOM de desconto?", true, 0, 'Ana', true, $botIntents);
check($first['action'] === 'answer' && $first['intent']['id'] === 'a', 'Bot did not pick the coupon answer.');
check(count($first['messages']) === 3 && str_contains($first['messages'][0], 'Ana'), 'Bot first reply must greet by name, answer and ask.');
$noName = orange_support_bot_decide($botSettings, 'cupom', true, 0, '', true, $botIntents);
check(str_starts_with($noName['messages'][0], 'Oi!'), 'Bot greeting without a name reads badly.');
$unknown = orange_support_bot_decide($botSettings, 'meu suco veio quente', true, 0, 'Ana', false, $botIntents);
check($unknown['action'] === 'handoff' && count($unknown['messages']) === 3, 'Unknown question out of hours must hand off with the hours notice.');
check(orange_support_bot_decide($botSettings, 'sim, era isso', false, 1, 'Ana', true, $botIntents)['action'] === 'resolve', 'Bot did not resolve on "sim".');
check(orange_support_bot_decide($botSettings, 'não resolveu, quero um atendente', false, 1, 'Ana', true, $botIntents)['action'] === 'handoff', 'Bot did not hand off on request.');
check(orange_support_bot_decide($botSettings, 'e o cupom?', false, 3, 'Ana', true, $botIntents)['action'] === 'handoff', 'Bot kept answering past the reply limit.');

// Segurança da equipe: senha fraca, pendências e WhatsApp.
check(orange_password_weakness('Caio-Staff-2026!', 'caio@orange.com', 'Caio Souza') !== null, 'Password containing the name was accepted.');
check(orange_password_weakness('Tr0pical-Vento-81', 'ana@x.com', 'Ana') === null, 'A strong staff password was rejected.');
check(orange_password_weakness('minhasenha123456', '', null) !== null, 'A common password sequence was accepted.');
check(orange_password_weakness('aaaaaaaaaaaaB1!', '', null) !== null, 'A low-variety password was accepted.');
check(orange_staff_pending(['role' => 'ADMIN', 'mustChangePassword' => true]) === ['password'], 'Provisional password must be pending.');
check(orange_staff_pending(['role' => 'ADMIN', 'mfaRequired' => true, 'mfaEnabled' => false]) === ['mfa'], 'Required MFA must be pending.');
check(orange_staff_permissions(['role' => 'ADMIN', 'adminLevel' => 'STAFF', 'mustChangePassword' => true]) === [], 'Pending staff kept permissions.');
check(orange_staff_permissions(['role' => 'ADMIN', 'adminLevel' => 'STAFF', 'mustChangePassword' => true], true) !== [], 'Team screen must still see configured permissions.');
check(orange_whatsapp_normalize('(61) 99876-5432') === '5561998765432', 'WhatsApp with mask was not normalized.');
check(orange_whatsapp_normalize('+55 11 3456-7890') === '551134567890', 'Landline WhatsApp was not normalized.');
check(orange_whatsapp_normalize('  ') === null, 'Empty WhatsApp must be null.');
check(orange_whatsapp_label('5561998765432') === '(61) 99876-5432', 'WhatsApp label is wrong.');
try {
    orange_whatsapp_normalize('12345');
    check(false, 'Invalid WhatsApp was accepted.');
} catch (OrangeApiError $error) {
    check($error->status === 400, 'Invalid WhatsApp must fail with 400.');
}

// Aviso por e-mail da resposta da equipe.
$nowTs = orange_timestamp('2026-11-29 12:00:00');
check(orange_support_should_notify(true, null, null, null, $nowTs), 'Customer away and never notified must get the e-mail.');
check(!orange_support_should_notify(false, null, null, null, $nowTs), 'Disabled notice still sent an e-mail.');
check(!orange_support_should_notify(true, '2026-11-29 11:59:50', null, null, $nowTs), 'Customer watching the chat got an e-mail.');
check(orange_support_should_notify(true, '2026-11-29 11:58:00', null, null, $nowTs), 'Customer who left two minutes ago did not get the e-mail.');
check(!orange_support_should_notify(true, null, '2026-11-29 11:50:00', null, $nowTs), 'Second e-mail inside 15 minutes without reading.');
check(orange_support_should_notify(true, null, '2026-11-29 11:50:00', '2026-11-29 11:55:00', $nowTs), 'Customer read the last notice; a new reply must notify again.');
check(orange_support_should_notify(true, null, '2026-11-29 11:40:00', null, $nowTs), 'Notice older than 15 minutes must allow a new e-mail.');
$replyHtml = orange_support_reply_email_html('https://app.bebaorange.com', '<Ana>', 'AT-261129-7K3Q', 'Pedido', 'Seu kit <b>chegou</b>', 'https://app.bebaorange.com/central-de-operacoes/?chamado=abc&x=1');
check(str_contains($replyHtml, 'AT-261129-7K3Q') && str_contains($replyHtml, '&lt;b&gt;chegou') && str_contains($replyHtml, '&lt;Ana&gt;'), 'Support reply e-mail must escape the content and show the protocol.');
check(str_contains($replyHtml, 'chamado=abc&amp;x=1'), 'Support reply e-mail link was not escaped.');

// Cupom de uso limitado: pedido aguardando pagamento segura o uso (o uso pago só entra quando o pagamento confirma).
$limited = ['active' => 1, 'validFrom' => null, 'validUntil' => null, 'maxUses' => 1, 'userId' => null];
check(orange_coupon_checkout_problem($limited, 0, 0, 0, 'u1', 30) === null, 'Free single-use coupon was refused.');
check(orange_coupon_checkout_problem($limited, 1, 0, 0, 'u1', 30) === 'Este cupom já atingiu o limite de usos.', 'Used-up coupon was accepted.');
$ownHold = orange_coupon_checkout_problem($limited, 0, 1, 1, 'u1', 30);
check($ownHold !== null && str_contains($ownHold, 'pedido em aberto') && str_contains($ownHold, '30 minutos'), 'Own open order did not hold the single-use coupon.');
$otherHold = orange_coupon_checkout_problem($limited, 0, 1, 0, 'u1', 30);
check($otherHold !== null && str_contains($otherHold, 'reservados'), 'Open order of another customer did not hold the single-use coupon.');
check(orange_coupon_checkout_problem(['maxUses' => 3] + $limited, 0, 2, 1, 'u1', 30) === null, 'Coupon with a free use left was refused.');
check(orange_coupon_checkout_problem(['maxUses' => 3] + $limited, 0, 3, 0, 'u1', 30) !== null, 'Open orders did not use up the last coupon use.');
check(orange_coupon_checkout_problem(['maxUses' => null] + $limited, 5, 9, 9, 'u1', 30) === null, 'Coupon without a limit was held by open orders.');
check(orange_coupon_checkout_problem(['active' => 0] + $limited, 0, 1, 1, 'u1', 30) === 'Este cupom foi desativado.', 'Inactive coupon reason was hidden by the open-order message.');
check(orange_coupon_checkout_problem(['userId' => 'u2'] + $limited, 0, 1, 1, 'u1', 30) === 'Este cupom pertence a outra conta.', 'Other-account coupon reason was hidden by the open-order message.');

fwrite(STDOUT, "PHP auth self-test passed.\n");
