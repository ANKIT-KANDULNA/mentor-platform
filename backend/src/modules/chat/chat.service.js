const chatRepo = require('./chat.repository');
const AppError = require('../../utils/AppError');

const createOrGetConversation = async (currentUserId, otherUserId) => {
  if (currentUserId === otherUserId) {
    throw new AppError('Cannot create conversation with yourself', 400);
  }
  return chatRepo.findOrCreateConversation(currentUserId, otherUserId);
};

const getConversations = async (userId, page, limit) => {
  return chatRepo.getUserConversations(userId, page, limit);
};

const getMessages = async (conversationId, userId, page = 1, limit = 30) => {
  const conversation = await chatRepo.findConversationById(conversationId);
  if (!conversation) {
    throw new AppError('Conversation not found', 404);
  }

  if (conversation.userAId !== userId && conversation.userBId !== userId) {
    throw new AppError('Access denied', 403);
  }

  if (Number(page) <= 1) {
    const result = await chatRepo.markConversationMessagesRead(conversationId, userId);
    if (result && result.count > 0) {
      try {
        const { getIO } = require('../../socket/index');
        const io = getIO();
        const SOCKET_EVENTS = require('../../constants/events');
        io.to(`conv:${conversationId}`).emit(SOCKET_EVENTS.MESSAGE_READ, {
          conversationId,
          readerId: userId,
          readAt: new Date(),
        });
      } catch {
        // Socket.IO not initialized
      }
    }
  }

  return chatRepo.getMessages(conversationId, page, limit);
};

const sendMessage = async (conversationId, senderId, content) => {
  const conversation = await chatRepo.findConversationById(conversationId);
  if (!conversation) {
    throw new AppError('Conversation not found', 404);
  }

  if (conversation.userAId !== senderId && conversation.userBId !== senderId) {
    throw new AppError('Access denied', 403);
  }

  if (typeof content !== 'string' || !content.trim()) {
    throw new AppError('Message cannot be empty', 400);
  }

  const trimmed = content.trim();
  if (trimmed.length > 5000) {
    throw new AppError('Message too long', 400);
  }

  return chatRepo.createMessage({ conversationId, senderId, content: trimmed });
};

const markRead = async (messageId, userId) => {
  return chatRepo.markMessageRead(messageId, userId);
};

const handleMessageBroadcastAndNotification = async (message, senderId, conversationId) => {
  const { getIO } = require('../../socket/index');
  const SOCKET_EVENTS = require('../../constants/events');
  const prisma = require('../../db/prisma');
  const notificationService = require('../notification/notification.service');

  try {
    const io = getIO();
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { userAId: true, userBId: true },
    });

    // Broadcast to active conversation room AND recipient's personal room so inactive chat lists update live
    io.to(`conv:${conversationId}`).emit(SOCKET_EVENTS.RECEIVE_MESSAGE, message);
    if (conversation) {
      const recipientId = conversation.userAId === senderId ? conversation.userBId : conversation.userAId;
      io.to(`user:${recipientId}`).emit(SOCKET_EVENTS.RECEIVE_MESSAGE, message);

      await notificationService.handleMessageNotification({
        senderId,
        recipientId,
        conversationId,
        messageId: message.id,
        content: message.content,
      });
    }
  } catch (err) {
    console.warn('[Chat] Failed to broadcast/notify message:', err.message);
  }
};

module.exports = {
  createOrGetConversation,
  getConversations,
  getMessages,
  sendMessage,
  markRead,
  handleMessageBroadcastAndNotification,
};
