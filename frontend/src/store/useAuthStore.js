import { create } from 'zustand';
import { login as apiLogin, signup as apiSignup, logout as apiLogout, getMe as apiGetMe } from '../api/auth.api';
import { useChatStore } from './useChatStore';
import { useNotificationStore } from './useNotificationStore';

const getApiErrorMessage = (err, fallback) => {
  const data = err.response?.data;
  if (Array.isArray(data?.errors) && data.errors.length > 0) {
    return data.errors.map((error) => error.message).join(', ');
  }
  return data?.message || fallback;
};

const safeGetItem = (key) => {
  try { return localStorage.getItem(key); } catch (e) { return null; }
};

const safeSetItem = (key, value) => {
  try { localStorage.setItem(key, value); } catch (e) { }
};

const safeRemoveItem = (key) => {
  try { localStorage.removeItem(key); } catch (e) { }
};

const getInitialUser = () => {
  try {
    const item = safeGetItem('user');
    return item ? JSON.parse(item) : null;
  } catch (e) {
    return null;
  }
};

export const useAuthStore = create((set, get) => ({
  user: getInitialUser(),
  accessToken: safeGetItem('accessToken') || null,
  loading: false,
  error: null,

  setAccessToken: (token) => {
    if (token) {
      safeSetItem('accessToken', token);
    } else {
      safeRemoveItem('accessToken');
    }
    set({ accessToken: token });
  },

  login: async (email, password) => {
    set({ loading: true, error: null });
    try {
      const data = await apiLogin(email, password);
      const { accessToken, user } = data.data;
      
      safeSetItem('accessToken', accessToken);
      safeSetItem('user', JSON.stringify(user));
      
      set({ user, accessToken, loading: false });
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

  logout: async () => {
    try {
      await apiLogout();
    } catch (err) {
      console.error('Logout error on backend:', err.message);
    } finally {
      safeRemoveItem('accessToken');
      safeRemoveItem('user');
      useNotificationStore.setState({ notifications: [], unreadCount: 0, loading: false });
      useChatStore.setState({ conversations: [], activeConversation: null, messages: [], loading: false, typingUsers: {} });
      set({ user: null, accessToken: null });
    }
  },

  checkAuth: async () => {
    const token = get().accessToken;
    if (!token) return null;
    
    set({ loading: true, error: null });
    try {
      const data = await apiGetMe();
      const user = data.data;
      safeSetItem('user', JSON.stringify(user));
      set({ user, loading: false });
      return user;
    } catch (err) {
      safeRemoveItem('accessToken');
      safeRemoveItem('user');
      set({ user: null, accessToken: null, loading: false });
      return null;
    }
  },
}));
