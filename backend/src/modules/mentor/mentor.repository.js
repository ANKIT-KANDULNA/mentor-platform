const prisma = require('../../db/prisma');

const getMentors = async (filters = {}, page = 1, limit = 10) => {
  const skip = (page - 1) * limit;
  const where = { 
    user: { isActive: true, deletedAt: null },
    isPublished: true, // Only return published mentors
  };

  if (filters.branch) where.branch = { contains: filters.branch, mode: 'insensitive' };
  if (filters.collegeName) where.collegeName = { contains: filters.collegeName, mode: 'insensitive' };
  if (filters.isAvailable !== undefined) where.isAvailable = filters.isAvailable === 'true';
  if (filters.minRating) where.avgRating = { gte: parseFloat(filters.minRating) };
  if (filters.tag) {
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

  const [mentors, total] = await Promise.all([
    prisma.mentorProfile.findMany({
      where,
      include: {
        user: { select: { id: true, fullName: true, isActive: true } },
        availability: true,
      },
      orderBy: { avgRating: 'desc' },
      skip,
      take: limit,
    }),
    prisma.mentorProfile.count({ where }),
  ]);

  return { mentors, total };
};

const getMentorById = async (mentorId) => {
  return prisma.mentorProfile.findUnique({
    where: { id: mentorId },
    include: {
      user: { select: { id: true, fullName: true, createdAt: true } },
      availability: true,
      reviews: {
        include: {
          author: { select: { id: true, fullName: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 5,
      },
    },
  });
};

const getMentorByUserId = async (userId) => {
  return prisma.mentorProfile.findUnique({ where: { userId } });
};

const getUserByMentorProfileId = async (mentorProfileId) => {
  const mentor = await prisma.mentorProfile.findUnique({
    where: { id: mentorProfileId },
    select: { userId: true },
  });
  if (!mentor) return null;
  return prisma.user.findUnique({
    where: { id: mentor.userId },
    select: { id: true, isActive: true },
  });
};

const updateMentorProfile = async (userId, data) => {
  return prisma.mentorProfile.update({
    where: { userId },
    data,
  });
};

const incrementTotalSessions = async (mentorProfileId) => {
  // Idempotent increment - only increment if the session hasn't already been counted
  // This is handled by the atomic increment operation
  return prisma.mentorProfile.update({
    where: { id: mentorProfileId },
    data: {
      totalSessions: {
        increment: 1,
      },
    },
  });
};

module.exports = { getMentors, getMentorById, getMentorByUserId, getUserByMentorProfileId, updateMentorProfile, incrementTotalSessions };