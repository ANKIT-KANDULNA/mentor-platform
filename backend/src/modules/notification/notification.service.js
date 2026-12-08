const notificationRepo = require('./notification.repository');
const AppError = require('../../utils/AppError');
const SOCKET_EVENTS = require('../../constants/events');

let ioInstance = null;

const setIO = (io) => {
  ioInstance = io;
};

const emitNotification = (notification) => {
  if (ioInstance && notification) {
    ioInstance.to(`user:${notification.userId}`).emit(SOCKET_EVENTS.NOTIFICATION, notification);
  }
};

const getUserNotifications = async (userId, page, limit) => {
  return notificationRepo.getUserNotifications(userId, page, limit);
};

const markNotificationRead = async (notificationId, userId) => {
  const notification = await notificationRepo.getNotificationById(notificationId);
  if (!notification) {
    throw new AppError('Notification not found', 404);
  }
  if (notification.userId !== userId) {
    throw new AppError('Access denied', 403);
  }
  return notificationRepo.updateNotificationRead(notificationId, true);
};

const markAllNotificationsRead = async (userId) => {
  return notificationRepo.markAllRead(userId);
};

const createNotification = async ({ userId, type, title, body, data, tx = null, deferEmit = false }) => {
  const notification = await notificationRepo.createNotification(
    { userId, type, title, body, data },
    tx || undefined
  );

  if (!deferEmit) {
    emitNotification(notification);
  }

  return notification;
};

const handleMessageNotification = async ({ senderId, recipientId, conversationId, messageId, content }) => {
  const prisma = require('../../db/prisma');
  const { isUserViewingConversation } = require('../../redis/activeConversation');

  const isViewing = await isUserViewingConversation(recipientId, conversationId);
  if (!isViewing) {
    const sender = await prisma.user.findUnique({
      where: { id: senderId },
      select: { fullName: true },
    });

    const bodySnippet = content
      ? `${sender?.fullName || 'Someone'}: ${content.trim().substring(0, 40)}${content.trim().length > 40 ? '...' : ''}`
      : `${sender?.fullName || 'Someone'} sent you a message`;

    return await createNotification({
      userId: recipientId,
      type: 'MESSAGE',
      title: 'New Message',
      body: bodySnippet,
      data: { conversationId, messageId },
    });
  }
  return null;
};

module.exports = {
  getUserNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  createNotification,
  emitNotification,
  handleMessageNotification,
  setIO,
};
