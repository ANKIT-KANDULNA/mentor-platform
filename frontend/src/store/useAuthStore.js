import { create } from 'zustand';
import { login as apiLogin, signup as apiSignup, logout as apiLogout, getMe as apiGetMe } from '../api/auth.api';
import { clearAuthHeader } from '../api/axios';
import { useChatStore } from './useChatStore';
import { useNotificationStore } from './useNotificationStore';

const getApiErrorMessage = (err, fallback) => {
  if (!err.response) {
    if (err.code === 'ECONNABORTED') {
      return 'Server took too long to respond. Please try again in a moment.';
    }
    return 'Unable to reach the server. Please check your connection and try again.';
  }
  const data = err.response?.data;
  if (Array.isArray(data?.errors) && data.errors.length > 0) {
    return data.errors.map((error) => error.message).join(', ');
  }
  return data?.message || fallback;
};

const safeGetItem = (key) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const safeSetItem = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
};

const safeRemoveItem = (key) => {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
};

const getInitialUser = () => {
  try {
    const item = safeGetItem('user');
    return item ? JSON.parse(item) : null;
  } catch {
    return null;
  }
};

const resetClientSessionStores = () => {
  clearAuthHeader();
  useNotificationStore.setState({ notifications: [], unreadCount: 0, loading: false, error: null });
  useChatStore.setState({
    conversations: [],
    activeConversation: null,
    messages: [],
    loading: false,
    error: null,
    typingUsers: {},
  });
};

export const useAuthStore = create((set, get) => ({
  user: getInitialUser(),
  accessToken: safeGetItem('accessToken') || null,
  loading: false,
  authChecked: false,
  error: null,

  setAccessToken: (token) => {
    if (token) {
      safeSetItem('accessToken', token);
    } else {
      safeRemoveItem('accessToken');
      clearAuthHeader();
    }
    set({ accessToken: token });
  },

  login: async (email, password) => {
    set({ loading: true, error: null });
    resetClientSessionStores();
    try {
      const data = await apiLogin(email, password);
      const { accessToken, user } = data.data;

      safeSetItem('accessToken', accessToken);
      safeSetItem('user', JSON.stringify(user));

      set({ user, accessToken, loading: false, authChecked: true, error: null });
      return user;
    } catch (err) {
      const errMsg = getApiErrorMessage(err, 'Login failed');
      set({ error: errMsg, loading: false });
      throw new Error(errMsg);
    }
  },

  signup: async (fullName, email, password, role) => {
    set({ loading: true, error: null });
    try {
      const data = await apiSignup(fullName, email, password, role);
      set({ loading: false });
      return data;
    } catch (err) {
      const errMsg = getApiErrorMessage(err, 'Signup failed');
      set({ error: errMsg, loading: false });
      throw new Error(errMsg);
    }
  },

  logout: async ({ skipApi = false } = {}) => {
    safeRemoveItem('accessToken');
    safeRemoveItem('user');
    resetClientSessionStores();
    set({ user: null, accessToken: null, loading: false, authChecked: true, error: null });
    if (!skipApi) {
      try {
        await apiLogout();
      } catch (err) {
        console.error('Logout error on backend:', err.message);
      }
    }
  },

  checkAuth: async () => {
    const token = get().accessToken;
    if (!token) {
      set({ authChecked: true });
      return null;
    }

    set({ loading: true, error: null });
    try {
      const data = await apiGetMe();
      const user = data.data;
      safeSetItem('user', JSON.stringify(user));
      set({ user, loading: false, authChecked: true });
      return user;
    } catch (err) {
      const status = err.response?.status;
      if (status === 401 || status === 403) {
        safeRemoveItem('accessToken');
        safeRemoveItem('user');
        resetClientSessionStores();
        set({ user: null, accessToken: null, loading: false, authChecked: true });
        return null;
      }
      // Preserve cached user on transient network/5xx failure
      set({ loading: false, authChecked: true, error: getApiErrorMessage(err, 'Unable to verify session') });
      return get().user;
    }
  },
}));
