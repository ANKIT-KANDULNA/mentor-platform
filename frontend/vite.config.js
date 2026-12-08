import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// HTTPS is OPT-IN for LAN/phone camera testing (getUserMedia needs a secure
// context on non-localhost origins). Enable either way:
//   1) npm run dev:https            (runs `vite --mode https`)
//   2) set VITE_HTTPS=true && vite  (env-var form)
// Requires frontend/certs/localhost-{key,cert}.pem — regenerate them any time
// your Wi-Fi IP changes with: npm run gen:cert
// Default is plain HTTP so http://localhost:3000 just works.
export default defineConfig(({ mode }) => {
  const useHttps =
    process.env.VITE_HTTPS === 'true' || mode === 'https';
  const https =
    useHttps && fs.existsSync(path.join(__dirname, 'certs', 'localhost-cert.pem'))
      ? {
          key: fs.readFileSync(path.join(__dirname, 'certs', 'localhost-key.pem')),
          cert: fs.readFileSync(path.join(__dirname, 'certs', 'localhost-cert.pem')),
        }
      : undefined;

  if (useHttps && !https) {
    console.error(
      '\n❌ [vite] FATAL: HTTPS requested but certificates not found!\n' +
      '   Run `npm run gen:cert` to generate frontend/certs/localhost-cert.pem.\n' +
      '   Cannot start HTTPS server without certificates.\n'
    );
    process.exit(1);
  }

  return {
    // https://vitejs.dev/config/
    plugins: [react()],
    server: {
      // TEMP (LAN testing): bind all interfaces so the phone can reach the dev
      // server. localhost still works.
      host: '0.0.0.0',
      // The app lives HERE — always port 3000. Fail loudly instead of silently
      // hopping to another port (e.g. 3001) when something else occupies it.
      port: 3000,
      strictPort: true,
      https,
      proxy: {
        '/api': {
          target: process.env.VITE_BACKEND_URL || 'http://localhost:5000',
          changeOrigin: true,
        },
        '/socket.io': {
          target: process.env.VITE_BACKEND_URL || 'http://localhost:5000',
          changeOrigin: true,
          ws: true,
        },
      },
    },
  };
});
