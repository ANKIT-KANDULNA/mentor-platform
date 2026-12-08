const { Server } = require('socket.io');
const { createClient } = require('redis');
const { createAdapter } = require('@socket.io/redis-adapter');
const { socketAuthMiddleware } = require('./auth');
const { setupPresence } = require('./presence');
const { setupChatSocket } = require('./handlers/chat.handlers');
const { setupGlobalChatSocket } = require('./handlers/globalChat.handlers');
const { setupSessionSocket } = require('./handlers/session.handlers');
const { setupWebRTCSocket } = require('./handlers/webrtc.handlers');
const { setupCommunitySocket } = require('./handlers/community.handlers');
const notificationService = require('../modules/notification/notification.service');
const env = require('../config/env');

const corsOptions = require('../config/cors');

let ioInstance;

const initializeSocket = async (httpServer) => {
  const io = new Server(httpServer, {
    cors: {
      origin: corsOptions.origin,
      credentials: true,
    },
    pingInterval: 10000,
    pingTimeout: 5000,
  });

  ioInstance = io;

  // Initialize notification service with IO instance
  notificationService.setIO(io);

  // Redis Adapter for multi-server scaling
  const { redisClient } = require('../redis/client');
  const pubClient = redisClient.duplicate();
  const subClient = redisClient.duplicate();
  
  pubClient.on('error', (err) => console.error('Redis Adapter PubClient Error:', err.message));
  subClient.on('error', (err) => console.error('Redis Adapter SubClient Error:', err.message));
  
  await Promise.all([pubClient.connect(), subClient.connect()]);
  io.adapter(createAdapter(pubClient, subClient));
  io.pubClient = pubClient;
  io.subClient = subClient;

  // Auth middleware
  io.use(socketAuthMiddleware);

  // Connection handler
  io.on('connection', (socket) => {
    console.log(`Socket connected: ${socket.id} | User: ${socket.data.user.id}`);

    setupPresence(io, socket);
    setupChatSocket(io, socket);
    setupGlobalChatSocket(io, socket);
    setupSessionSocket(io, socket);
    setupWebRTCSocket(io, socket);
    setupCommunitySocket(io, socket);
  });

  // Start the stale call sweeper interval (every 30 seconds)
  const { sweepStaleCalls } = require('./handlers/webrtc.handlers');
  io.sweeperInterval = setInterval(() => {
    sweepStaleCalls(io);
  }, 30000);

  return io;
};

const getIO = () => {
  if (!ioInstance) {
    throw new Error('Socket.IO not initialized');
  }
  return ioInstance;
};

const closeSocket = async () => {
  if (!ioInstance) return;
  const current = ioInstance;
  ioInstance = null;

  if (current.sweeperInterval) {
    clearInterval(current.sweeperInterval);
    current.sweeperInterval = null;
  }

  await new Promise((resolve) => current.close(() => resolve()));
  await Promise.allSettled([
    current.pubClient?.isOpen ? current.pubClient.quit() : Promise.resolve(),
    current.subClient?.isOpen ? current.subClient.quit() : Promise.resolve(),
  ]);
};

module.exports = { initializeSocket, getIO, closeSocket };