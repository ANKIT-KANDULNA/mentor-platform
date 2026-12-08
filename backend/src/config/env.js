const dotenv = require('dotenv');
dotenv.config();

const parsePort = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : fallback;
};

const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: parsePort(process.env.PORT, 8080),
  APP_TIMEZONE: process.env.APP_TIMEZONE || 'Asia/Kolkata',

  DATABASE_URL: process.env.DATABASE_URL,
  DIRECT_URL: process.env.DIRECT_URL || process.env.DATABASE_URL,
  REDIS_URL: process.env.REDIS_URL || 'redis://localhost:6379',

  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET,
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET,
  ACCESS_TOKEN_EXPIRES: process.env.ACCESS_TOKEN_EXPIRES || '15m',
  REFRESH_TOKEN_EXPIRES: process.env.REFRESH_TOKEN_EXPIRES || '7d',

  KAFKA_ENABLED: process.env.KAFKA_ENABLED === 'true',
  KAFKA_BROKERS: process.env.KAFKA_BROKERS || '',
  KAFKA_CLIENT_ID: process.env.KAFKA_CLIENT_ID || 'mentor-platform',

  SMTP_HOST: process.env.SMTP_HOST || '',
  SMTP_PORT: parsePort(process.env.SMTP_PORT, 587),
  SMTP_USER: process.env.SMTP_USER || '',
  SMTP_PASS: process.env.SMTP_PASS || '',

  CLIENT_URL: process.env.CLIENT_URL || 'http://localhost:3000',
  CORS_ORIGINS: process.env.CORS_ORIGINS || '',
};

const validateEnv = () => {
  const required = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
  const missing = required.filter((key) => !env[key] || !String(env[key]).trim());
  if (missing.length > 0) {
    console.error(`Missing required environment variable(s): ${missing.join(', ')}`);
    process.exit(1);
  }

  // Ensure DATABASE_URL and REDIS_URL are syntactically valid URLs without printing credentials
  try {
    new URL(env.DATABASE_URL);
  } catch {
    console.error('Invalid DATABASE_URL format. Expected a valid postgresql:// connection string.');
    process.exit(1);
  }

  if (env.DIRECT_URL) {
    try {
      new URL(env.DIRECT_URL);
    } catch {
      console.error('Invalid DIRECT_URL format. Expected a valid postgresql:// connection string.');
      process.exit(1);
    }
  }

  try {
    new URL(env.REDIS_URL);
  } catch {
    console.error('Invalid REDIS_URL format. Expected a valid redis:// or rediss:// connection string.');
    process.exit(1);
  }

  if (env.NODE_ENV === 'production' && /localhost|127\.0\.0\.1/i.test(env.REDIS_URL)) {
    console.warn('⚠️  REDIS_URL points to localhost in production. Verify Redis environment configuration.');
  }
};

validateEnv();

module.exports = env;
