const prisma = require('../../db/prisma');

const getTrendingQueries = async () => {
  return prisma.query
    ? prisma.query.findMany({
        orderBy: { views: 'desc' },
        take: 10,
      })
    : [];
};

const getActiveMentors = async () => {
  return prisma.mentorProfile.findMany({
    where: { isAvailable: true, isPublished: true, user: { isActive: true, deletedAt: null } },
    include: { user: { select: { id: true, fullName: true } } },
    orderBy: { avgRating: 'desc' },
    take: 5,
  });
};

const getPlatformStats = async () => {
  const [students, mentors, sessions, messages] = await Promise.all([
    prisma.user.count({ where: { role: 'STUDENT', isActive: true, deletedAt: null } }),
    prisma.user.count({ where: { role: 'MENTOR', isActive: true, deletedAt: null } }),
    prisma.session.count(),
    prisma.message.count(),
  ]);

  return { totalStudents: students, totalMentors: mentors, totalSessions: sessions, totalMessages: messages };
};

const getUpcomingSessions = async (currentUser) => {
  if (!currentUser) {
    return [];
  }

  const now = new Date();
  const where = {
    OR: [
      { status: 'LIVE' },
      { scheduledAt: { gt: now } },
    ],
  };

  if (currentUser.role === 'MENTOR') {
    where.status = { in: ['SCHEDULED', 'LIVE'] };
    where.mentorProfile = { userId: currentUser.id };
  } else if (currentUser.role === 'STUDENT') {
    where.status = { in: ['SCHEDULED', 'PENDING', 'LIVE'] };
    where.AND = [
      {
        OR: [
          { creatorId: currentUser.id },
          { participants: { some: { userId: currentUser.id, leftAt: null } } },
        ],
      },
    ];
  } else {
    where.creatorId = currentUser.id;
  }

  return prisma.session.findMany({
    where,
    include: {
      creator: { select: { id: true, fullName: true } },
      mentorProfile: { include: { user: { select: { id: true, fullName: true } } } },
    },
    orderBy: { scheduledAt: 'asc' },
    take: 5,
  });
};

const getMentorStats = async (userId) => {
  const mentor = await prisma.mentorProfile.findUnique({
    where: { userId },
    include: {
      availability: {
        orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
      },
    },
  });

  if (!mentor) {
    return {
      totalSessions: 0,
      completedSessions: 0,
      upcomingSessions: 0,
      pendingRequestsCount: 0,
      totalStudents: 0,
      isAvailable: false,
      hasAvailability: false,
      availabilities: [],
      pendingBookingRequests: [],
    };
  }

  const now = new Date();
  const [completedSessions, upcomingSessions, pendingRequests, sessionStudents] = await Promise.all([
    prisma.session.count({
      where: { mentorProfileId: mentor.id, status: 'COMPLETED' },
    }),
    prisma.session.count({
      where: {
        mentorProfileId: mentor.id,
        OR: [
          { status: 'LIVE' },
          { status: 'SCHEDULED', scheduledAt: { gte: now } },
        ],
      },
    }),
    prisma.session.findMany({
      where: { mentorProfileId: mentor.id, status: 'PENDING', scheduledAt: { gte: now } },
      include: {
        creator: { select: { id: true, fullName: true, email: true } },
      },
      orderBy: { scheduledAt: 'asc' },
    }),
    prisma.session.findMany({
      where: { mentorProfileId: mentor.id, status: 'COMPLETED' },
      select: { creatorId: true },
    }),
  ]);

  const uniqueStudentsCount = new Set(sessionStudents.map((s) => s.creatorId)).size;

  return {
    totalSessions: completedSessions,
    completedSessions,
    upcomingSessions,
    pendingRequestsCount: pendingRequests.length,
    totalStudents: uniqueStudentsCount,
    isAvailable: mentor.isAvailable,
    hasAvailability: mentor.availability.length > 0,
    availabilities: mentor.availability,
    pendingBookingRequests: pendingRequests,
  };
};

module.exports = { getTrendingQueries, getActiveMentors, getPlatformStats, getUpcomingSessions, getMentorStats };
