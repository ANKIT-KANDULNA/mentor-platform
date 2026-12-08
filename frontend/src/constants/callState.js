/** Canonical video-call lifecycle. Do not use ad-hoc strings like "active". */
export const CallState = Object.freeze({
  IDLE: 'idle',
  CALLING: 'calling',
  RINGING: 'ringing',
  ACCEPTED: 'accepted',
  NEGOTIATING: 'negotiating',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  DISCONNECTED: 'disconnected',
  FAILED: 'failed',
  ENDING: 'ending',
  ENDED: 'ended',
});

const TRANSITIONS = {
  [CallState.IDLE]: [CallState.CALLING, CallState.RINGING, CallState.FAILED, CallState.ENDED],
  [CallState.CALLING]: [
    CallState.RINGING,
    CallState.ACCEPTED,
    CallState.FAILED,
    CallState.ENDING,
    CallState.ENDED,
  ],
  [CallState.RINGING]: [CallState.ACCEPTED, CallState.FAILED, CallState.ENDING, CallState.ENDED],
  [CallState.ACCEPTED]: [
    CallState.NEGOTIATING,
    CallState.CONNECTING,
    CallState.CONNECTED,
    CallState.FAILED,
    CallState.ENDING,
    CallState.ENDED,
  ],
  [CallState.NEGOTIATING]: [
    CallState.CONNECTING,
    CallState.CONNECTED,
    CallState.FAILED,
    CallState.ENDING,
    CallState.ENDED,
  ],
  [CallState.CONNECTING]: [
    CallState.CONNECTED,
    CallState.DISCONNECTED,
    CallState.FAILED,
    CallState.ENDING,
    CallState.ENDED,
  ],
  [CallState.CONNECTED]: [
    CallState.DISCONNECTED,
    CallState.FAILED,
    CallState.ENDING,
    CallState.ENDED,
  ],
  [CallState.DISCONNECTED]: [
    CallState.CONNECTED,
    CallState.FAILED,
    CallState.ENDING,
    CallState.ENDED,
  ],
  [CallState.FAILED]: [CallState.ENDING, CallState.ENDED],
  [CallState.ENDING]: [CallState.ENDED],
  [CallState.ENDED]: [],
};

const FORCE_STATES = new Set([CallState.FAILED, CallState.ENDING, CallState.ENDED]);

export function canTransition(from, to) {
  if (from === to) return true;
  if (FORCE_STATES.has(to)) return true;
  return (TRANSITIONS[from] || []).includes(to);
}

export function isPreConnect(state) {
  return [
    CallState.IDLE,
    CallState.CALLING,
    CallState.RINGING,
    CallState.ACCEPTED,
    CallState.NEGOTIATING,
    CallState.CONNECTING,
  ].includes(state);
}

export function isLiveMedia(state) {
  return state === CallState.CONNECTED || state === CallState.DISCONNECTED;
}
