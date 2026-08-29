#!/usr/bin/env node
/**
 * Generates a self-signed TLS certificate for local/LAN development.
 *
 * Why: browsers only expose getUserMedia (camera/microphone) on secure
 * origins. http://localhost qualifies, but http://<LAN-IP> does NOT — so when
 * you test from a phone over Wi-Fi you must serve the dev app over HTTPS:
 *
 *   cd frontend
 *   npm run gen:cert      # <- this script (re-run whenever your Wi-Fi IP changes)
 *   npm run dev:https     # then open https://<your-LAN-IP>:3000 on the phone
 *
 * The cert's subjectAltName covers DNS:localhost plus every external IPv4 of
 * this machine (e.g. 192.168.1.33), so phones can connect without a hostname.
 * Files are written to frontend/certs/{localhost-key.pem,localhost-cert.pem}
 * (the filenames vite.config.js expects).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const certsDir = path.join(__dirname, '..', 'certs');
const keyPath = path.join(certsDir, 'localhost-key.pem');
const certPath = path.join(certsDir, 'localhost-cert.pem');

/** Locate an openssl binary (PATH first, then common Windows installs). */
function findOpenssl() {
  const candidates = [
    ...(process.env.OPENSSL_BIN ? [process.env.OPENSSL_BIN] : []),
    'openssl',
    ...(process.platform === 'win32'
      ? [
          'C:\\msys64\\ucrt64\\bin\\openssl.exe',
          'C:\\msys64\\mingw64\\bin\\openssl.exe',
          'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
          path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Git', 'usr', 'bin', 'openssl.exe'),
          'C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe',
        ].filter(Boolean)
      : []),
  ];
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ['version'], { stdio: 'pipe' });
      return candidate;
    } catch {
      /* try next candidate */
    }
  }
  console.error(
    '[gen-cert] openssl not found.\n' +
      'Install Git for Windows (bundles openssl) or set OPENSSL_BIN to an openssl.exe path.',
  );
  process.exit(1);
}

/** Collect every address the cert should trust: loopback + external IPv4s. */
function collectSans() {
  const sans = new Set(['DNS:localhost']);
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces || []) {
      if (!iface.internal && String(iface.family) === 'IPv4') {
        sans.add(`IP:${iface.address}`);
      }
    }
  }
  return [...sans];
}

fs.mkdirSync(certsDir, { recursive: true });
const openssl = findOpenssl();
const sans = collectSans();

console.log(`[gen-cert] Using: ${openssl}`);
console.log(`[gen-cert] SANs: ${sans.join(', ')}`);

execFileSync(
  openssl,
  [
    'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes',
    '-days', '825',
    '-keyout', keyPath,
    '-out', certPath,
    '-subj', '/CN=mentor-platform-dev',
    '-addext', `subjectAltName=${sans.join(',')}`,
    '-addext', 'basicConstraints=CA:FALSE',
    '-addext', 'keyUsage=digitalSignature,keyEncipherment',
    '-addext', 'extendedKeyUsage=serverAuth',
  ],
  { stdio: 'inherit' },
);

console.log('\n[gen-cert] ✅ Certificate written:');
console.log(`           key : ${keyPath}`);
console.log(`           cert: ${certPath}`);
console.log('\n======================================================');
console.log('📱 MOBILE LAN TESTING INSTRUCTIONS');
console.log('======================================================');
console.log('  1. Start the HTTPS server:');
console.log('     npm run dev:https');
console.log('');
console.log('  2. On your phone (connected to the SAME Wi-Fi), open one of:');
for (const san of sans) {
  if (san.startsWith('IP:')) {
    console.log(`     https://${san.substring(3)}:3000`);
  }
}
console.log('');
console.log('  3. Certificate Warning (Expected for self-signed):');
console.log('     Android Chrome: tap Advanced -> Proceed (unsafe).');
console.log('     iOS Safari: tap Show Details -> visit this website.');
console.log('');
console.log('  4. Allow Camera & Microphone permissions when prompted.');
console.log('');
console.log('  ⚠️ IMPORTANT: If your Wi-Fi IP changes (e.g. DHCP release),');
console.log('     the phone will fail to connect. Re-run `npm run gen:cert`.');
console.log('======================================================\n');
