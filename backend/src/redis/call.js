const { redisClient } = require('./client');

const getCallKey = (callId) => `call:${callId}`;
const getUserActiveCallKey = (userId) => `user:${userId}:activeCallId`;

// Save/update call state Hash directly
const setCallState = async (callId, callObj) => {
  const key = getCallKey(callId);
  const hashData = {};
  for (const [k, v] of Object.entries(callObj)) {
    hashData[k] = v !== null && v !== undefined ? String(v) : '';
  }
  await redisClient.hSet(key, hashData);
  await redisClient.expire(key, 7200); // 2 hours TTL
};

// Retrieve call state Hash as an object
const getCallState = async (callId) => {
  const key = getCallKey(callId);
  const data = await redisClient.hGetAll(key);
  if (!data || Object.keys(data).length === 0) {
    return null;
  }
  return {
    callId: data.callId,
    callerId: data.callerId,
    callerSocketId: data.callerSocketId,
    calleeId: data.calleeId,
    calleeSocketId: data.calleeSocketId || null,
    sessionId: data.sessionId || null,
    createdAt: data.createdAt,
    answeredAt: data.answeredAt || null,
    finalized: data.finalized === '1',
    outcome: data.outcome || null,
    disconnectedUserId: data.disconnectedUserId || null,
    disconnectedAt: data.disconnectedAt || null,
  };
};

// Delete call state
const deleteCallState = async (callId) => {
  const key = getCallKey(callId);
  await redisClient.del(key);
};

// Enforce active call ownership atomically (busy state check + reserve both participants)
const tryAcquireActiveCall = async (callerId, callerSocketId, calleeId, sessionId, callId) => {
  const callerKey = getUserActiveCallKey(callerId);
  const calleeKey = getUserActiveCallKey(calleeId);
  const callKey = getCallKey(callId);
  const activeSetKey = 'active_calls';
  
  const lua = `
    local callerActive = redis.call('get', KEYS[1])
    local calleeActive = redis.call('get', KEYS[2])
    
    if callerActive and callerActive ~= "" then
      return {err = "Caller is busy"}
    end
    if calleeActive and calleeActive ~= "" then
      return {err = "Callee is busy"}
    end
    
    redis.call('set', KEYS[1], ARGV[1], 'EX', ARGV[7])
    redis.call('set', KEYS[2], ARGV[1], 'EX', ARGV[7])
    
    redis.call('hset', KEYS[3], 
      'callId', ARGV[1],
      'callerId', ARGV[2],
      'callerSocketId', ARGV[3],
      'calleeId', ARGV[4],
      'calleeSocketId', '',
      'sessionId', ARGV[5],
      'createdAt', ARGV[6],
      'answeredAt', '',
      'finalized', '0',
      'outcome', '',
      'disconnectedUserId', '',
      'disconnectedAt', ''
    )
    redis.call('expire', KEYS[3], ARGV[7])
    redis.call('sadd', KEYS[4], ARGV[1])
    
    return "OK"
  `;

  try {
    const result = await redisClient.eval(lua, {
      keys: [callerKey, calleeKey, callKey, activeSetKey],
      arguments: [
        callId,
        callerId,
        callerSocketId,
        calleeId,
        sessionId || '',
        new Date().toISOString(),
        '7200' // 2 hours TTL
      ]
    });
    if (result && result.err) {
      return { success: false, error: result.err };
    }
    return { success: result === 'OK', error: null };
  } catch (err) {
    return { success: false, error: err.message };
  }
};

// Release active call reservation
const releaseActiveCall = async (userId, callId) => {
  const key = getUserActiveCallKey(userId);
  const lua = `
    if redis.call('get', KEYS[1]) == ARGV[1] then
      return redis.call('del', KEYS[1])
    else
      return 0
    end
  `;
  await redisClient.eval(lua, {
    keys: [key],
    arguments: [callId]
  });
};

// Atomically transition the call from INITIATED to ANSWERED
const tryAcceptCall = async (callId, calleeSocketId, answeredAt) => {
  const callKey = getCallKey(callId);
  const lua = `
    local answeredAt = redis.call('hget', KEYS[1], 'answeredAt')
    if not answeredAt or answeredAt == "" then
      redis.call('hset', KEYS[1], 'calleeSocketId', ARGV[1], 'answeredAt', ARGV[2])
      return "OK"
    else
      return {err = "Call already accepted"}
    end
  `;

  try {
    const result = await redisClient.eval(lua, {
      keys: [callKey],
      arguments: [calleeSocketId, answeredAt.toISOString()]
    });
    if (result && result.err) {
      return { success: false, error: result.err };
    }
    return { success: result === 'OK', error: null };
  } catch (err) {
    return { success: false, error: err.message };
  }
};

// Atomically transition call to finalized
const tryFinalizeCall = async (callId, outcome) => {
  const callKey = getCallKey(callId);
  const activeSetKey = 'active_calls';
  
  const lua = `
    local finalized = redis.call('hget', KEYS[1], 'finalized')
    if not finalized or finalized == "" then
      return "NOT_FOUND"
    end
    if finalized == "1" then
      return "ALREADY_FINALIZED"
    end
    
    local callerId = redis.call('hget', KEYS[1], 'callerId')
    local calleeId = redis.call('hget', KEYS[1], 'calleeId')
    
    redis.call('hset', KEYS[1], 'finalized', '1', 'outcome', ARGV[2])
    
    if callerId and callerId ~= "" then
      local cActive = redis.call('get', KEYS[2])
      if cActive == ARGV[1] then
        redis.call('del', KEYS[2])
      end
    end
    if calleeId and calleeId ~= "" then
      local ceActive = redis.call('get', KEYS[3])
      if ceActive == ARGV[1] then
        redis.call('del', KEYS[3])
      end
    end
    
    redis.call('srem', KEYS[4], ARGV[1])
    return "FINALIZED"
  `;

  try {
    const callerId = await redisClient.hGet(callKey, 'callerId');
    const calleeId = await redisClient.hGet(callKey, 'calleeId');
    if (!callerId) {
      return { status: 'NOT_FOUND', call: null };
    }
    const callerKey = getUserActiveCallKey(callerId);
    const calleeKey = getUserActiveCallKey(calleeId);

    const result = await redisClient.eval(lua, {
      keys: [callKey, callerKey, calleeKey, activeSetKey],
      arguments: [callId, outcome]
    });
    if (result === 'FINALIZED' || result === 'ALREADY_FINALIZED') {
      const call = await getCallState(callId);
      return { status: result, call };
    }
    return { status: result, call: null };
  } catch (err) {
    console.error('[Redis tryFinalizeCall] Error:', err.message);
    return { status: 'ERROR', error: err.message, call: null };
  }
};

// Track active calls in a set for easy, safe sweeps
const trackActiveCall = async (callId) => {
  await redisClient.sAdd("active_calls", callId);
};

const untrackActiveCall = async (callId) => {
  await redisClient.sRem("active_calls", callId);
};

const getActiveCallIds = async () => {
  return redisClient.sMembers("active_calls");
};

module.exports = {
  setCallState,
  getCallState,
  deleteCallState,
  tryAcquireActiveCall,
  releaseActiveCall,
  tryAcceptCall,
  tryFinalizeCall,
  trackActiveCall,
  untrackActiveCall,
  getActiveCallIds,
  getCallKey,
  getUserActiveCallKey
};
