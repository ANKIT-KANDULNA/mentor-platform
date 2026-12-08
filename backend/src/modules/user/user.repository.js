const prisma = require('../../db/prisma');

const getUserById = async (id) => {
  return prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      fullName: true,
      email: true,
      role: true,
      isVerified: true,
      isActive: true,
      deletedAt: true,
      createdAt: true,
      updatedAt: true,
      settings: true,
      studentProfile: true,
      mentorProfile: true,
    },
  });
};

const updateUser = async (id, data) => {
  return prisma.user.update({
    where: { id },
    data,
    select: {
      id: true,
      fullName: true,
      email: true,
      role: true,
      isVerified: true,
      createdAt: true,
    },
  });
};

const updateStudentProfile = async (userId, data) => {
  return prisma.studentProfile.upsert({
    where: { userId },
    update: data,
    create: {
      userId,
      ...data,
    },
  });
};

const updateUserSettings = async (userId, data) => {
  return prisma.userSettings.upsert({
    where: { userId },
    update: data,
    create: {
      userId,
      ...data,
    },
  });
};

const softDeleteUser = async (id) => {
  return prisma.$transaction(async (tx) => {
    await tx.refreshToken.updateMany({
      where: { userId: id, isRevoked: false },
      data: { isRevoked: true },
    });

    if (tx.mentorProfile) {
      await tx.mentorProfile.updateMany({
        where: { userId: id },
        data: { isAvailable: false },
      });
    }

    return tx.user.update({
      where: { id },
      data: {
        isActive: false,
        deletedAt: new Date(),
      },
    });
  });
};

module.exports = {
  getUserById,
  updateUser,
  updateStudentProfile,
  updateUserSettings,
  softDeleteUser,
};
