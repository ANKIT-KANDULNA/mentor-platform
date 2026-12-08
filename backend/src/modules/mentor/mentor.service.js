const mentorRepo = require('./mentor.repository');
const AppError = require('../../utils/AppError');
const prisma = require('../../db/prisma');
const { deleteCache } = require('../../redis/cache');
const { CACHE_KEYS } = require('../../constants/cacheKeys');
const { getZonedDateParts, zonedDateTimeToUtc, getZonedDayBoundsUtc } = require('../../utils/timezone');

const PROTECTED_MENTOR_FIELDS = [
  'id',
  'userId',
  'isPublished',
  'totalSessions',
  'avgRating',
  'ratingCount',
  'createdAt',
  'updatedAt',
];

const invalidateMentorCaches = async (userId) => {
  await Promise.allSettled([
    deleteCache(CACHE_KEYS.ACTIVE_MENTORS),
    deleteCache(CACHE_KEYS.PLATFORM_STATS),
    userId ? deleteCache(CACHE_KEYS.USER_PROFILE(userId)) : Promise.resolve(),
  ]);
};

const getMentors = async (filters, page, limit) => {
  return mentorRepo.getMentors(filters, page, limit);
};

const getMentorById = async (mentorId, currentUser = null) => {
  const mentor = await mentorRepo.getMentorById(mentorId);
  if (!mentor || !mentor.user || !mentor.user.isActive || mentor.user.deletedAt) {
    throw new AppError('Mentor profile not found', 404);
  }

  if (!mentor.isPublished) {
    if (currentUser && currentUser.id === mentor.userId) {
      return mentor;
    }
    throw new AppError('Mentor profile not found', 404);
  }

  return mentor;
};

const updateProfile = async (userId, data) => {
  const existing = await mentorRepo.getMentorByUserId(userId);
  if (!existing) {
    throw new AppError('Mentor profile not found', 404);
  }

  const sanitizedData = { ...data };
  for (const field of PROTECTED_MENTOR_FIELDS) {
    if (sanitizedData[field] !== undefined) {
      delete sanitizedData[field];
    }
  }

  if (sanitizedData.collegeName !== undefined) sanitizedData.collegeName = sanitizedData.collegeName?.trim();
  if (sanitizedData.branch !== undefined) sanitizedData.branch = sanitizedData.branch?.trim();
  if (sanitizedData.headline !== undefined && sanitizedData.headline !== null) {
    sanitizedData.headline = sanitizedData.headline.trim();
  }
  if (sanitizedData.bio !== undefined && sanitizedData.bio !== null) {
    sanitizedData.bio = sanitizedData.bio.trim();
  }
  if (Array.isArray(sanitizedData.expertiseTags)) {
    sanitizedData.expertiseTags = sanitizedData.expertiseTags.map((t) => String(t).trim()).filter(Boolean);
  }
  if (sanitizedData.linkedinUrl === '') {
    sanitizedData.linkedinUrl = null;
  }

  if (existing.isPublished) {
    const validationErrors = validatePublishedProfileUpdate(existing, sanitizedData);
    if (validationErrors.length > 0) {
      throw new AppError(validationErrors.join('; '), 400);
    }
  }

  const updated = await mentorRepo.updateMentorProfile(userId, sanitizedData);
  await invalidateMentorCaches(userId);
  return updated;
};

const getMyProfile = async (userId) => {
  const profile = await mentorRepo.getMentorByUserId(userId);
  return profile;
};

const validateProfileCompleteness = (profileData) => {
  const errors = [];

  const collegeName = profileData.collegeName?.trim();
  if (!collegeName || collegeName.length < 2) {
    errors.push('College name must be at least 2 characters');
  }

  const branch = profileData.branch?.trim();
  if (!branch || branch.length < 2) {
    errors.push('Branch must be at least 2 characters');
  }

  const graduationYear = Number(profileData.graduationYear);
  if (!Number.isInteger(graduationYear) || graduationYear < 1900 || graduationYear > new Date().getFullYear() + 10) {
    errors.push('Invalid graduation year');
  }

  const headline = profileData.headline?.trim();
  if (!headline || headline.length < 2) {
    errors.push('Headline must be at least 2 characters');
  }

  const bio = profileData.bio?.trim();
  if (!bio || bio.length < 10) {
    errors.push('Bio must be at least 10 characters');
  }

  const expertiseTags = profileData.expertiseTags;
  if (!expertiseTags || !Array.isArray(expertiseTags) || expertiseTags.length === 0) {
    errors.push('At least one expertise tag is required');
  } else {
    const hasValidTag = expertiseTags.some((tag) => tag && String(tag).trim().length > 0);
    if (!hasValidTag) {
      errors.push('At least one valid expertise tag is required');
    }
  }

  const hourlyRate = Number(profileData.hourlyRate);
  if (!Number.isFinite(hourlyRate) || hourlyRate <= 0) {
    errors.push('Hourly rate must be a positive number');
  }

  return errors;
};

const validatePublishedProfileUpdate = (existing, newData) => {
  const merged = {
    collegeName: newData.collegeName !== undefined ? newData.collegeName : existing.collegeName,
    branch: newData.branch !== undefined ? newData.branch : existing.branch,
    graduationYear: newData.graduationYear !== undefined ? newData.graduationYear : existing.graduationYear,
    headline: newData.headline !== undefined ? newData.headline : existing.headline,
    bio: newData.bio !== undefined ? newData.bio : existing.bio,
    expertiseTags: newData.expertiseTags !== undefined ? newData.expertiseTags : existing.expertiseTags,
    hourlyRate: newData.hourlyRate !== undefined ? newData.hourlyRate : existing.hourlyRate,
  };
  return validateProfileCompleteness(merged);
};

const completeOnboarding = async (userId, profileData) => {
  const existing = await mentorRepo.getMentorByUserId(userId);
  if (!existing) {
    throw new AppError('Mentor profile not found', 404);
  }

  const validationErrors = validateProfileCompleteness(profileData);
  if (validationErrors.length > 0) {
    throw new AppError(validationErrors.join('; '), 400);
  }

  const updateData = {
    collegeName: profileData.collegeName?.trim(),
    branch: profileData.branch?.trim(),
    graduationYear: Number.parseInt(profileData.graduationYear, 10),
    headline: profileData.headline?.trim(),
    bio: profileData.bio?.trim(),
    expertiseTags: profileData.expertiseTags.map((t) => String(t).trim()).filter(Boolean),
    linkedinUrl: profileData.linkedinUrl?.trim() || null,
    hourlyRate: Number.parseInt(profileData.hourlyRate, 10),
    isAvailable: profileData.isAvailable === true,
    isPublished: true,
  };

  const updated = await mentorRepo.updateMentorProfile(userId, updateData);
  await invalidateMentorCaches(userId);
  return updated;
};

const getMyAvailability = async (userId) => {
  const mentor = await mentorRepo.getMentorByUserId(userId);
  if (!mentor) {
    throw new AppError('Mentor profile not found', 404);
  }
  return prisma.mentorAvailability.findMany({
    where: { mentorProfileId: mentor.id },
    orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
  });
};

const checkAvailabilityOverlap = async (mentorProfileId, dayOfWeek, startTime, endTime, excludeId = null) => {
  const existing = await prisma.mentorAvailability.findMany({
    where: {
      mentorProfileId,
      dayOfWeek,
      id: excludeId ? { not: excludeId } : undefined,
    },
  });

  const timeToMinutes = (t) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };

  const newStart = timeToMinutes(startTime);
  const newEnd = timeToMinutes(endTime);

  for (const win of existing) {
    const existStart = timeToMinutes(win.startTime);
    const existEnd = timeToMinutes(win.endTime);

    if (newStart < existEnd && newEnd > existStart) {
      return true;
    }
  }
  return false;
};

const addAvailability = async (userId, data) => {
  const mentor = await mentorRepo.getMentorByUserId(userId);
  if (!mentor) {
    throw new AppError('Mentor profile not found', 404);
  }

  const { dayOfWeek, startTime, endTime } = data;
  const overlap = await checkAvailabilityOverlap(mentor.id, dayOfWeek, startTime, endTime);
  if (overlap) {
    throw new AppError('Availability window overlaps with an existing schedule on this day', 400);
  }

  const created = await prisma.mentorAvailability.create({
    data: {
      mentorProfileId: mentor.id,
      dayOfWeek,
      startTime,
      endTime,
    },
  });
  await invalidateMentorCaches(userId);
  return created;
};

const updateAvailability = async (userId, availabilityId, data) => {
  const mentor = await mentorRepo.getMentorByUserId(userId);
  if (!mentor) {
    throw new AppError('Mentor profile not found', 404);
  }

  const record = await prisma.mentorAvailability.findUnique({
    where: { id: availabilityId },
  });
  if (!record || record.mentorProfileId !== mentor.id) {
    throw new AppError('Availability window not found or unauthorized', 404);
  }

  const dayOfWeek = data.dayOfWeek !== undefined ? data.dayOfWeek : record.dayOfWeek;
  const startTime = data.startTime !== undefined ? data.startTime : record.startTime;
  const endTime = data.endTime !== undefined ? data.endTime : record.endTime;

  const overlap = await checkAvailabilityOverlap(mentor.id, dayOfWeek, startTime, endTime, availabilityId);
  if (overlap) {
    throw new AppError('Availability window overlaps with an existing schedule on this day', 400);
  }

  const updated = await prisma.mentorAvailability.update({
    where: { id: availabilityId },
    data: { dayOfWeek, startTime, endTime },
  });
  await invalidateMentorCaches(userId);
  return updated;
};

const deleteAvailability = async (userId, availabilityId) => {
  const mentor = await mentorRepo.getMentorByUserId(userId);
  if (!mentor) {
    throw new AppError('Mentor profile not found', 404);
  }

  const record = await prisma.mentorAvailability.findUnique({
    where: { id: availabilityId },
  });
  if (!record || record.mentorProfileId !== mentor.id) {
    throw new AppError('Availability window not found or unauthorized', 404);
  }

  const deleted = await prisma.mentorAvailability.delete({
    where: { id: availabilityId },
  });
  await invalidateMentorCaches(userId);
  return deleted;
};

const getAvailableSlots = async (mentorId, dateStr, durationMinutes) => {
  if (!dateStr || !durationMinutes) {
    throw new AppError('Date and duration parameters are required', 400);
  }

  const mentor = await mentorRepo.getMentorById(mentorId);
  if (!mentor || !mentor.user || !mentor.user.isActive || mentor.user.deletedAt) {
    throw new AppError('Mentor profile not found', 404);
  }

  const duration = Number.parseInt(durationMinutes, 10);
  if (![30, 60, 90].includes(duration)) {
    throw new AppError('Duration must be 30, 60, or 90 minutes', 400);
  }

  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateRegex.test(dateStr)) {
    throw new AppError('Invalid date format (must be YYYY-MM-DD)', 400);
  }

  // Interpret dateStr in configured scheduling timezone (default Asia/Kolkata)
  const [year, month, day] = dateStr.split('-').map(Number);
  const checkUtc = new Date(Date.UTC(year, month - 1, day));
  if (
    checkUtc.getUTCFullYear() !== year ||
    checkUtc.getUTCMonth() + 1 !== month ||
    checkUtc.getUTCDate() !== day
  ) {
    throw new AppError('Invalid calendar date', 400);
  }

  const dayOfWeek = getZonedDateParts(zonedDateTimeToUtc(dateStr, 12 * 60)).weekday;

  const totalAvailabilityCount = await prisma.mentorAvailability.count({
    where: { mentorProfileId: mentorId },
  });
  const hasAvailability = totalAvailabilityCount > 0;

  if (!mentor.isPublished || !mentor.isAvailable) {
    return {
      date: dateStr,
      durationMinutes: duration,
      hasAvailability,
      slots: [],
    };
  }

  const nowParts = getZonedDateParts(new Date());
  if (dateStr < nowParts.dateStr) {
    return {
      date: dateStr,
      durationMinutes: duration,
      hasAvailability,
      slots: [],
    };
  }

  const windows = await prisma.mentorAvailability.findMany({
    where: {
      mentorProfileId: mentorId,
      dayOfWeek,
    },
    orderBy: { startTime: 'asc' },
  });

  if (windows.length === 0) {
    return {
      date: dateStr,
      durationMinutes: duration,
      hasAvailability,
      slots: [],
    };
  }

  const { startOfDay, endOfDay } = getZonedDayBoundsUtc(dateStr);

  // Align conflicting statuses & day boundary buffer with createSession()
  const existingSessions = await prisma.session.findMany({
    where: {
      mentorProfileId: mentorId,
      status: { in: ['PENDING', 'SCHEDULED', 'LIVE'] },
      scheduledAt: {
        gte: new Date(startOfDay.getTime() - 4 * 60 * 60 * 1000),
        lte: new Date(endOfDay.getTime() + 4 * 60 * 60 * 1000),
      },
    },
  });

  const slots = [];
  const timeToMinutes = (t) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };
  const minutesToTime = (m) => {
    const hh = Math.floor(m / 60).toString().padStart(2, '0');
    const mm = (m % 60).toString().padStart(2, '0');
    return `${hh}:${mm}`;
  };

  const isToday = dateStr === nowParts.dateStr;
  const currentMinutes = nowParts.minutesOfDay;
  const durationMs = duration * 60 * 1000;

  for (const win of windows) {
    const winStart = timeToMinutes(win.startTime);
    const winEnd = timeToMinutes(win.endTime);

    for (let slotStart = winStart; slotStart + duration <= winEnd; slotStart += 30) {
      const slotEnd = slotStart + duration;

      if (isToday && slotStart <= currentMinutes) {
        continue;
      }

      const slotStartMs = zonedDateTimeToUtc(dateStr, slotStart).getTime();
      const slotEndMs = slotStartMs + durationMs;

      const overlaps = existingSessions.some((sess) => {
        const sessStartMs = new Date(sess.scheduledAt).getTime();
        const sessEndMs = sessStartMs + (sess.durationMinutes || 60) * 60 * 1000;
        return sessStartMs < slotEndMs && sessEndMs > slotStartMs;
      });

      if (!overlaps) {
        slots.push({
          startTime: minutesToTime(slotStart),
          endTime: minutesToTime(slotEnd),
          durationMinutes: duration,
        });
      }
    }
  }

  return {
    date: dateStr,
    durationMinutes: duration,
    hasAvailability,
    slots,
  };
};

module.exports = {
  getMentors,
  getMentorById,
  updateProfile,
  getMyProfile,
  validateProfileCompleteness,
  completeOnboarding,
  getMyAvailability,
  addAvailability,
  updateAvailability,
  deleteAvailability,
  getAvailableSlots,
};
