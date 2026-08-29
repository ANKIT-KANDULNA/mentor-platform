const { createClient } = require('redis');
const env = require('../config/env');
const url = require('url');

// If using Upstash, strictly enforce rediss:// so node-redis enables TLS automatically without conflict
let finalRedisUrl = env.REDIS_URL;
if (finalRedisUrl.includes('upstash.io') && finalRedisUrl.startsWith('redis://')) {
  finalRedisUrl = finalRedisUrl.replace('redis://', 'rediss://');
}

const isTls = finalRedisUrl.startsWith('rediss:');

const redisClient = createClient({
  url: finalRedisUrl,
  socket: isTls ? { rejectUnauthorized: false } : undefined
});

redisClient.on('error', (err) => console.error('Redis Client Error:', err));
redisClient.on('connect', () => console.log('✅ Redis connected'));

const connectRedis = async () => {
  await redisClient.connect();
};

const redisUrlParsed = url.parse(finalRedisUrl);
const bullConnection = {
  host: redisUrlParsed.hostname || '127.0.0.1',
  port: parseInt(redisUrlParsed.port) || 6379,
  maxRetriesPerRequest: null,
};

if (redisUrlParsed.auth) {
  const [, password] = redisUrlParsed.auth.split(':');
  bullConnection.password = password;
}

// Enable TLS for BullMQ if required
if (isTls) {
  bullConnection.tls = { rejectUnauthorized: false };
}

module.exports = { redisClient, connectRedis, bullConnection };