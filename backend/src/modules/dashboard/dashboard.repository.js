const prisma = require('../../db/prisma');

const getTrendingQueries = async () => {
  return prisma.query ? prisma.query.findMany({
    orderBy: { views: 'desc' },
    take: 10,
  }) : [];
};

const getActiveMentors = async () => {
  return prisma.mentorProfile.findMany({
    where: { isAvailable: true, isPublished: true, user: { isActive: true } },
    include: { user: { select: { id: true, fullName: true } } },
    orderBy: { avgRating: 'desc' },
    take: 5,
  });
};

const getPlatformStats = async () => {
  const [students, mentors, sessions, messages] = await Promise.all([
    prisma.user.count({ where: { role: 'STUDENT', isActive: true } }),
    prisma.user.count({ where: { role: 'MENTOR', isActive: true } }),
    prisma.session.count(),
    prisma.message.count(),
  ]);

  return { totalStudents: students, totalMentors: mentors, totalSessions: sessions, totalMessages: messages };
};

const getUpcomingSessions = async (currentUser) => {
  if (!currentUser) {
    return [];
  }
  const where = { scheduledAt: { gt: new Date() } };

  if (currentUser.role === 'MENTOR') {
    where.status = 'SCHEDULED';
    where.mentorProfile = { userId: currentUser.id };
  } else if (currentUser.role === 'STUDENT') {
    where.status = { in: ['SCHEDULED', 'PENDING'] };
    where.creatorId = currentUser.id;
  }

  return prisma.session.findMany({
    where,
    include: {
      creator: { select: { id: true, fullName: true } },
      mentorProfile: { include: { user: { select: { fullName: true } } } },
    },
    orderBy: { scheduledAt: 'asc' },
    take: 5,
  });
};

const getMentorStats = async (userId) => {
  const mentor = await prisma.mentorProfile.findUnique({
    where: { userId },
    include: {
      availability: true,
    }
  });

  if (!mentor) {
    return {
      totalSessions: 0,
      completedSessions: 0,
      pendingRequestsCount: 0,
      totalStudents: 0,
      isAvailable: false,
      hasAvailability: false,
      availabilities: [],
      pendingBookingRequests: [],
    };
  }

  const [totalSessions, completedSessions, pendingRequests, sessionStudents] = await Promise.all([
    prisma.session.count({
      where: { mentorProfileId: mentor.id }
    }),
    prisma.session.count({
      where: { mentorProfileId: mentor.id, status: 'COMPLETED' }
    }),
    prisma.session.findMany({
      where: { mentorProfileId: mentor.id, status: 'PENDING' },
      include: {
        creator: { select: { id: true, fullName: true, email: true } },
      },
      orderBy: { scheduledAt: 'asc' }
    }),
    prisma.session.findMany({
      where: { mentorProfileId: mentor.id, status: 'COMPLETED' },
      select: { creatorId: true }
    })
  ]);

  const uniqueStudentsCount = new Set(sessionStudents.map((s) => s.creatorId)).size;

  return {
    totalSessions,
    completedSessions,
    pendingRequestsCount: pendingRequests.length,
    totalStudents: uniqueStudentsCount,
    isAvailable: mentor.isAvailable,
    hasAvailability: mentor.availability.length > 0,
    availabilities: mentor.availability,
    pendingBookingRequests: pendingRequests,
  };
};

module.exports = { getTrendingQueries, getActiveMentors, getPlatformStats, getUpcomingSessions, getMentorStats };