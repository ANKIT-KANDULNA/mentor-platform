/**
 * Distributed active-call registry.
 *
 * Socket.IO's Redis adapter only syncs socket rooms/events. It does NOT
 * synchronize an in-memory Map. Call signaling state lives in Redis so any
 * backend instance can authorize ICE/chat/end events.
 */
const { redisClient } = require('../redis/client');

const CALL_KEY = (callId) => `webrtc:call:${callId}`;
const USER_CALLS_KEY = (userId) => `webrtc:user-calls:${userId}`;
const CALL_TTL_SEC = 60 * 60 * 4;
const RING_TIMEOUT_MS = 60 * 1000;

function serialize(call) {
  return JSON.stringify(call);
}

function deserialize(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function setCall(call) {
  const payload = { ...call };
  delete payload.timeoutId;
  await redisClient.set(CALL_KEY(call.callId), serialize(payload), { EX: CALL_TTL_SEC });
  await redisClient.sAdd(USER_CALLS_KEY(call.callerId), call.callId);
  await redisClient.sAdd(USER_CALLS_KEY(call.calleeId), call.callId);
  await redisClient.expire(USER_CALLS_KEY(call.callerId), CALL_TTL_SEC);
  await redisClient.expire(USER_CALLS_KEY(call.calleeId), CALL_TTL_SEC);
  return payload;
}

async function getCall(callId) {
  if (!callId || typeof callId !== 'string') return null;
  return deserialize(await redisClient.get(CALL_KEY(callId)));
}

async function deleteCall(callId) {
  const call = await getCall(callId);
  if (!call) return null;
  await redisClient.del(CALL_KEY(callId));
  await redisClient.sRem(USER_CALLS_KEY(call.callerId), callId);
  await redisClient.sRem(USER_CALLS_KEY(call.calleeId), callId);
  return call;
}

async function listCallIdsForUser(userId) {
  const ids = await redisClient.sMembers(USER_CALLS_KEY(userId));
  return ids || [];
}

async function listCallsForUser(userId) {
  const ids = await listCallIdsForUser(userId);
  const calls = [];
  for (const id of ids) {
    const call = await getCall(id);
    if (call) calls.push(call);
    else await redisClient.sRem(USER_CALLS_KEY(userId), id);
  }
  return calls;
}

function otherParticipant(call, userId) {
  if (!call || !userId) return null;
  if (call.callerId === userId) return call.calleeId;
  if (call.calleeId === userId) return call.callerId;
  return null;
}

function isParticipant(call, userId) {
  return Boolean(otherParticipant(call, userId));
}

function isRingExpired(call) {
  if (!call || call.acceptedAt || call.connectedAt) return false;
  if (!call.ringExpiresAt) return false;
  return Date.now() > Number(call.ringExpiresAt);
}

module.exports = {
  CALL_TTL_SEC,
  RING_TIMEOUT_MS,
  setCall,
  getCall,
  deleteCall,
  listCallIdsForUser,
  listCallsForUser,
  otherParticipant,
  isParticipant,
  isRingExpired,
};
