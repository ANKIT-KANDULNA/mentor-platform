import { io } from 'socket.io-client';
import { useAuthStore } from '../store/useAuthStore';
import { resolveSocketUrl } from '../utils/socketUrl';

const SOCKET_URL = resolveSocketUrl();

let socket = null;
let isRefreshingSocketToken = false;
let activeCallInProgress = false;

export const setActiveCallFlag = (active) => {
  activeCallInProgress = Boolean(active);
};

export const getSocket = () => {
  const token = useAuthStore.getState().accessToken;
  if (!token) {
    if (socket) {
      socket.disconnect();
      socket = null;
    }
    return null;
  }

  if (socket) {
    if (socket.auth?.token !== token) {
      socket.auth = { token };
      if (!socket.connected && !activeCallInProgress) {
        socket.connect();
      }
    }
    return socket;
  }

  socket = io(SOCKET_URL, {
    auth: { token },
    autoConnect: false,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  });

  socket.on('connect', () => {
    console.log(`🔌 [Socket.IO] Connected. Socket ID: ${socket.id}`);
  });

  socket.on('disconnect', (reason) => {
    console.log(`🔌 [Socket.IO] Disconnected. Reason: ${reason}`);
  });

  socket.on('connect_error', async (error) => {
    console.error('🔌 [Socket.IO] Connection Error:', error.message);

    const isAuthError =
      error.message === 'Authentication required' ||
      error.message === 'Invalid token' ||
      error.message === 'Token expired';

    if (isAuthError && !isRefreshingSocketToken) {
      isRefreshingSocketToken = true;
      try {
        const verifiedUser = await useAuthStore.getState().checkAuth();
        if (!verifiedUser && !useAuthStore.getState().accessToken) {
          disconnectSocket();
        }
      } catch (err) {
        console.error('🔌 Token refresh failed after socket auth error:', err.message);
      } finally {
        isRefreshingSocketToken = false;
      }
    } else if (error.message === 'Account is deactivated') {
      await useAuthStore.getState().logout({ skipApi: true });
    }
  });

  return socket;
};

export const connectSocket = () => {
  const s = getSocket();
  if (s && !s.connected) {
    s.connect();
  }
};

export const disconnectSocket = () => {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
};

useAuthStore.subscribe((state) => {
  const token = state.accessToken;
  if (socket) {
    if (token) {
      if (socket.auth?.token !== token) {
        socket.auth = { token };
        // Avoid disconnecting mid-call on silent JWT refresh; reconnect only if disconnected
        if (!socket.connected) {
          socket.connect();
        }
      }
    } else {
      disconnectSocket();
    }
  }
});
