import { io } from 'socket.io-client';
import { useAuthStore } from '../store/useAuthStore';
import { resolveSocketUrl } from '../utils/socketUrl';

// Socket base: SAME-ORIGIN by default ("/") so the Vite dev server proxies
// /socket.io (websocket upgrade enabled) to the backend. This works on any
// origin the browser is on — http://localhost:3000 locally AND
// https://<LAN-IP>:3000 from a phone — and avoids mixed-content blocking when
// the page is served over HTTPS (required for camera/mic access on phones).
// For production, set VITE_SOCKET_URL to the absolute backend origin.
const SOCKET_URL = resolveSocketUrl();

let socket = null;
let isRefreshingSocketToken = false;

export const getSocket = () => {
  const token = useAuthStore.getState().accessToken;
  if (!token) {
    if (socket) {
      socket.disconnect();
      socket = null;
      console.log('🔌 No token available. Socket.IO client disconnected.');
    }
    return null;
  }

  if (socket) {
    if (socket.auth?.token !== token) {
      console.log('🔌 Token changed, updating auth token on existing socket...');
      socket.auth = { token };
      if (socket.connected) {
        socket.disconnect().connect();
      } else {
        socket.connect();
      }
    }
    return socket;
  }

  console.log('🔌 Creating new Socket.IO client instance...');
  socket = io(SOCKET_URL, {
    auth: {
      token,
    },
    autoConnect: false,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  });

  // Client Observability and Event Logging
  socket.on('connect', () => {
    console.log(`🔌 [Socket.IO] Connected. Socket ID: ${socket.id}`);
  });

  socket.on('disconnect', (reason) => {
    console.log(`🔌 [Socket.IO] Disconnected. Reason: ${reason}`);
  });

  socket.on('connect_error', async (error) => {
    console.error(`🔌 [Socket.IO] Connection Error:`, error.message);
    
    // Distinguish authentication errors to prevent loops
    const isAuthError = error.message === 'Authentication required' || error.message === 'Invalid token';
    
    if (isAuthError && !isRefreshingSocketToken) {
      isRefreshingSocketToken = true;
      console.log('🔌 Authentication error received. Attempting token refresh...');
      try {
        await useAuthStore.getState().checkAuth();
      } catch (err) {
        console.error('🔌 Token refresh failed after socket auth error. Logging out...', err.message);
        useAuthStore.getState().logout();
      } finally {
        isRefreshingSocketToken = false;
      }
    }
  });

  socket.io.on('reconnect_attempt', (attempt) => {
    console.log(`🔌 [Socket.IO] Reconnect attempt #${attempt}...`);
  });

  socket.io.on('reconnect', (attempt) => {
    console.log(`🔌 [Socket.IO] Reconnected successfully on attempt #${attempt}`);
  });

  return socket;
};

/**
 * Connects the global socket connection if authenticated.
 */
export const connectSocket = () => {
  const s = getSocket();
  if (s && !s.connected) {
    s.connect();
    console.log('🔌 Socket.IO client connecting...');
  }
};

/**
 * Disconnects and destroys the socket connection.
 */
export const disconnectSocket = () => {
  if (socket) {
    socket.disconnect();
    socket = null;
    console.log('🔌 Socket.IO client disconnected');
  }
};

// Subscribe to accessToken changes in useAuthStore to keep the socket token in sync
useAuthStore.subscribe((state) => {
  const token = state.accessToken;
  if (socket) {
    if (token) {
      if (socket.auth?.token !== token) {
        console.log('🔌 Access token updated in store, updating socket auth...');
        socket.auth = { token };
        if (socket.connected) {
          socket.disconnect().connect();
        } else {
          socket.connect();
        }
      }
    } else {
      disconnectSocket();
    }
  }
});
