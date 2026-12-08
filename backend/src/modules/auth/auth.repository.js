const prisma = require('../../db/prisma');
const { seedDefaultCommunity } = require('../../db/seed');

const safeUserSelect = {
  id: true,
  fullName: true,
  email: true,
  role: true,
  isVerified: true,
  isActive: true,
  createdAt: true,
};

const findUserByEmail = async (email) => {
  return prisma.user.findUnique({ where: { email } });
};

const findUserById = async (id) => {
  return prisma.user.findUnique({
    where: { id },
    select: safeUserSelect,
  });
};

const createUser = async (data) => {
  return prisma.user.create({
    data,
    select: {
      id: true,
      fullName: true,
      email: true,
      role: true,
    },
  });
};

const createUserWithProfile = async (userData) => {
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        fullName: userData.fullName,
        email: userData.email,
        passwordHash: userData.passwordHash,
        role: userData.role,
      },
      select: safeUserSelect,
    });

    await tx.userSettings.create({ data: { userId: user.id } });

    if (userData.role === 'MENTOR') {
      await tx.mentorProfile.create({
        data: {
          userId: user.id,
          collegeName: '',
          branch: '',
          graduationYear: new Date().getFullYear(),
          isPublished: false,
          isAvailable: false,
        },
      });
    } else {
      await tx.studentProfile.create({ data: { userId: user.id } });
    }

    // Ensure the default "General" community exists once at least one user exists
    const general = await seedDefaultCommunity(tx, user);
    if (general && general.creatorId !== user.id) {
      await tx.communityMember
        .create({
          data: {
            communityId: general.id,
            userId: user.id,
            role: 'MEMBER',
          },
        })
        .catch(() => null);
    }

    return user;
  });
};

const saveRefreshToken = async (userId, token, expiresAt) => {
  return prisma.refreshToken.create({
    data: { userId, token, expiresAt },
  });
};

const findRefreshToken = async (token) => {
  return prisma.refreshToken.findUnique({ where: { token } });
};

const revokeRefreshToken = async (token) => {
  return prisma.refreshToken.updateMany({
    where: { token, isRevoked: false },
    data: { isRevoked: true },
  });
};

const revokeAllUserTokens = async (userId) => {
  return prisma.refreshToken.updateMany({
    where: { userId, isRevoked: false },
    data: { isRevoked: true },
  });
};

module.exports = {
  findUserByEmail,
  findUserById,
  createUser,
  createUserWithProfile,
  saveRefreshToken,
  findRefreshToken,
  revokeRefreshToken,
  revokeAllUserTokens,
};
