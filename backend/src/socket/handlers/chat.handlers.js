const prisma = require('../../db/prisma');
const SOCKET_EVENTS = require('../../constants/events');
const notificationService = require('../../modules/notification/notification.service');
const { setSocketActiveConversation, deleteSocketActiveConversation } = require('../../redis/activeConversation');
const chatService = require('../../modules/chat/chat.service');

const setupChatSocket = (io, socket) => {
  const userId = socket.data.user.id;

  // Join conversation room
  socket.on(SOCKET_EVENTS.JOIN_CONVERSATION, async ({ conversationId }, callback) => {
    try {
      const conversation = await prisma.conversation.findUnique({
        where: { id: conversationId },
        select: { userAId: true, userBId: true },
      });

      if (!conversation) {
        console.log(`[Socket] Conversation not found: ${conversationId}`);
        return callback?.({ success: false, error: 'Conversation not found' });
      }

      // Verify that user is a participant of the conversation
      if (conversation.userAId === userId || conversation.userBId === userId) {
        socket.join(`conv:${conversationId}`);
        await setSocketActiveConversation(socket.id, conversationId);
        callback?.({ success: true });
      } else {
        console.log(`[Socket] Auth failed for user ${userId} to join conv:${conversationId}`);
        callback?.({ success: false, error: 'Access denied' });
      }
    } catch (err) {
      console.error('[Socket] Join conversation error:', err.message);
      callback?.({ success: false, error: 'Internal server error' });
    }
  });

  // Leave conversation room
  socket.on(SOCKET_EVENTS.LEAVE_CONVERSATION, async ({ conversationId }) => {
    socket.leave(`conv:${conversationId}`);
    await deleteSocketActiveConversation(socket.id);
  });

  // Send message via Socket.IO (as fallback, REST API is preferred)
  socket.on(SOCKET_EVENTS.SEND_MESSAGE, async ({ conversationId, content }, callback) => {
    try {
      if (!content || content.trim().length === 0) {
        return callback?.({ success: false, error: 'Empty message' });
      }

      // Save message to DB (delegating to unified service layer)
      const message = await chatService.sendMessage(conversationId, userId, content.trim());

      // Broadcast and notify (delegating to unified service layer)
      await chatService.handleMessageBroadcastAndNotification(message, userId, conversationId);

      callback?.({ success: true, messageId: message.id });
    } catch (error) {
      console.error('Send message error:', error);
      callback?.({ success: false, error: 'Failed to send message' });
    }
  });

  // Typing indicators
  socket.on(SOCKET_EVENTS.TYPING, async ({ conversationId }) => {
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
      console.error(err);
    }
  });

  socket.on(SOCKET_EVENTS.STOP_TYPING, async ({ conversationId }) => {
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
      console.error(err);
    }
  });

  // Mark read
  socket.on(SOCKET_EVENTS.MARK_READ, async ({ messageId, conversationId }) => {
    try {
      const message = await prisma.message.findUnique({
        where: { id: messageId },
        select: { conversationId: true, senderId: true },
      });
      if (!message || message.conversationId !== conversationId) return;

      // Only recipient can mark message as read
      if (message.senderId === userId) return;

      const conversation = await prisma.conversation.findUnique({
        where: { id: conversationId },
        select: { userAId: true, userBId: true },
      });

      if (conversation && (conversation.userAId === userId || conversation.userBId === userId)) {
        await prisma.message.update({
          where: { id: messageId },
          data: { isRead: true, readAt: new Date() },
        });

        socket.to(`conv:${conversationId}`).emit(SOCKET_EVENTS.MESSAGE_READ, {
          messageId,
          readAt: new Date(),
        });
      }
    } catch (error) {
      console.error('Mark read error:', error);
    }
  });
};

module.exports = { setupChatSocket };