const { redisClient } = require('./client');
const { CACHE_KEYS, CACHE_TTL } = require('../constants/cacheKeys');

const setUserOnline = async (userId, socketId) => {
  const key = CACHE_KEYS.ONLINE_USER(userId);
  await redisClient.sAdd(key, socketId);
  await redisClient.expire(key, CACHE_TTL.ONLINE_STATUS);
};

const setUserOffline = async (userId, socketId) => {
  const key = CACHE_KEYS.ONLINE_USER(userId);
  if (socketId) {
    await redisClient.sRem(key, socketId);
    // Refresh expiration of the remaining set
    const count = await redisClient.sCard(key);
    if (count === 0) {
      await redisClient.del(key);
    } else {
      await redisClient.expire(key, CACHE_TTL.ONLINE_STATUS);
    }
  } else {
    await redisClient.del(key);
  }
};

const isUserOnline = async (userId) => {
  const count = await redisClient.sCard(CACHE_KEYS.ONLINE_USER(userId));
  return count > 0;
};

const getOnlineUsers = async (userIds) => {
  const pipeline = redisClient.multi();
  userIds.forEach((id) => pipeline.sCard(CACHE_KEYS.ONLINE_USER(id)));
  const results = await pipeline.exec();
  return userIds.filter((_, i) => results[i] > 0);
};

module.exports = { setUserOnline, setUserOffline, isUserOnline, getOnlineUsers };