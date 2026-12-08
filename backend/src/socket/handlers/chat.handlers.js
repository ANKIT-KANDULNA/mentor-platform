const prisma = require('../../db/prisma');
const SOCKET_EVENTS = require('../../constants/events');
const { setSocketActiveConversation, deleteSocketActiveConversation } = require('../../redis/activeConversation');
const chatService = require('../../modules/chat/chat.service');

const setupChatSocket = (io, socket) => {
  const userId = socket.data.user.id;

  socket.on(SOCKET_EVENTS.JOIN_CONVERSATION, async (payload, callback) => {
    const { conversationId } = payload || {};
    if (!conversationId) {
      return callback?.({ success: false, error: 'Conversation ID is required' });
    }
    try {
      const conversation = await prisma.conversation.findUnique({
        where: { id: conversationId },
        select: { userAId: true, userBId: true },
      });

      if (!conversation) {
        return callback?.({ success: false, error: 'Conversation not found' });
      }

      if (conversation.userAId === userId || conversation.userBId === userId) {
        socket.join(`conv:${conversationId}`);
        await setSocketActiveConversation(socket.id, conversationId);
        callback?.({ success: true });
      } else {
        callback?.({ success: false, error: 'Access denied' });
      }
    } catch (err) {
      console.error('[Socket] Join conversation error:', err.message);
      callback?.({ success: false, error: 'Internal server error' });
    }
  });

  socket.on(SOCKET_EVENTS.LEAVE_CONVERSATION, async (payload) => {
    const { conversationId } = payload || {};
    if (conversationId) {
      socket.leave(`conv:${conversationId}`);
    }
    await deleteSocketActiveConversation(socket.id).catch(() => null);
  });

  socket.on(SOCKET_EVENTS.SEND_MESSAGE, async (payload, callback) => {
    const { conversationId, content } = payload || {};
    try {
      if (!conversationId || typeof content !== 'string' || content.trim().length === 0) {
        return callback?.({ success: false, error: 'Empty message' });
      }
      if (content.trim().length > 5000) {
        return callback?.({ success: false, error: 'Message exceeds 5000 characters' });
      }

      const message = await chatService.sendMessage(conversationId, userId, content.trim());
      await chatService.handleMessageBroadcastAndNotification(message, userId, conversationId);

      callback?.({ success: true, messageId: message.id, message });
    } catch (error) {
      console.error('Send message error:', error.message);
      callback?.({ success: false, error: error.message || 'Failed to send message' });
    }
  });

  socket.on(SOCKET_EVENTS.TYPING, async (payload) => {
    const { conversationId } = payload || {};
    if (!conversationId) return;
    try {
      const conversation = await prisma.conversation.findUnique({
        where: { id: conversationId },
        select: { userAId: true, userBId: true },
      });

      if (conversation && (conversation.userAId === userId || conversation.userBId === userId)) {
        socket.to(`conv:${conversationId}`).emit(SOCKET_EVENTS.USER_TYPING, {
          userId,
          conversationId,
        });
      }
    } catch (err) {
      console.error(err.message);
    }
  });

  socket.on(SOCKET_EVENTS.STOP_TYPING, async (payload) => {
    const { conversationId } = payload || {};
    if (!conversationId) return;
    try {
      const conversation = await prisma.conversation.findUnique({
        where: { id: conversationId },
        select: { userAId: true, userBId: true },
      });

      if (conversation && (conversation.userAId === userId || conversation.userBId === userId)) {
        socket.to(`conv:${conversationId}`).emit(SOCKET_EVENTS.USER_STOP_TYPING, {
          userId,
          conversationId,
        });
      }
    } catch (err) {
      console.error(err.message);
    }
  });

  socket.on(SOCKET_EVENTS.MARK_READ, async (payload) => {
    const { messageId, conversationId } = payload || {};
    if (!messageId || !conversationId) return;
    try {
      const result = await chatService.markRead(messageId, userId);
      if (result && result.count > 0) {
        io.to(`conv:${conversationId}`).emit(SOCKET_EVENTS.MESSAGE_READ, {
          conversationId,
          messageId,
          readerId: userId,
          readAt: new Date(),
        });
      }
    } catch (error) {
      console.error('Mark read error:', error.message);
    }
  });
};

module.exports = { setupChatSocket };
