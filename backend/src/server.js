const http = require('http');
const app = require('./app');
const env = require('./config/env');
const { connectRedis } = require('./redis/client');
const { initializeSocket } = require('./socket');
const { initProducer } = require('./kafka/producer');
const prisma = require('./db/prisma');

// Import workers to start them
require('./jobs/workers/email.worker');
require('./jobs/workers/notification.worker');

const startServer = async () => {
  try {
    // Connect Redis
    await connectRedis();

    // Connect Kafka (optional - catch error if not running)
    try {
      await initProducer();
    } catch (err) {
      console.warn('⚠️  Kafka not available, skipping...', err.message);
    }

    // Test DB connection
    await prisma.$connect();
    console.log('✅ PostgreSQL connected');

    // Seed default community if necessary
    const { seedDefaultCommunity } = require('./db/seed');
    await seedDefaultCommunity();

    // Create HTTP server
    const httpServer = http.createServer(app);

    // Initialize Socket.IO
    await initializeSocket(httpServer);
    console.log('✅ Socket.IO initialized');

    // Start server
    httpServer.listen(env.PORT, '0.0.0.0', () => {
      console.log(`✅ API server ready (internal): http://localhost:${env.PORT}`);
      console.log(`👉 Open the app at:  http://localhost:3000`);
      console.log(`📌 Environment: ${env.NODE_ENV}`);
    });

    // Friendly error instead of an unhandled 'error' crash dump
    // (most common case: starting a second instance while one is already running)
    httpServer.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        console.error(`\n❌ Port ${env.PORT} is already in use.`);
        console.error('   Another backend instance is probably running.');
        console.error('   Stop it first (close its terminal / taskkill), or set a different PORT in backend/.env.\n');
        process.exit(1);
      }
      throw err;
    });

  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
};

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, shutting down gracefully...');
  await prisma.$disconnect();
  process.exit(0);
});

startServer();
