import { create } from 'zustand';
import api from '../api/axios';

export const useNotificationStore = create((set) => ({
  notifications: [],
  unreadCount: 0,
  loading: false,
  error: null,

  getNotifications: async () => {
    set({ loading: true, error: null });
    try {
      const response = await api.get('/notifications');
      const list = response.data.data || [];
      const backendUnread = response.data.meta?.unreadCount;
      const sorted = [...list].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      const finalUnread =
        typeof backendUnread === 'number'
          ? backendUnread
          : sorted.filter((n) => !n.isRead).length;

      set({ notifications: sorted, unreadCount: finalUnread, loading: false });
    } catch (err) {
      console.error('Failed to get notifications:', err.message);
      set({ loading: false, error: err.response?.data?.message || 'Failed to load notifications' });
    }
  },

  markRead: async (notificationId) => {
    try {
      await api.patch(`/notifications/${notificationId}/read`);

      set((state) => {
        const updated = state.notifications.map((n) =>
          n.id === notificationId ? { ...n, isRead: true } : n
        );
        const wasUnread = state.notifications.find((n) => n.id === notificationId && !n.isRead);
        const decrement = wasUnread ? 1 : 0;
        return {
          notifications: updated,
          unreadCount: Math.max(0, state.unreadCount - decrement),
        };
      });
    } catch (err) {
      console.error('Failed to mark notification read:', err.message);
    }
  },

  markAllRead: async () => {
    try {
      await api.patch('/notifications/read-all');

      set((state) => ({
        notifications: state.notifications.map((n) => ({ ...n, isRead: true })),
        unreadCount: 0,
      }));
    } catch (err) {
      console.error('Failed to mark all notifications read:', err.message);
    }
  },

  addNotification: (notification) => {
    set((state) => {
      const existing = state.notifications.find((n) => n.id === notification.id);
      if (existing) {
        const updated = state.notifications.map((n) =>
          n.id === notification.id ? { ...n, ...notification } : n
        );
        let delta = 0;
        if (!existing.isRead && notification.isRead) delta = -1;
        else if (existing.isRead && notification.isRead === false) delta = 1;
        return {
          notifications: updated,
          unreadCount: Math.max(0, state.unreadCount + delta),
        };
      }

      const updated = [notification, ...state.notifications].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      const increment = !notification.isRead ? 1 : 0;
      return {
        notifications: updated,
        unreadCount: state.unreadCount + increment,
      };
    });
  },

  reset: () => set({ notifications: [], unreadCount: 0, loading: false, error: null }),
}));
