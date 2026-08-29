import { create } from 'zustand';
import * as chatApi from '../api/chat.api';
import { useAuthStore } from './useAuthStore';

export const useChatStore = create((set, get) => ({
  conversations: [],
  activeConversation: null,
  messages: [],
  loading: false,
  typingUsers: {}, // { conversationId: [userIds] }

  getConversations: async () => {
    set({ loading: true });
    try {
      const data = await chatApi.getConversations();
      set({ conversations: data.data || [], loading: false });
    } catch (err) {
      console.error('Failed to get conversations:', err.message);
      set({ loading: false });
    }
  },

  getMessages: async (conversationId) => {
    set({ loading: true });
    try {
      const data = await chatApi.getMessages(conversationId);
      set({ messages: data.data || [], loading: false });
    } catch (err) {
      console.error('Failed to get messages:', err.message);
      set({ loading: false });
    }
  },

  setActiveConversation: (conversation) => {
    set({ activeConversation: conversation });
    if (conversation) {
      set((state) => {
        const updatedConvs = state.conversations.map(c =>
          c.id === conversation.id ? { ...c, unreadCount: 0 } : c
        );
        return { conversations: updatedConvs };
      });
      get().getMessages(conversation.id);
    } else {
      set({ messages: [] });
    }
  },

  sendMessage: async (conversationId, content) => {
    try {
      const data = await chatApi.sendMessage(conversationId, content);
      const newMessage = data.data;
      
      // Update messages list locally if it belongs to active conversation
      const active = get().activeConversation;
      if (active && active.id === conversationId) {
        set((state) => {
          if (state.messages.some(m => m.id === newMessage.id)) return {};
          return { messages: [...state.messages, newMessage] };
        });
      }
      
      // Update conversations list with last message and bubble it to the top
      set((state) => {
        const updatedConvs = state.conversations.map(c => 
          c.id === conversationId 
            ? { ...c, lastMessage: content, lastMsgAt: new Date().toISOString() }
            : c
        );
        const sortedConvs = [...updatedConvs].sort(
          (a, b) => new Date(b.lastMsgAt || 0).getTime() - new Date(a.lastMsgAt || 0).getTime()
        );
        return { conversations: sortedConvs };
      });

      return newMessage;
    } catch (err) {
      console.error('Failed to send message:', err.message);
      throw err;
    }
  },

  addMessage: (message) => {
    const active = get().activeConversation;
    const isMessageForActive = active && message.conversationId === active.id;
    if (isMessageForActive) {
      set((state) => {
        if (state.messages.some(m => m.id === message.id)) return {};
        return { messages: [...state.messages, message] };
      });
      
      // Call backend to mark read
      chatApi.markRead(message.id).catch(console.error);
    }

    // Update conversations list: last message, lastMsgAt, and unreadCount
    set((state) => {
      const currentConvs = state.conversations;
      const hasConv = currentConvs.some(c => c.id === message.conversationId);
      
      if (!hasConv) {
        // Fetch conversations list to include new conversation
        setTimeout(() => get().getConversations(), 100);
        return {};
      }

      const updatedConvs = currentConvs.map(c => {
        if (c.id === message.conversationId) {
          const isSenderMe = message.senderId === useAuthStore.getState().user?.id;
          const newUnreadCount = (!isMessageForActive && !isSenderMe)
            ? (c.unreadCount || 0) + 1
            : (c.unreadCount || 0);
          return {
            ...c,
            lastMessage: message.content,
            lastMsgAt: message.createdAt,
            unreadCount: newUnreadCount,
          };
        }
        return c;
      });

      const sortedConvs = [...updatedConvs].sort(
        (a, b) => new Date(b.lastMsgAt || 0).getTime() - new Date(a.lastMsgAt || 0).getTime()
      );

      return { conversations: sortedConvs };
    });
  },

  markMessageReadLocal: (messageId) => {
    set((state) => {
      const updated = state.messages.map(m =>
        m.id === messageId ? { ...m, isRead: true, readAt: new Date().toISOString() } : m
      );
      return { messages: updated };
    });
  },

  markConversationMessagesReadLocal: (conversationId) => {
    set((state) => {
      const currentUserId = useAuthStore.getState().user?.id;
      const updated = state.messages.map(m =>
        m.conversationId === conversationId && m.senderId !== currentUserId
          ? { ...m, isRead: true, readAt: new Date().toISOString() }
          : m
      );
      return { messages: updated };
    });
  },

  setUserTyping: (conversationId, userId, isTyping) => {
    const currentTyping = { ...get().typingUsers };
    if (!currentTyping[conversationId]) {
      currentTyping[conversationId] = [];
    }

    if (isTyping) {
      if (!currentTyping[conversationId].includes(userId)) {
        currentTyping[conversationId] = [...currentTyping[conversationId], userId];
      }
    } else {
      currentTyping[conversationId] = currentTyping[conversationId].filter(id => id !== userId);
    }

    set({ typingUsers: currentTyping });
  },
}));
