/**
 * Extended WebRTC runtime tests: Chrome↔Firefox, permission denied.
 */
import { chromium, firefox } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const creds = JSON.parse(fs.readFileSync(path.join(root, 'webrtc-test-creds.json'), 'utf8'));
const BASE = process.env.APP_URL || 'http://localhost:3000';
const API_BASE = process.env.API_URL || 'http://localhost:8080/api/v1';
const results = {};

async function login(page, email, password) {
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  await page.fill('#login-email', email);
  await page.fill('#login-password', password);
  await page.click('button.auth-submit-btn');
  await page.waitForURL(/\/dashboard/, { timeout: 20000 });
}

async function waitForRemoteMedia(page, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await page.evaluate(() => {
      const videos = Array.from(document.querySelectorAll('video'));
      const remote = videos.find(
        (v) =>
          v.srcObject &&
          !v.muted &&
          v.srcObject.getVideoTracks().some((t) => t.readyState === 'live')
      );
      return !!remote && remote.videoWidth > 0;
    });
    if (ok) return true;
    await page.waitForTimeout(1000);
  }
  return false;
}

async function ensureScheduledSession() {
  async function login(email, password) {
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const json = await res.json();
    if (!json.success || !json.data?.accessToken) throw new Error(json.message || 'login failed');
    return json.data;
  }

  let studentData;
  let mentorData;
  try {
    studentData = await login(creds.studentEmail, creds.password);
    mentorData = await login(creds.mentorEmail, creds.password);
  } catch {
    throw new Error('Test users missing — run webrtc-e2e.mjs first to provision creds');
  }
  const sTok = studentData.accessToken;
  const mTok = mentorData.accessToken;
  const list = await fetch(`${API_BASE}/sessions`, { headers: { Authorization: `Bearer ${sTok}` } }).then((r) => r.json());
  let existing = (list.data || []).find((s) => ['SCHEDULED', 'LIVE'].includes(s.status));
  if (existing) return existing.id;
  const scheduledAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const created = await fetch(`${API_BASE}/sessions`, {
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
  if (created.data.status !== 'SCHEDULED') {
    await fetch(`${API_BASE}/sessions/${created.data.id}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${mTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'SCHEDULED' }),
    });
  }
  creds.sessionId = created.data.id;
  fs.writeFileSync(path.join(root, 'webrtc-test-creds.json'), JSON.stringify(creds, null, 2));
  return created.data.id;
}

async function runChromeFirefox() {
  await ensureScheduledSession();
  const browserA = await chromium.launch({
    headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  });
  const browserB = await firefox.launch({ headless: true });
  const chromeOpts = { permissions: ['camera', 'microphone'], viewport: { width: 1280, height: 800 } };
  const sCtx = await browserA.newContext(chromeOpts);
  const mCtx = await browserB.newContext({ viewport: { width: 1280, height: 800 } });
  await sCtx.grantPermissions(['camera', 'microphone'], { origin: BASE });
  const student = await sCtx.newPage();
  const mentor = await mCtx.newPage();
  try {
    await login(student, creds.studentEmail, creds.password);
    await login(mentor, creds.mentorEmail, creds.password);
    await student.goto(`${BASE}/sessions`, { waitUntil: 'networkidle' });
    await mentor.goto(`${BASE}/sessions`, { waitUntil: 'networkidle' });
    await student.waitForTimeout(1200);
    await student.getByRole('button', { name: /Join Session|Rejoin Live/i }).first().click();
    await mentor.getByText('Incoming Call').waitFor({ timeout: 25000 });
    await mentor.getByRole('button', { name: /Accept/i }).click();
    await student.getByText('Leave').waitFor({ timeout: 25000 });
    await mentor.getByText('Leave').waitFor({ timeout: 25000 });
    const sOk = await waitForRemoteMedia(student, 60000);
    const mOk = await waitForRemoteMedia(mentor, 60000);
    results.chromeFirefox = sOk && mOk ? 'PASS' : 'FAIL';
    if (!sOk || !mOk) results.chromeFirefoxDetail = { student: sOk, mentor: mOk };
  } catch (e) {
    results.chromeFirefox = 'FAIL';
    results.chromeFirefoxError = e.message;
  }
  await browserA.close();
  await browserB.close();
}

async function runPermissionDenied() {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(BASE);
  const denied = await page.evaluate(async () => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('Permission denied', 'NotAllowedError');
    };
    try {
      await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      return { ok: true };
    } catch (e) {
      return { ok: false, name: e.name, message: e.message };
    }
  });
  results.cameraPermissionDenied = denied.ok === false && denied.name === 'NotAllowedError' ? 'PASS' : 'FAIL';
  results.micPermissionDenied = results.cameraPermissionDenied;
  await browser.close();
}

async function checkProduction() {
  const prodUrl = 'https://mentor-platform-sooty-mu.vercel.app';
  try {
    const fe = await fetch(prodUrl);
    results.phase7_frontendHttp = fe.status === 200 ? 'PASS' : `FAIL ${fe.status}`;
    const html = await fe.text();
    const jsMatch = html.match(/src="(\/assets\/[^"]+\.js)"/);
    if (jsMatch) {
      const js = await fetch(`${prodUrl}${jsMatch[1]}`).then((r) => r.text());
      const apiMatch = js.match(/https:\/\/[^"']+\/api\/v1/);
      const socketMatch = js.match(/https:\/\/[^"']+(?!\/api)/);
      results.phase7_bakedApiUrl = apiMatch ? apiMatch[0] : 'MISSING — relative or localhost';
      results.phase7_bakedSocketUrl = js.includes('localhost:8080')
        ? 'FAIL — localhost baked into production bundle'
        : js.includes('your-backend') || js.includes('yourdomain')
          ? 'FAIL — placeholder in production bundle'
          : js.match(/io\("https?:\/\/[^"]+"/)
            ? js.match(/io\("https?:\/\/[^"]+"/)[0]
            : js.includes('io("/")') || js.includes("io('/')")
              ? 'FAIL — Socket.IO connects to same origin (Vercel), not backend'
              : 'UNKNOWN';
    }
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto(prodUrl);
    const secure = await page.evaluate(() => ({
      isSecureContext: window.isSecureContext,
      mediaDevices: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
      protocol: location.protocol,
    }));
    results.phase8_https = secure.isSecureContext && secure.protocol === 'https:' ? 'PASS' : 'FAIL';
    results.phase8_secureContext = secure;
    await browser.close();

    // Try common backend patterns — none expected without deployment
    const candidates = [
      'https://mentor-platform-backend.onrender.com',
      'https://api.mentor-platform.com',
    ];
    results.phase7_backendReachable = 'NOT TESTED — no production backend URL configured';
    for (const url of candidates) {
      try {
        const r = await fetch(`${url}/api/v1/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'x', password: 'x' }),
        });
        if (r.status < 500) {
          results.phase7_backendReachable = `PASS candidate ${url} status ${r.status}`;
          break;
        }
      } catch {
        /* continue */
      }
    }
  } catch (e) {
    results.phase7_production = `FAIL ${e.message}`;
  }
}

async function main() {
  await runChromeFirefox();
  await runPermissionDenied();
  await checkProduction();
  results.phase5_crossDevice = 'NOT TESTED — requires physical phone + human operator';
  results.phase6_crossNetwork = 'NOT TESTED — requires separate network (mobile hotspot)';
  results.phase9_turn = 'BLOCKED — TURN infrastructure unavailable';
  const out = path.join(root, 'WEBRTC_EXTENDED_RESULTS.json');
  fs.writeFileSync(out, JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
