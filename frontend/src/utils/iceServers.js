/**
 * Build RTCConfiguration iceServers from env.
 * VITE_TURN_SERVER_URL may be a single URL or a comma-separated list.
 * Credentials are never logged.
 */
export function buildIceServers() {
  const stun = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  const turnUrls = String(import.meta.env.VITE_TURN_SERVER_URL || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const username = import.meta.env.VITE_TURN_USERNAME || '';
  const credential = import.meta.env.VITE_TURN_CREDENTIAL || '';

  const turn = turnUrls.map((urls) => {
    const entry = { urls };
    if (username) {
      entry.username = username;
      entry.credential = credential;
    }
    return entry;
  });

  return { iceServers: [...stun, ...turn] };
}

export function classifyCandidateType(type) {
  if (!type) return null;
  if (type === 'host' || type === 'srflx' || type === 'relay' || type === 'prflx') return type;
  return type;
}

/** Inspect the selected ICE candidate pair via pc.getStats(). Never includes credentials. */
export async function getSelectedIceCandidateType(pc) {
  if (!pc) return null;
  try {
    const stats = await pc.getStats();
    let selectedPair = null;
    stats.forEach((report) => {
      if (report.type !== 'candidate-pair') return;
      if (report.state === 'succeeded' || report.nominated || report.selected) {
        selectedPair = report;
      }
    });
    if (!selectedPair) return null;
    const local = stats.get(selectedPair.localCandidateId);
    return classifyCandidateType(local?.candidateType || null);
  } catch {
    return null;
  }
}
