const http = require('http');
const env = require('./config/env');
const app = require('./app');
const { connectRedis, closeRedis } = require('./redis/client');
const { initializeSocket, closeSocket } = require('./socket');
const { initProducer, disconnectProducer } = require('./kafka/producer');
const prisma = require('./db/prisma');
const { startEmailWorker, closeEmailWorker } = require('./jobs/workers/email.worker');
const { startNotificationWorker, closeNotificationWorker } = require('./jobs/workers/notification.worker');
const { emailQueue } = require('./jobs/queues/email.queue');
const { notificationQueue } = require('./jobs/queues/notification.queue');
const { reminderQueue } = require('./jobs/queues/reminder.queue');

let httpServer;
let isShuttingDown = false;

const startServer = async () => {
  try {
    // 1. Connect PostgreSQL
    await prisma.$connect();
    console.log('✅ PostgreSQL connected');

    // 2. Connect Redis (bounded retries; fails cleanly if unreachable)
    await connectRedis();

    // 3. Seed default community if users exist and General does not yet exist
    const { seedDefaultCommunity } = require('./db/seed');
    await seedDefaultCommunity();

    // 4. Create HTTP server and initialize Socket.IO + Redis Adapter
    httpServer = http.createServer(app);
    await initializeSocket(httpServer);
    console.log('✅ Socket.IO initialized');

    // 5. Start BullMQ background workers after Redis is verified
    startEmailWorker();
    startNotificationWorker();
    console.log('✅ BullMQ workers started');

    // 6. Initialize optional Kafka producer without blocking HTTP startup
    initProducer().catch((err) => {
      console.warn('⚠️  Kafka unavailable (optional), continuing without Kafka:', err.message);
    });

    // 7. Bind HTTP server
    await new Promise((resolve, reject) => {
      httpServer.once('error', (err) => {
        if (err.code === 'EADDRINUSE') {
          console.error(`\n❌ Port ${env.PORT} is already in use.`);
          console.error('   Stop the conflicting process or set a different PORT.');
        }
        reject(err);
      });
      httpServer.listen(env.PORT, '0.0.0.0', () => {
        console.log(`✅ API server listening on 0.0.0.0:${env.PORT} (${env.NODE_ENV})`);
        resolve();
      });
    });
  } catch (error) {
    console.error('❌ Failed to start server:', error.message);
    await shutdown(1);
  }
};

const shutdown = async (exitCode = 0) => {
  if (isShuttingDown) return;
  isShuttingDown = true;

  console.log('Shutting down gracefully...');
  const forceExitTimer = setTimeout(() => {
    console.error('Graceful shutdown timed out; forcing exit.');
    process.exit(exitCode);
  }, 5000);
  forceExitTimer.unref();

  try {
    await Promise.allSettled([
      closeEmailWorker(),
      closeNotificationWorker(),
      emailQueue.close(),
      notificationQueue.close(),
      reminderQueue.close(),
    ]);
    await closeSocket();
    if (httpServer && httpServer.listening) {
      await new Promise((resolve) => httpServer.close(() => resolve()));
    }
    await Promise.allSettled([
      closeRedis(),
      disconnectProducer(),
      prisma.$disconnect(),
    ]);
  } catch (err) {
    console.error('Error during graceful shutdown:', err.message);
  } finally {
    process.exit(exitCode);
  }
};

process.on('SIGTERM', () => shutdown(0));
process.on('SIGINT', () => shutdown(0));

startServer();
