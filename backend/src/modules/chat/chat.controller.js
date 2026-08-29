const chatService = require('./chat.service');
const callLogRepo = require('./calllog.repository');
const asyncHandler = require('../../utils/asyncHandler');
const { sendSuccess } = require('../../utils/response');
const { getIO } = require('../../socket/index');
const prisma = require('../../db/prisma');
const notificationService = require('../notification/notification.service');
const SOCKET_EVENTS = require('../../constants/events');

const createConversation = asyncHandler(async (req, res) => {
  const conversation = await chatService.createOrGetConversation(
    req.user.id,
    req.body.userId || req.body.otherUserId
  );
  sendSuccess(res, conversation, 201);
});

const getConversations = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20 } = req.query;
  const result = await chatService.getConversations(req.user.id, +page, +limit);
  sendSuccess(res, result.conversations, 200, 'Success', {
    page: +page, limit: +limit, total: result.total,
  });
});

const getMessages = asyncHandler(async (req, res) => {
  const { conversationId } = req.params;
  const { page = 1, limit = 30 } = req.query;
  const result = await chatService.getMessages(conversationId, req.user.id, +page, +limit);
  sendSuccess(res, result.messages, 200, 'Success', {
    page: +page, limit: +limit, total: result.total,
  });
});

const sendMessage = asyncHandler(async (req, res) => {
  const { conversationId } = req.params;
  const userId = req.user.id;
  const { content } = req.body;

  const message = await chatService.sendMessage(
    conversationId,
    userId,
    content
  );

  await chatService.handleMessageBroadcastAndNotification(message, userId, conversationId);

  sendSuccess(res, message, 201);
});

const markRead = asyncHandler(async (req, res) => {
  const { messageId } = req.params;
  const result = await chatService.markRead(messageId, req.user.id);
  if (result && result.count > 0) {
    try {
      const message = await prisma.message.findUnique({
        where: { id: messageId },
        select: { conversationId: true }
      });
      if (message) {
        const io = getIO();
        io.to(`conv:${message.conversationId}`).emit(SOCKET_EVENTS.MESSAGE_READ, {
          conversationId: message.conversationId,
          messageId,
          readerId: req.user.id
        });
      }
    } catch (e) {
      // ignore
    }
  }
  sendSuccess(res, null, 200, 'Marked as read');
});

const getGlobalMessages = asyncHandler(async (req, res) => {
  const { limit = 50 } = req.query;
  const prisma = require('../../db/prisma');
  const messages = await prisma.globalMessage.findMany({
    orderBy: { createdAt: 'desc' },
    take: +limit,
    include: { sender: { select: { id: true, fullName: true, role: true } } },
  });
  sendSuccess(res, messages.reverse(), 200, 'Success');
});

const getCallHistory = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20 } = req.query;
  const result = await callLogRepo.getCallHistory(req.user.id, +page, +limit);
  sendSuccess(res, result.calls, 200, 'Success', {
    page: +page, limit: +limit, total: result.total,
  });
});

module.exports = { createConversation, getConversations, getMessages, sendMessage, markRead, getGlobalMessages, getCallHistory };