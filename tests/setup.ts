process.env.NODE_ENV ??= "test";
process.env.DATABASE_URL ??=
    "postgresql://tomato:tomato_dev@localhost:5432/tomato_live?schema=public";
process.env.REDIS_HOST ??= "localhost";
process.env.REDIS_PORT ??= "6379";
process.env.JWT_ACCESS_SECRET ??=
    "test-access-secret-minimum-32-characters-long-12345";
process.env.JWT_REFRESH_SECRET ??=
    "test-refresh-secret-minimum-32-characters-long-67890";
process.env.JWT_ISSUER ??= "tomato-live";
process.env.JWT_AUDIENCE ??= "tomato-live-api";
process.env.JWT_ACCESS_EXPIRES_IN ??= "15m";
process.env.JWT_REFRESH_EXPIRES_IN ??= "7d";
process.env.BCRYPT_SALT_ROUNDS ??= "4";
process.env.CORS_ORIGINS ??= "http://localhost:3000";
process.env.PAYMENT_WEBHOOK_SECRET ??=
    "test-payment-webhook-secret-minimum-32-chars-abc";
process.env.PAYMENT_CURRENCY ??= "INR";
process.env.ENABLE_MOCK_PAYMENTS ??= "true";
process.env.AI_ENABLED ??= "false";
