<?php

return [
    'NODE_ENV' => 'production',
    'DB_HOST' => 'localhost',
    'DB_PORT' => '3306',
    'DB_NAME' => '',
    'DB_USER' => '',
    'DB_PASSWORD' => '',
    'FRONTEND_URL' => 'https://app.bebaorange.com',
    'COOKIE_DOMAIN' => '.bebaorange.com',
    'SMTP_HOST' => 'smtp.hostinger.com',
    'SMTP_PORT' => '465',
    'SMTP_USER' => '',
    'SMTP_PASSWORD' => '',
    'SMTP_FROM' => '',
    'MFA_ENCRYPTION_KEY' => '',
    'SEED_ADMIN_USERS' => '[]',
    'TRUST_PROXY_HOPS' => '1',
    'API_URL' => 'https://api-app.bebaorange.com',
    'GOOGLE_CLIENT_ID' => '',
    'GOOGLE_CLIENT_SECRET' => '',
    // Mercado Pago (checkout da pré-venda). Access token de produção em "Suas integrações > Credenciais".
    // A assinatura secreta aparece em "Suas integrações > Webhooks", ao cadastrar a URL
    // {API_URL}/api/payments/webhook?gateway=mercadopago com o evento "Pagamentos".
    'MERCADOPAGO_ACCESS_TOKEN' => '',
    'MERCADOPAGO_WEBHOOK_SECRET' => '',
];
