const { createClient } = require('redis');
const env = require('../config/env');

// If using Upstash, enforce rediss:// so node-redis uses TLS cleanly
let finalRedisUrl = env.REDIS_URL;
if (finalRedisUrl.includes('upstash.io') && finalRedisUrl.startsWith('redis://')) {
  finalRedisUrl = finalRedisUrl.replace('redis://', 'rediss://');
}

const parsedUrl = new URL(finalRedisUrl);
const isTls = parsedUrl.protocol === 'rediss:';
const allowInsecureTls = process.env.REDIS_TLS_REJECT_UNAUTHORIZED === 'false';

let isInitialConnect = true;

const socketConfig = {
  connectTimeout: 10000,
  reconnectStrategy: (retries) => {
    // Fail fast on startup if Redis is unreachable so deployments do not hang forever
    if (isInitialConnect && retries >= 5) {
      return new Error('Redis initial connection failed after 5 retries');
    }
    if (!isInitialConnect && retries >= 20) {
      return new Error('Redis reconnect limit reached');
    }
    return Math.min(retries * 200, 2000);
  },
};

if (isTls) {
  socketConfig.tls = true;
  socketConfig.servername = parsedUrl.hostname;
  if (allowInsecureTls) {
    socketConfig.rejectUnauthorized = false;
  }
}

const redisClient = createClient({
  url: finalRedisUrl,
  RESP: 2,
  disableClientInfo: true,
  socket: socketConfig,
});

redisClient.on('error', (err) => console.error('Redis Client Error:', err.message));
redisClient.on('connect', () => console.log('✅ Redis connected'));

const connectRedis = async () => {
  if (redisClient.isOpen) return;
  isInitialConnect = true;
  try {
    await redisClient.connect();
    isInitialConnect = false;
  } catch (err) {
    isInitialConnect = false;
    throw new Error(`Unable to connect to Redis (${parsedUrl.hostname}:${parsedUrl.port || 6379}): ${err.message}`);
  }
};

const closeRedis = async () => {
  if (redisClient.isOpen) {
    await redisClient.quit();
  }
};

const bullConnection = {
  host: parsedUrl.hostname || '127.0.0.1',
  port: Number.parseInt(parsedUrl.port, 10) || 6379,
  maxRetriesPerRequest: null,
  connectTimeout: 10000,
};

if (parsedUrl.username) {
  bullConnection.username = decodeURIComponent(parsedUrl.username);
}
if (parsedUrl.password) {
  bullConnection.password = decodeURIComponent(parsedUrl.password);
}
if (isTls) {
  bullConnection.tls = {
    servername: parsedUrl.hostname,
    ...(allowInsecureTls ? { rejectUnauthorized: false } : {}),
  };
}

module.exports = { redisClient, connectRedis, closeRedis, bullConnection };
