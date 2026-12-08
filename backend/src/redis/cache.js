const { redisClient } = require('./client');

const getCache = async (key) => {
  try {
    const data = await redisClient.get(key);
    return data ? JSON.parse(data) : null;
  } catch (err) {
    console.warn(`Redis getCache error [${key}]:`, err.message);
    return null;
  }
};

const setCache = async (key, value, ttlSeconds = 300) => {
  try {
    await redisClient.set(key, JSON.stringify(value), { EX: ttlSeconds });
  } catch (err) {
    console.warn(`Redis setCache error [${key}]:`, err.message);
  }
};

const deleteCache = async (key) => {
  try {
    await redisClient.del(key);
  } catch (err) {
    console.warn(`Redis deleteCache error [${key}]:`, err.message);
  }
};

const deletePattern = async (pattern) => {
  try {
    const batch = [];
    for await (const entry of redisClient.scanIterator({ MATCH: pattern, COUNT: 100 })) {
      const keys = Array.isArray(entry) ? entry : [entry];
      for (const k of keys) {
        if (k) batch.push(k);
      }
      if (batch.length >= 100) {
        await redisClient.del(batch.splice(0, batch.length));
      }
    }
    if (batch.length > 0) {
      await redisClient.del(batch);
    }
  } catch (err) {
    console.warn(`Redis deletePattern error [${pattern}]:`, err.message);
  }
};

module.exports = { getCache, setCache, deleteCache, deletePattern };
