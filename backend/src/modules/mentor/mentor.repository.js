const prisma = require('../../db/prisma');

const getMentors = async (filters = {}, page = 1, limit = 10) => {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 10;
  const skip = (safePage - 1) * safeLimit;

  const where = {
    user: { isActive: true, deletedAt: null },
    isPublished: true,
  };

  if (filters.branch) where.branch = { contains: filters.branch, mode: 'insensitive' };
  if (filters.collegeName) where.collegeName = { contains: filters.collegeName, mode: 'insensitive' };
  if (filters.isAvailable === 'true' || filters.isAvailable === true) {
    where.isAvailable = true;
  } else if (filters.isAvailable === 'false' || filters.isAvailable === false) {
    where.isAvailable = false;
  }

  if (filters.minRating !== undefined && filters.minRating !== '') {
    const parsedRating = Number.parseFloat(filters.minRating);
    if (Number.isFinite(parsedRating)) {
      where.avgRating = { gte: parsedRating };
    }
  }

  if (filters.tags) {
    const tagList = String(filters.tags)
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    if (tagList.length > 0) {
      where.expertiseTags = { hasSome: tagList };
    }
  } else if (filters.tag) {
    where.expertiseTags = { has: filters.tag };
  }

  if (filters.search) {
    where.OR = [
      { headline: { contains: filters.search, mode: 'insensitive' } },
      { bio: { contains: filters.search, mode: 'insensitive' } },
      { collegeName: { contains: filters.search, mode: 'insensitive' } },
      { user: { fullName: { contains: filters.search, mode: 'insensitive' } } },
    ];
  }

  let orderBy = { avgRating: 'desc' };
  if (filters.sortBy === 'price_asc') orderBy = { hourlyRate: 'asc' };
  else if (filters.sortBy === 'price_desc') orderBy = { hourlyRate: 'desc' };

  const [mentors, total] = await Promise.all([
    prisma.mentorProfile.findMany({
      where,
      include: {
        user: { select: { id: true, fullName: true, isActive: true } },
        availability: true,
      },
      orderBy,
      skip,
      take: safeLimit,
    }),
    prisma.mentorProfile.count({ where }),
  ]);

  return { mentors, total };
};

const getMentorById = async (mentorId) => {
  return prisma.mentorProfile.findUnique({
    where: { id: mentorId },
    include: {
      user: { select: { id: true, fullName: true, isActive: true, deletedAt: true, createdAt: true } },
      availability: {
        orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
      },
      reviews: {
        include: {
          author: { select: { id: true, fullName: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      },
    },
  });
};

const getMentorByUserId = async (userId) => {
  return prisma.mentorProfile.findUnique({
    where: { userId },
    include: {
      availability: {
        orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
      },
    },
  });
};

const getUserByMentorProfileId = async (mentorProfileId) => {
  const mentor = await prisma.mentorProfile.findUnique({
    where: { id: mentorProfileId },
    select: { userId: true },
  });
  if (!mentor) return null;
  return prisma.user.findUnique({
    where: { id: mentor.userId },
    select: { id: true, isActive: true, deletedAt: true },
  });
};

const updateMentorProfile = async (userId, data) => {
  return prisma.mentorProfile.update({
    where: { userId },
    data,
  });
};

const incrementTotalSessions = async (mentorProfileId) => {
  return prisma.mentorProfile.update({
    where: { id: mentorProfileId },
    data: {
      totalSessions: {
        increment: 1,
      },
    },
  });
};

module.exports = {
  getMentors,
  getMentorById,
  getMentorByUserId,
  getUserByMentorProfileId,
  updateMentorProfile,
  incrementTotalSessions,
};
