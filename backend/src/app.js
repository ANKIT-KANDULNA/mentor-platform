const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const corsOptions = require('./config/cors');
const requestIdMiddleware = require('./middleware/requestId.middleware');
const { standardLimiter } = require('./middleware/rateLimit.middleware');
const { errorHandler } = require('./middleware/error.middleware');
const prisma = require('./db/prisma');
const { redisClient } = require('./redis/client');

// Route imports
const authRoutes = require('./modules/auth/auth.routes');
const userRoutes = require('./modules/user/user.routes');
const mentorRoutes = require('./modules/mentor/mentor.routes');
const chatRoutes = require('./modules/chat/chat.routes');
const dashboardRoutes = require('./modules/dashboard/dashboard.routes');
const sessionRoutes = require('./modules/session/session.routes');
const notificationRoutes = require('./modules/notification/notification.routes');
const reviewRoutes = require('./modules/review/review.routes');
const communityRoutes = require('./modules/community/community.routes');

const app = express();

// Trust first reverse proxy hop (Render / Nginx) so req.ip and rate limits are accurate per client
app.set('trust proxy', 1);

// Request tracing and security
app.use(requestIdMiddleware);
app.use(helmet());
app.use(cors(corsOptions));

// Logging
app.use(morgan('dev'));

// Body parsers
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true, limit: '10kb' }));
app.use(cookieParser());

const withTimeout = (promise, ms) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);

// Health & readiness check (does not leak credentials or stack traces)
app.get('/health', async (req, res) => {
  const checks = { database: 'down', redis: 'down' };

  try {
    await withTimeout(prisma.$queryRaw`SELECT 1`, 2000);
    checks.database = 'up';
  } catch {
    checks.database = 'down';
  }

  try {
    if (redisClient.isOpen) {
      await withTimeout(redisClient.ping(), 2000);
      checks.redis = 'up';
    }
  } catch {
    checks.redis = 'down';
  }

  const healthy = checks.database === 'up' && checks.redis === 'up';
  res.status(healthy ? 200 : 503).json({
    success: healthy,
    status: healthy ? 'ok' : 'degraded',
    message: healthy ? 'Mentor Platform API is running' : 'Required dependencies unavailable',
    checks,
    timestamp: new Date().toISOString(),
  });
});

// General API rate limit
app.use('/api/v1', standardLimiter);

// API Routes
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/mentors', mentorRoutes);
app.use('/api/v1/chats', chatRoutes);
app.use('/api/v1/dashboard', dashboardRoutes);
app.use('/api/v1/sessions', sessionRoutes);
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/reviews', reviewRoutes);
app.use('/api/v1/communities', communityRoutes);

// 404 handler for API routes
app.use('/api', (req, res) => {
  res.status(404).json({ success: false, message: 'API Route not found' });
});

app.get('/', (req, res) => {
  res.json({ success: true, message: 'Mentor Platform API is running' });
});

// Error handler (must be last)
app.use(errorHandler);

module.exports = app;
