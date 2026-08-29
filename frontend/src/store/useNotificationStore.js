import { create } from 'zustand';
import api from '../api/axios';

export const useNotificationStore = create((set, get) => ({
  notifications: [],
  unreadCount: 0,
  loading: false,

  getNotifications: async () => {
    set({ loading: true });
    try {
      const response = await api.get('/notifications');
      const list = response.data.data || [];
      const backendUnread = response.data.meta?.unreadCount;

      set((state) => {
        // Merge & Deduplicate
        const merged = [...state.notifications];
        list.forEach((n) => {
          const index = merged.findIndex((item) => item.id === n.id);
          if (index !== -1) {
            merged[index] = { ...merged[index], ...n };
          } else {
            merged.push(n);
          }
        });
        
        // Sort by createdAt descending
        merged.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        
        // Determine unread count: use backend unreadCount if provided, fallback to count
        const finalUnread = typeof backendUnread === 'number' ? backendUnread : merged.filter(n => !n.isRead).length;

        return { notifications: merged, unreadCount: finalUnread, loading: false };
      });
    } catch (err) {
      console.error('Failed to get notifications:', err.message);
      set({ loading: false });
    }
  },

  markRead: async (notificationId) => {
    try {
      await api.patch(`/notifications/${notificationId}/read`);
      
      set((state) => {
        const updated = state.notifications.map(n => 
          n.id === notificationId ? { ...n, isRead: true } : n
        );
        const wasUnread = state.notifications.find(n => n.id === notificationId && !n.isRead);
        const decrement = wasUnread ? 1 : 0;
        return {
          notifications: updated,
          unreadCount: Math.max(0, state.unreadCount - decrement)
        };
      });
    } catch (err) {
      console.error('Failed to mark notification read:', err.message);
    }
  },

  markAllRead: async () => {
    try {
      await api.patch('/notifications/read-all');
      
      set((state) => {
        const updated = state.notifications.map(n => ({ ...n, isRead: true }));
        return { notifications: updated, unreadCount: 0 };
      });
    } catch (err) {
      console.error('Failed to mark all notifications read:', err.message);
    }
  },

  addNotification: (notification) => {
    set((state) => {
      const current = state.notifications;
      const exists = current.some(n => n.id === notification.id);
      if (exists) {
        // If it exists, update it in case fields changed
        const updated = current.map(n => n.id === notification.id ? { ...n, ...notification } : n);
        return { notifications: updated };
      }
      
      const updated = [notification, ...current];
      // Sort by createdAt descending
      updated.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      
      const increment = !notification.isRead ? 1 : 0;
      return { 
        notifications: updated, 
        unreadCount: state.unreadCount + increment 
      };
    });
  },

  reset: () => set({ notifications: [], unreadCount: 0, loading: false }),
}));
