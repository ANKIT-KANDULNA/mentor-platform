const PLACEHOLDER_HOSTS = /example\.com|your-backend|yourdomain|localhost|127\.0\.0\.1/i;

/**
 * Development: same-origin `/` so Vite proxies /socket.io (phones never hit laptop localhost).
 * Production: absolute backend origin from VITE_SOCKET_URL.
 */
export function resolveSocketUrl() {
  const raw = String(import.meta.env.VITE_SOCKET_URL || '').trim();

  if (import.meta.env.DEV) {
    if (!raw || raw === '/' || raw.startsWith('/')) return '/';
    if (/localhost|127\.0\.0\.1/i.test(raw)) {
      console.warn(
        '[Socket] VITE_SOCKET_URL pointed at localhost; using same-origin "/" so LAN phones and HTTPS tunnels work.',
      );
      return '/';
    }
    return raw;
  }

  if (!raw || raw === '/') {
    return '/';
  }

  if (/localhost|127\.0\.0\.1/i.test(raw)) {
    console.error(
      '[Socket] Production bundle has a localhost Socket.IO URL. Set VITE_SOCKET_URL to the public HTTPS backend origin at build time.',
    );
  }

  return raw;
}

export function resolveApiUrl() {
  const raw = String(import.meta.env.VITE_API_URL || '').trim();
  if (import.meta.env.DEV) {
    if (!raw || raw.startsWith('/')) return raw || '/api/v1';
    if (/localhost|127\.0\.0\.1/i.test(raw)) return '/api/v1';
    return raw;
  }
  return raw || '/api/v1';
}

export function looksLikePlaceholderBackendUrl(url) {
  return PLACEHOLDER_HOSTS.test(String(url || ''));
}
