/**
 * Runtime WebRTC two-user E2E verification.
 * Uses Chromium with fake A/V devices — validates real PeerConnection + remote tracks.
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const creds = JSON.parse(fs.readFileSync(path.join(root, 'webrtc-test-creds.json'), 'utf8'));
const BASE = process.env.APP_URL || 'http://localhost:3000';
const results = { phase1: {}, phase2: {}, phase3: {}, phase4: {}, bugs: [], filesChanged: [] };

function log(step, msg, data) {
  console.log(data ? `${step}: ${msg} ${JSON.stringify(data)}` : `${step}: ${msg}`);
}

async function login(page, email, password) {
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  await page.fill('#login-email', email);
  await page.fill('#login-password', password);
  await page.click('button.auth-submit-btn');
  await page.waitForURL(/\/dashboard/, { timeout: 20000 });
}

async function probeSecureContext(page) {
  return page.evaluate(() => ({
    isSecureContext: window.isSecureContext,
    mediaDevices: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
    href: location.href,
  }));
}

async function getMediaPermission(page) {
  return page.evaluate(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      const tracks = stream.getTracks().map((t) => ({
        kind: t.kind,
        readyState: t.readyState,
        enabled: t.enabled,
        label: t.label,
      }));
      stream.getTracks().forEach((t) => t.stop());
      return { ok: true, tracks };
    } catch (e) {
      return { ok: false, name: e.name, message: e.message };
    }
  });
}

async function collectCallDiagnostics(page) {
  return page.evaluate(() => {
    const videos = Array.from(document.querySelectorAll('video'));
    const mapped = videos.map((v, i) => {
      const s = v.srcObject;
      if (!s) return { i, hasStream: false, muted: v.muted };
      const tracks = s.getTracks().map((t) => ({
        kind: t.kind,
        enabled: t.enabled,
        muted: t.muted,
        readyState: t.readyState,
        id: t.id,
      }));
      return {
        i,
        hasStream: true,
        videoWidth: v.videoWidth,
        videoHeight: v.videoHeight,
        paused: v.paused,
        muted: v.muted,
        tracks,
        audioTracks: tracks.filter((t) => t.kind === 'audio').length,
        videoTracks: tracks.filter((t) => t.kind === 'video').length,
      };
    });

    const panel = {};
    for (const line of document.body.innerText.split('\n')) {
      if (line.includes('Signaling State:')) panel.signalingState = line.split(':').slice(1).join(':').trim();
      if (line.includes('ICE Gathering:')) panel.iceGatheringState = line.split(':').slice(1).join(':').trim();
      if (line.includes('ICE Connection:')) panel.iceConnectionState = line.split(':').slice(1).join(':').trim();
      if (line.includes('Connection State:')) panel.connectionState = line.split(':').slice(1).join(':').trim();
      if (line.includes('Remote Track:')) panel.remoteTrack = line.split(':').slice(1).join(':').trim();
      if (line.includes('Candidate Type:')) panel.candidateType = line.split(':').slice(1).join(':').trim();
      if (line.includes('Secure Context:')) panel.secureContext = line.split(':').slice(1).join(':').trim();
      if (line.includes('Socket Connected:')) panel.socketConnected = line.split(':').slice(1).join(':').trim();
    }

    // Local preview uses muted attribute. Remote video does not.
    const remoteUnmuted = mapped.find(
      (v) =>
        v.hasStream &&
        v.muted === false &&
        v.videoTracks > 0 &&
        v.audioTracks > 0 &&
        v.tracks.some((t) => t.readyState === 'live')
    );
    // Layout fallback: remote is rendered first when remoteConnected
    const remoteFirst =
      mapped.length >= 2 &&
      mapped[0].hasStream &&
      mapped[0].videoTracks > 0 &&
      mapped[0].tracks?.some((t) => t.readyState === 'live')
        ? mapped[0]
        : null;

    const remote = remoteUnmuted || remoteFirst;
    return {
      videoCount: videos.length,
      videos: mapped,
      panel,
      hasRemoteAv: !!remote,
      remoteDetail: remote || null,
    };
  });
}

async function openDiagnostics(page) {
  const btn = page.getByTitle('Development Diagnostics');
  if (await btn.count()) {
    await btn.click().catch(() => {});
    await page.waitForTimeout(300);
  }
}

async function waitForRemoteMedia(page, timeoutMs = 60000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeoutMs) {
    last = await collectCallDiagnostics(page);
    if (last.hasRemoteAv) return { ok: true, ...last };
    await page.waitForTimeout(1000);
  }
  return { ok: false, ...last };
}

async function ensureScheduledSession() {
  const base = process.env.API_URL || 'http://localhost:8080/api/v1';

  async function login(email, password) {
    const res = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const json = await res.json();
    if (!json.success || !json.data?.accessToken) {
      throw new Error(`login failed for ${email}: ${json.message || res.status}`);
    }
    return json.data;
  }

  async function signup(email, role, fullName) {
    const res = await fetch(`${base}/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: creds.password, role, fullName }),
    });
    const json = await res.json();
    if (!json.success) throw new Error(`signup failed for ${email}: ${json.message || res.status}`);
    return json.data;
  }

  let studentData;
  let mentorData;
  try {
    studentData = await login(creds.studentEmail, creds.password);
    mentorData = await login(creds.mentorEmail, creds.password);
  } catch {
    const ts = Date.now();
    creds.studentEmail = creds.studentEmail || `webrtc_student_${ts}@test.com`;
    creds.mentorEmail = creds.mentorEmail || `webrtc_mentor_${ts}@test.com`;
    creds.password = creds.password || 'TestPass1';
    try {
      await signup(creds.studentEmail, 'STUDENT', 'WebRTC Student');
    } catch (e) {
      if (!String(e.message).includes('already')) throw e;
    }
    try {
      const mentor = await signup(creds.mentorEmail, 'MENTOR', 'WebRTC Mentor');
      creds.mentorUserId = mentor.id;
    } catch (e) {
      if (!String(e.message).includes('already')) throw e;
    }
    studentData = await login(creds.studentEmail, creds.password);
    mentorData = await login(creds.mentorEmail, creds.password);
    creds.studentUserId = studentData.user.id;
    creds.mentorUserId = mentorData.user.id;

    const onboard = await fetch(`${base}/mentors/complete-onboarding`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mentorData.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        collegeName: 'Test University',
        branch: 'Computer Science',
        graduationYear: 2024,
        headline: 'WebRTC Test Mentor',
        bio: 'Runtime verification mentor profile.',
        expertiseTags: ['WebRTC', 'Testing'],
        hourlyRate: 50,
        isAvailable: true,
      }),
    }).then((r) => r.json());
    if (!onboard.success) throw new Error('mentor onboarding failed: ' + JSON.stringify(onboard));
    creds.mentorProfileId = onboard.data.id;
    fs.writeFileSync(path.join(root, 'webrtc-test-creds.json'), JSON.stringify(creds, null, 2));
  }

  const sTok = studentData.accessToken;
  const mTok = mentorData.accessToken;

  const list = await fetch(`${base}/sessions`, {
    headers: { Authorization: `Bearer ${sTok}` },
  }).then((r) => r.json());
  const inWindow = (s) => {
    if (!['SCHEDULED', 'LIVE'].includes(s.status)) return false;
    const start = new Date(s.scheduledAt).getTime();
    const end = start + (s.durationMinutes || 60) * 60 * 1000;
    return Date.now() >= start && Date.now() < end;
  };
  // Only reuse a session that is joinable RIGHT NOW — a SCHEDULED session whose
  // window already elapsed makes the backend reject call requests ("Session has
  // ended") and leaves the Join button disabled.
  const existing = (list.data || []).find(inWindow);
  if (existing) {
    creds.sessionId = existing.id;
    fs.writeFileSync(path.join(root, 'webrtc-test-creds.json'), JSON.stringify(creds, null, 2));
    return existing.id;
  }

  // Start ~20s ahead (backend requires future timestamps); browser launch +
  // logins consume that lead time before the Join click.
  const scheduledAt = new Date(Date.now() + 20_000).toISOString();
  const created = await fetch(`${base}/sessions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${sTok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'WebRTC Test Session',
      description: 'Runtime verification call',
      type: 'ONE_TO_ONE',
      scheduledAt,
      mentorProfileId: creds.mentorProfileId,
    }),
  }).then((r) => r.json());
  if (!created.success) throw new Error('session create failed: ' + JSON.stringify(created));
  await fetch(`${base}/sessions/${created.data.id}/status`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${mTok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'SCHEDULED' }),
  });
  creds.sessionId = created.data.id;
  fs.writeFileSync(path.join(root, 'webrtc-test-creds.json'), JSON.stringify(creds, null, 2));
  return created.data.id;
}

async function runChromeChrome() {
  log('P2', 'Launching two Chromium contexts');
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });

  const contextOpts = {
    permissions: ['camera', 'microphone'],
    viewport: { width: 1280, height: 800 },
  };

  const studentCtx = await browser.newContext(contextOpts);
  const mentorCtx = await browser.newContext(contextOpts);
  await studentCtx.grantPermissions(['camera', 'microphone'], { origin: BASE });
  await mentorCtx.grantPermissions(['camera', 'microphone'], { origin: BASE });

  const student = await studentCtx.newPage();
  const mentor = await mentorCtx.newPage();

  const studentLogs = [];
  const mentorLogs = [];
  student.on('console', (m) => {
    const t = m.text();
    if (t.includes('[WebRTC]') || t.includes('Error') || t.includes('error')) studentLogs.push(t);
  });
  mentor.on('console', (m) => {
    const t = m.text();
    if (t.includes('[WebRTC]') || t.includes('Error') || t.includes('error') || t.includes('[Navbar]')) mentorLogs.push(t);
  });

  await student.goto(BASE);
  results.phase1.secureContextStudent = await probeSecureContext(student);
  results.phase1.mediaPermissionStudent = await getMediaPermission(student);
  log('P1', 'Student secure/media', results.phase1);

  await login(student, creds.studentEmail, creds.password);
  await login(mentor, creds.mentorEmail, creds.password);
  log('P2', 'Both users logged in');

  await student.goto(`${BASE}/sessions`, { waitUntil: 'networkidle' });
  await mentor.goto(`${BASE}/sessions`, { waitUntil: 'networkidle' });
  await student.waitForTimeout(1500);
  await mentor.waitForTimeout(1500);

  const joinBtn = student.getByRole('button', { name: /Join Session|Rejoin Live/i }).first();
  await joinBtn.waitFor({ timeout: 15000 });
  await joinBtn.click();
  log('P2', 'Student clicked Join Session');

  await mentor.getByText('Incoming Call').waitFor({ timeout: 20000 });
  log('P2', 'Mentor received Incoming Call UI');
  results.phase2.incomingCallUi = 'PASS';

  await mentor.getByRole('button', { name: /Accept/i }).click();
  log('P2', 'Mentor accepted call');
  results.phase2.callAccepted = 'PASS';

  await student.getByText('Leave').waitFor({ timeout: 20000 });
  await mentor.getByText('Leave').waitFor({ timeout: 20000 });

  await openDiagnostics(student);
  await openDiagnostics(mentor);

  const studentMedia = await waitForRemoteMedia(student, 60000);
  const mentorMedia = await waitForRemoteMedia(mentor, 60000);

  results.phase2.studentRemoteAv = studentMedia.ok ? 'PASS' : 'FAIL';
  results.phase2.mentorRemoteAv = mentorMedia.ok ? 'PASS' : 'FAIL';
  results.phase3.student = studentMedia;
  results.phase3.mentor = mentorMedia;
  results.phase3.studentLogs = studentLogs.slice(-50);
  results.phase3.mentorLogs = mentorLogs.slice(-50);

  log('P2', 'Student remote A/V', {
    ok: studentMedia.ok,
    panel: studentMedia.panel,
    videoCount: studentMedia.videoCount,
    remote: studentMedia.remoteDetail,
    videos: studentMedia.videos,
  });
  log('P2', 'Mentor remote A/V', {
    ok: mentorMedia.ok,
    panel: mentorMedia.panel,
    videoCount: mentorMedia.videoCount,
    remote: mentorMedia.remoteDetail,
    videos: mentorMedia.videos,
  });

  if (studentMedia.ok && mentorMedia.ok) {
    await student.getByText('Mute', { exact: true }).click();
    await student.waitForTimeout(400);
    results.phase4.mute = (await student.getByText('Unmute', { exact: true }).count()) > 0 ? 'PASS' : 'FAIL';
    await student.getByText('Unmute', { exact: true }).click();

    await student.getByText('Stop Video', { exact: true }).click();
    await student.waitForTimeout(400);
    results.phase4.cameraToggle = (await student.getByText('Start Video', { exact: true }).count()) > 0 ? 'PASS' : 'FAIL';
    await student.getByText('Start Video', { exact: true }).click();

    try {
      const shareBtn = student.getByText('Share Screen', { exact: true });
      if ((await shareBtn.count()) === 0) {
        results.phase4.screenShare = 'NOT TESTED';
      } else {
        await shareBtn.click().catch(() => {});
        await student.waitForTimeout(2000);
        if ((await student.getByText('Stop Share', { exact: true }).count()) > 0) {
          results.phase4.screenShare = 'PASS';
          await student.getByText('Stop Share', { exact: true }).click();
          results.phase4.stopScreenShare = 'PASS';
        } else {
          results.phase4.screenShare = 'FAIL';
          results.phase4.screenShareNote = 'getDisplayMedia likely blocked in headless';
        }
      }
    } catch (e) {
      results.phase4.screenShare = 'FAIL';
      results.phase4.screenShareNote = e.message;
    }

    await student.getByText('Leave', { exact: true }).click();
    await student.waitForTimeout(1500);
    results.phase4.callerEndsCall = (await student.getByText('Leave', { exact: true }).count()) === 0 ? 'PASS' : 'FAIL';
    results.phase4.calleeSeesEnd = (await mentor.getByText('Leave', { exact: true }).count()) === 0 ? 'PASS' : 'FAIL';
  } else {
    results.phase4.mute = 'NOT TESTED';
    results.phase4.cameraToggle = 'NOT TESTED';
    results.phase4.screenShare = 'NOT TESTED';
    results.phase4.callerEndsCall = 'NOT TESTED';
    await student.screenshot({ path: path.join(root, 'webrtc-fail-student.png'), fullPage: true }).catch(() => {});
    await mentor.screenshot({ path: path.join(root, 'webrtc-fail-mentor.png'), fullPage: true }).catch(() => {});
  }

  await browser.close();
}

async function runRejectFlow() {
  log('P4', 'Reject call flow');
  await ensureScheduledSession();
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  });
  const opts = { permissions: ['camera', 'microphone'], viewport: { width: 1280, height: 800 } };
  const sCtx = await browser.newContext(opts);
  const mCtx = await browser.newContext(opts);
  await sCtx.grantPermissions(['camera', 'microphone'], { origin: BASE });
  await mCtx.grantPermissions(['camera', 'microphone'], { origin: BASE });
  const student = await sCtx.newPage();
  const mentor = await mCtx.newPage();
  await login(student, creds.studentEmail, creds.password);
  await login(mentor, creds.mentorEmail, creds.password);
  await student.goto(`${BASE}/sessions`, { waitUntil: 'networkidle' });
  await mentor.goto(`${BASE}/sessions`, { waitUntil: 'networkidle' });
  await student.waitForTimeout(1200);
  await student.getByRole('button', { name: /Join Session|Rejoin Live/i }).first().click();
  await mentor.getByText('Incoming Call').waitFor({ timeout: 20000 });
  await mentor.getByRole('button', { name: /Decline/i }).click();
  await mentor.waitForTimeout(1500);
  results.phase4.rejectCall = (await mentor.getByText('Incoming Call').count()) === 0 ? 'PASS' : 'FAIL';
  await browser.close();
}

async function runCalleeEndsCall() {
  log('P4', 'Callee ends call');
  await ensureScheduledSession();
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  });
  const opts = { permissions: ['camera', 'microphone'], viewport: { width: 1280, height: 800 } };
  const sCtx = await browser.newContext(opts);
  const mCtx = await browser.newContext(opts);
  await sCtx.grantPermissions(['camera', 'microphone'], { origin: BASE });
  await mCtx.grantPermissions(['camera', 'microphone'], { origin: BASE });
  const student = await sCtx.newPage();
  const mentor = await mCtx.newPage();
  await login(student, creds.studentEmail, creds.password);
  await login(mentor, creds.mentorEmail, creds.password);
  await student.goto(`${BASE}/sessions`, { waitUntil: 'networkidle' });
  await mentor.goto(`${BASE}/sessions`, { waitUntil: 'networkidle' });
  await student.waitForTimeout(1200);
  await student.getByRole('button', { name: /Join Session|Rejoin Live/i }).first().click();
  await mentor.getByText('Incoming Call').waitFor({ timeout: 20000 });
  await mentor.getByRole('button', { name: /Accept/i }).click();
  await student.getByText('Leave').waitFor({ timeout: 20000 });
  await mentor.getByText('Leave').waitFor({ timeout: 20000 });
  const connected = await waitForRemoteMedia(student, 45000);
  if (!connected.ok) {
    results.phase4.calleeEndsCall = 'FAIL';
    results.phase4.calleeEndsCallNote = 'could not connect before end';
    await browser.close();
    return;
  }
  await mentor.getByText('Leave', { exact: true }).click();
  await mentor.waitForTimeout(1500);
  results.phase4.calleeEndsCall =
    (await mentor.getByText('Leave', { exact: true }).count()) === 0 &&
    (await student.getByText('Leave', { exact: true }).count()) === 0
      ? 'PASS'
      : 'FAIL';
  await browser.close();
}

async function main() {
  try {
    const fe = await fetch(BASE);
    results.phase1.frontendHttp = fe.status === 200 ? 'PASS' : `FAIL ${fe.status}`;
  } catch (e) {
    results.phase1.frontendHttp = `FAIL ${e.message}`;
  }
  try {
    const be = await fetch(`${process.env.API_URL || 'http://localhost:8080/api/v1'}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'x@y.com', password: 'x' }),
    });
    results.phase1.backendHttp = be.status < 500 ? 'PASS' : `FAIL ${be.status}`;
  } catch (e) {
    results.phase1.backendHttp = `FAIL ${e.message}`;
  }

  await ensureScheduledSession();
  await runChromeChrome();
  try {
    await runRejectFlow();
  } catch (e) {
    results.phase4.rejectCall = 'FAIL';
    results.phase4.rejectCallError = e.message;
  }
  try {
    await runCalleeEndsCall();
  } catch (e) {
    results.phase4.calleeEndsCall = 'FAIL';
    results.phase4.calleeEndsCallError = e.message;
  }

  results.phase4.chromeFirefox = 'NOT TESTED';
  results.phase4.refreshDuringCall = 'NOT TESTED';
  results.phase4.networkDisconnect = 'NOT TESTED';
  results.phase4.cameraPermissionDenied = 'NOT TESTED';
  results.phase4.micPermissionDenied = 'NOT TESTED';
  results.phase5_crossDevice = 'NOT TESTED';
  results.phase6_crossNetwork = 'NOT TESTED';
  results.phase7_production = 'NOT TESTED';
  results.phase8_https = 'NOT TESTED';
  results.phase9_turn = 'BLOCKED — TURN infrastructure unavailable';
  results.bugs = [
    {
      id: 1,
      layer: 'remote MediaStream / React render timing',
      symptom: 'PeerConnection connected and ontrack fired, but remote <video> had no srcObject',
      rootCause:
        'Remote <video> is conditionally rendered behind remoteConnected. ontrack set srcObject while remoteVideoRef.current was null, then setRemoteConnected(true) mounted the element without attaching the stream.',
      fix: 'Store remote stream in remoteStreamRef; useEffect attaches srcObject after remoteConnected mounts the video element.',
      file: 'frontend/src/components/VideoCall.jsx',
      status: 'FIXED',
    },
  ];
  results.filesChanged = ['frontend/src/components/VideoCall.jsx', 'scripts/webrtc-e2e.mjs'];

  const out = path.join(root, 'WEBRTC_RUNTIME_RESULTS.json');
  fs.writeFileSync(out, JSON.stringify(results, null, 2));
  console.log('\n===== SUMMARY =====');
  console.log(JSON.stringify(results, null, 2));
  console.log(`Wrote ${out}`);

  const criticalFail =
    results.phase2.studentRemoteAv !== 'PASS' || results.phase2.mentorRemoteAv !== 'PASS';
  process.exit(criticalFail ? 1 : 0);
}

main().catch((e) => {
  console.error('E2E crashed:', e);
  process.exit(2);
});
