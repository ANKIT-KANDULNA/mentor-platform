const env = require('./env');
const AppError = require('../utils/AppError');

const normalizeOrigin = (value) => String(value || '').trim().replace(/\/+$/, '');

const allowedOrigins = [env.CLIENT_URL, ...env.CORS_ORIGINS.split(',')]
  .map(normalizeOrigin)
  .filter(Boolean);

const corsOptions = {
  origin: (origin, callback) => {
    // Allow requests with no origin (e.g., health checks, curl, server-to-server)
    if (!origin) return callback(null, true);

    const normalized = normalizeOrigin(origin);
    if (allowedOrigins.includes(normalized) || env.NODE_ENV === 'development') {
      callback(null, origin);
    } else {
      callback(new AppError('Not allowed by CORS', 403));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'X-Requested-With', 'Accept'],
  maxAge: 86400, // Cache preflight requests for 24 hours
};

module.exports = corsOptions;
