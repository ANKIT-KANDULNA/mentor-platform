const { redisClient } = require('./client');
const { CACHE_KEYS, CACHE_TTL } = require('../constants/cacheKeys');

const REMOVE_SOCKET_LUA = `
  redis.call('SREM', KEYS[1], ARGV[1])
  local count = redis.call('SCARD', KEYS[1])
  if count == 0 then
    redis.call('DEL', KEYS[1])
  else
    redis.call('EXPIRE', KEYS[1], tonumber(ARGV[2]))
  end
  return count
`;

const setUserOnline = async (userId, socketId) => {
  const key = CACHE_KEYS.ONLINE_USER(userId);
  await redisClient.sAdd(key, socketId);
  await redisClient.expire(key, CACHE_TTL.ONLINE_STATUS);
};

const setUserOffline = async (userId, socketId) => {
  const key = CACHE_KEYS.ONLINE_USER(userId);
  if (socketId) {
    await redisClient.eval(REMOVE_SOCKET_LUA, {
      keys: [key],
      arguments: [socketId, String(CACHE_TTL.ONLINE_STATUS)],
    });
  } else {
    await redisClient.del(key);
  }
};

const isUserOnline = async (userId) => {
  const count = await redisClient.sCard(CACHE_KEYS.ONLINE_USER(userId));
  return count > 0;
};

const getOnlineUsers = async (userIds) => {
  if (!Array.isArray(userIds) || userIds.length === 0) {
    return [];
  }
  const pipeline = redisClient.multi();
  userIds.forEach((id) => pipeline.sCard(CACHE_KEYS.ONLINE_USER(id)));
  const results = await pipeline.exec();
  return userIds.filter((_, i) => results[i] > 0);
};

module.exports = { setUserOnline, setUserOffline, isUserOnline, getOnlineUsers };
