const { redisClient } = require('./client');
const { CACHE_KEYS } = require('../constants/cacheKeys');

/**
 * Associates a socket ID with an active conversation ID in Redis.
 * Sets a 24-hour expiration matching CACHE_TTL.ONLINE_STATUS.
 */
const setSocketActiveConversation = async (socketId, conversationId) => {
  const key = `socket:${socketId}:active_conv`;
  if (conversationId) {
    await redisClient.set(key, conversationId, { EX: 86400 });
  } else {
    await redisClient.del(key);
  }
};

/**
 * Removes a socket's active conversation association from Redis.
 */
const deleteSocketActiveConversation = async (socketId) => {
  await redisClient.del(`socket:${socketId}:active_conv`);
};

/**
 * Checks if a user is actively viewing a conversation across any of their active sockets.
 */
const isUserViewingConversation = async (userId, conversationId) => {
  // Fetch all active socket IDs for this user
  const socketIds = await redisClient.sMembers(CACHE_KEYS.ONLINE_USER(userId));
  if (!socketIds || socketIds.length === 0) return false;

  // Query active conversations for all socket IDs in parallel
  const keys = socketIds.map((sid) => `socket:${sid}:active_conv`);
  const activeConvs = await redisClient.mGet(keys);

  return activeConvs.some((conv) => conv === conversationId);
};

/**
 * Associates a socket ID with an active community ID in Redis.
 */
const setSocketActiveCommunity = async (socketId, communityId) => {
  const key = `socket:${socketId}:active_comm`;
  if (communityId) {
    await redisClient.set(key, communityId, { EX: 86400 });
  } else {
    await redisClient.del(key);
  }
};

/**
 * Removes a socket's active community association from Redis.
 */
const deleteSocketActiveCommunity = async (socketId) => {
  await redisClient.del(`socket:${socketId}:active_comm`);
};

/**
 * Checks if a user is actively viewing a community across any of their active sockets.
 */
const isUserViewingCommunity = async (userId, communityId) => {
  const socketIds = await redisClient.sMembers(CACHE_KEYS.ONLINE_USER(userId));
  if (!socketIds || socketIds.length === 0) return false;

  const keys = socketIds.map((sid) => `socket:${sid}:active_comm`);
  const activeComms = await redisClient.mGet(keys);

  return activeComms.some((comm) => comm === communityId);
};

module.exports = {
  setSocketActiveConversation,
  deleteSocketActiveConversation,
  isUserViewingConversation,
  setSocketActiveCommunity,
  deleteSocketActiveCommunity,
  isUserViewingCommunity,
};
