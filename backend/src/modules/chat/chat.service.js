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

const getMessages = async (conversationId, userId, page, limit) => {
  const conversation = await chatRepo.findConversationById(conversationId);
  if (!conversation) {
    throw new AppError('Conversation not found', 404);
  }

  // Check ownership
  if (conversation.userAId !== userId && conversation.userBId !== userId) {
    throw new AppError('Access denied', 403);
  }

  // Mark all unread messages in this conversation as read
  const result = await chatRepo.markConversationMessagesRead(conversationId, userId);
  if (result && result.count > 0) {
    try {
      const { getIO } = require('../../socket/index');
      const io = getIO();
      const SOCKET_EVENTS = require('../../constants/events');
      io.to(`conv:${conversationId}`).emit(SOCKET_EVENTS.MESSAGE_READ, { conversationId, readerId: userId });
    } catch (e) {
      // Socket.IO not initialized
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

  return chatRepo.createMessage({ conversationId, senderId, content });
};

const markRead = async (messageId, userId) => {
  return chatRepo.markMessageRead(messageId, userId);
};

const handleMessageBroadcastAndNotification = async (message, senderId, conversationId) => {
  const { getIO } = require('../../socket/index');
  const SOCKET_EVENTS = require('../../constants/events');
  const prisma = require('../../db/prisma');
  const notificationService = require('../notification/notification.service');

  // 1. Broadcast to conversation room via Socket.IO
  try {
    const io = getIO();
    io.to(`conv:${conversationId}`).emit(SOCKET_EVENTS.RECEIVE_MESSAGE, message);
  } catch (err) {
    console.warn('[Chat] Failed to broadcast message via Socket:', err.message);
  }

  // 2. Handle notification for the recipient
  try {
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { userAId: true, userBId: true }
    });

    if (conversation) {
      const recipientId = conversation.userAId === senderId ? conversation.userBId : conversation.userAId;
      await notificationService.handleMessageNotification({
        senderId,
        recipientId,
        conversationId,
        messageId: message.id,
        content: message.content
      });
    }
  } catch (err) {
    console.error('[Chat] Failed to process message notification:', err.message);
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