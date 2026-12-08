const prisma = require('../../db/prisma');
const AppError = require('../../utils/AppError');

const findOrCreateConversation = async (userId1, userId2) => {
  const [userAId, userBId] = userId1 < userId2 ? [userId1, userId2] : [userId2, userId1];

  let conversation = await prisma.conversation.findUnique({
    where: {
      userAId_userBId: { userAId, userBId },
    },
    include: {
      userA: { select: { id: true, fullName: true, role: true } },
      userB: { select: { id: true, fullName: true, role: true } },
    },
  });

  if (!conversation) {
    const otherUser = await prisma.user.findUnique({
      where: { id: userId2 },
      select: { id: true, isActive: true, deletedAt: true },
    });
    if (!otherUser || !otherUser.isActive || otherUser.deletedAt) {
      throw new AppError('The user you are trying to message does not exist', 404);
    }

    try {
      conversation = await prisma.conversation.create({
        data: { userAId, userBId },
        include: {
          userA: { select: { id: true, fullName: true, role: true } },
          userB: { select: { id: true, fullName: true, role: true } },
        },
      });
    } catch (err) {
      if (err.code === 'P2002') {
        conversation = await prisma.conversation.findUnique({
          where: { userAId_userBId: { userAId, userBId } },
          include: {
            userA: { select: { id: true, fullName: true, role: true } },
            userB: { select: { id: true, fullName: true, role: true } },
          },
        });
      } else {
        throw err;
      }
    }
  }

  return conversation;
};

const getUserConversations = async (userId, page = 1, limit = 20) => {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 20;
  const skip = (safePage - 1) * safeLimit;

  const where = {
    OR: [{ userAId: userId }, { userBId: userId }],
  };

  const [conversations, total] = await Promise.all([
    prisma.conversation.findMany({
      where,
      include: {
        userA: { select: { id: true, fullName: true, role: true } },
        userB: { select: { id: true, fullName: true, role: true } },
      },
      orderBy: [{ lastMsgAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
      skip,
      take: safeLimit,
    }),
    prisma.conversation.count({ where }),
  ]);

  if (conversations.length === 0) {
    return { conversations: [], total };
  }

  const convIds = conversations.map((c) => c.id);
  const unreadGroups = await prisma.message.groupBy({
    by: ['conversationId'],
    where: {
      conversationId: { in: convIds },
      senderId: { not: userId },
      isRead: false,
    },
    _count: { _all: true },
  });

  const unreadMap = new Map(unreadGroups.map((g) => [g.conversationId, g._count._all]));
  const conversationsWithUnread = conversations.map((conv) => ({
    ...conv,
    unreadCount: unreadMap.get(conv.id) || 0,
  }));

  return { conversations: conversationsWithUnread, total };
};

const findConversationById = async (conversationId) => {
  return prisma.conversation.findUnique({
    where: { id: conversationId },
  });
};

const getMessages = async (conversationId, page = 1, limit = 30) => {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 30;
  const skip = (safePage - 1) * safeLimit;
  const where = { conversationId };

  const [messages, total] = await Promise.all([
    prisma.message.findMany({
      where,
      include: {
        sender: { select: { id: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: safeLimit,
    }),
    prisma.message.count({ where }),
  ]);

  return { messages: messages.reverse(), total };
};

const createMessage = async ({ conversationId, senderId, content }) => {
  return prisma.$transaction(async (tx) => {
    const message = await tx.message.create({
      data: {
        conversationId,
        senderId,
        content,
      },
      include: {
        sender: { select: { id: true, fullName: true } },
      },
    });

    await tx.conversation.update({
      where: { id: conversationId },
      data: {
        lastMessage: content.substring(0, 100),
        lastMsgAt: new Date(),
      },
    });

    return message;
  });
};

const markMessageRead = async (messageId, userId) => {
  return prisma.message.updateMany({
    where: {
      id: messageId,
      isRead: false,
      senderId: { not: userId },
      conversation: {
        OR: [{ userAId: userId }, { userBId: userId }],
      },
    },
    data: {
      isRead: true,
      readAt: new Date(),
    },
  });
};

const markConversationMessagesRead = async (conversationId, userId) => {
  return prisma.message.updateMany({
    where: {
      conversationId,
      senderId: { not: userId },
      isRead: false,
    },
    data: {
      isRead: true,
      readAt: new Date(),
    },
  });
};

module.exports = {
  findOrCreateConversation,
  getUserConversations,
  findConversationById,
  getMessages,
  createMessage,
  markMessageRead,
  markConversationMessagesRead,
};
