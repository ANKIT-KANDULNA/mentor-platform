const userRepo = require('./user.repository');
const mentorService = require('../mentor/mentor.service');
const AppError = require('../../utils/AppError');
const { getCache, setCache, deleteCache } = require('../../redis/cache');
const { CACHE_KEYS, CACHE_TTL } = require('../../constants/cacheKeys');

const getUserProfile = async (userId) => {
  const cacheKey = CACHE_KEYS.USER_PROFILE(userId);

  const cached = await getCache(cacheKey);
  if (cached) return cached;

  const user = await userRepo.getUserById(userId);
  if (!user || !user.isActive || user.deletedAt) {
    throw new AppError('User not found', 404);
  }

  const sanitized = { ...user };
  delete sanitized.deletedAt;

  await setCache(cacheKey, sanitized, CACHE_TTL.USER_PROFILE);
  return sanitized;
};

const updateProfile = async (userId, data) => {
  const user = await userRepo.getUserById(userId);
  if (!user || !user.isActive || user.deletedAt) {
    throw new AppError('User not found', 404);
  }

  const { fullName, email, studentProfile, mentorProfile } = data;

  if (fullName !== undefined || email !== undefined) {
    const userUpdate = {};
    if (fullName !== undefined) userUpdate.fullName = fullName.trim();
    if (email !== undefined && email !== user.email) {
      userUpdate.email = email.trim().toLowerCase();
      userUpdate.isVerified = false;
    }
    if (Object.keys(userUpdate).length > 0) {
      try {
        await userRepo.updateUser(userId, userUpdate);
      } catch (err) {
        if (err.code === 'P2002') {
          throw new AppError('Email already in use', 409);
        }
        throw err;
      }
    }
  }

  if (user.role === 'MENTOR' && mentorProfile) {
    // Reuse mentorService.updateProfile so protected fields & published-profile rules are enforced
    await mentorService.updateProfile(userId, mentorProfile);
  } else if (user.role === 'STUDENT' && studentProfile) {
    const safeStudentData = {};
    if (studentProfile.currentClass !== undefined) safeStudentData.currentClass = studentProfile.currentClass;
    if (studentProfile.interestedBranch !== undefined) safeStudentData.interestedBranch = studentProfile.interestedBranch;
    if (studentProfile.targetExam !== undefined) safeStudentData.targetExam = studentProfile.targetExam;
    if (studentProfile.city !== undefined) safeStudentData.city = studentProfile.city;
    if (Object.keys(safeStudentData).length > 0) {
      await userRepo.updateStudentProfile(userId, safeStudentData);
    }
  }

  await deleteCache(CACHE_KEYS.USER_PROFILE(userId));
  return getUserProfile(userId);
};

const updateSettings = async (userId, settingsData) => {
  const user = await userRepo.getUserById(userId);
  if (!user || !user.isActive || user.deletedAt) {
    throw new AppError('User not found', 404);
  }

  const safeSettings = {};
  if (settingsData.emailNotifications !== undefined) safeSettings.emailNotifications = settingsData.emailNotifications;
  if (settingsData.pushNotifications !== undefined) safeSettings.pushNotifications = settingsData.pushNotifications;
  if (settingsData.showOnlineStatus !== undefined) safeSettings.showOnlineStatus = settingsData.showOnlineStatus;
  if (settingsData.theme !== undefined) safeSettings.theme = settingsData.theme;

  if (Object.keys(safeSettings).length > 0) {
    await userRepo.updateUserSettings(userId, safeSettings);
  }

  await deleteCache(CACHE_KEYS.USER_PROFILE(userId));
  return getUserProfile(userId);
};

const deactivateAccount = async (userId) => {
  const user = await userRepo.getUserById(userId);
  if (!user || user.deletedAt) {
    throw new AppError('User not found', 404);
  }

  await userRepo.softDeleteUser(userId);
  await deleteCache(CACHE_KEYS.USER_PROFILE(userId));
};

module.exports = {
  getUserProfile,
  updateProfile,
  updateSettings,
  deactivateAccount,
};
