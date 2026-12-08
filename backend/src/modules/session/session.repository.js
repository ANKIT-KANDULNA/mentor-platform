const prisma = require('../../db/prisma');

const createSession = async (data) => {
  return prisma.session.create({
    data,
    include: {
      creator: { select: { id: true, fullName: true, email: true } },
      mentorProfile: { include: { user: { select: { id: true, fullName: true } } } },
    },
  });
};

const getSessions = async (userId, role, filters = {}, page = 1, limit = 100) => {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 100;
  const skip = (safePage - 1) * safeLimit;
  const where = {};

  if (role === 'MENTOR') {
    where.OR = [{ creatorId: userId }, { mentorProfile: { userId } }];
  } else if (role === 'STUDENT') {
    where.OR = [
      { creatorId: userId },
      { participants: { some: { userId, leftAt: null } } },
    ];
  }

  if (filters.status) {
    where.status = filters.status;
  }

  if (filters.upcoming === 'true') {
    where.scheduledAt = { gte: new Date() };
    where.status = 'SCHEDULED';
  }

  const [sessions, total] = await Promise.all([
    prisma.session.findMany({
      where,
      include: {
        creator: { select: { id: true, fullName: true } },
        mentorProfile: { include: { user: { select: { id: true, fullName: true } } } },
        participants: {
          where: { leftAt: null },
          include: { user: { select: { id: true, fullName: true } } },
        },
      },
      orderBy: { scheduledAt: 'asc' },
      skip,
      take: safeLimit,
    }),
    prisma.session.count({ where }),
  ]);

  return { sessions, total };
};

const getSessionById = async (sessionId) => {
  return prisma.session.findUnique({
    where: { id: sessionId },
    include: {
      creator: { select: { id: true, fullName: true, email: true } },
      mentorProfile: { include: { user: { select: { id: true, fullName: true, email: true } } } },
      participants: {
        include: { user: { select: { id: true, fullName: true, email: true } } },
      },
    },
  });
};

const addParticipant = async (sessionId, userId, dbClient = prisma) => {
  return dbClient.sessionParticipant.upsert({
    where: {
      userId_sessionId: { userId, sessionId },
    },
    update: {
      leftAt: null,
      joinedAt: new Date(),
    },
    create: {
      sessionId,
      userId,
    },
    include: {
      user: { select: { id: true, fullName: true } },
    },
  });
};

const removeParticipant = async (participantId) => {
  return prisma.sessionParticipant.update({
    where: { id: participantId },
    data: {
      leftAt: new Date(),
    },
  });
};

const updateSessionStatus = async (sessionId, status, additionalData = {}) => {
  return prisma.session.update({
    where: { id: sessionId },
    data: { status, ...additionalData },
    include: {
      creator: { select: { id: true, fullName: true } },
      mentorProfile: { include: { user: { select: { id: true, fullName: true } } } },
    },
  });
};

module.exports = {
  createSession,
  getSessions,
  getSessionById,
  addParticipant,
  removeParticipant,
  updateSessionStatus,
};
