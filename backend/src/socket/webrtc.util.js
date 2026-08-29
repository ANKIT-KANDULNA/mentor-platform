const MAX_CHAT_CHARS = 2000;

function otherParticipant(call, userId) {
  if (!call || !userId) return null;
  if (call.callerId === userId) return call.calleeId;
  if (call.calleeId === userId) return call.callerId;
  return null;
}

function sanitizeChatText(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, MAX_CHAT_CHARS);
}

function isValidSdp(sdp) {
  if (!sdp || typeof sdp !== 'object') return false;
  if (typeof sdp.type !== 'string' || typeof sdp.sdp !== 'string') return false;
  return sdp.type === 'offer' || sdp.type === 'answer' || sdp.type === 'pranswer' || sdp.type === 'rollback';
}

function durationSec(connectedAt, endedAt) {
  if (!connectedAt) return null;
  const start = new Date(connectedAt).getTime();
  const end = new Date(endedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.round((end - start) / 1000);
}

module.exports = {
  MAX_CHAT_CHARS,
  otherParticipant,
  sanitizeChatText,
  isValidSdp,
  durationSec,
};
