const mentorRepo = require('./mentor.repository');
const AppError = require('../../utils/AppError');
const prisma = require('../../db/prisma');

const getMentors = async (filters, page, limit) => {
  return mentorRepo.getMentors(filters, page, limit);
};

const getMentorById = async (mentorId, currentUser = null) => {
  const mentor = await mentorRepo.getMentorById(mentorId);
  if (!mentor) {
    throw new AppError('Mentor profile not found', 404);
  }

  // Check if mentor is published
  // Allow mentors to access their own profile even if unpublished
  if (!mentor.isPublished) {
    // If current user is the mentor themselves, allow access
    if (currentUser && currentUser.id === mentor.userId) {
      return mentor;
    }
    // Otherwise, unpublished profiles are not publicly accessible
    throw new AppError('Mentor profile not found', 404);
  }

  return mentor;
};

const updateProfile = async (userId, data) => {
  // Check if profile exists
  const existing = await mentorRepo.getMentorByUserId(userId);
  if (!existing) {
    throw new AppError('Mentor profile not found', 404);
  }

  // Do not allow frontend to directly set isPublished
  // Publication is determined by backend validation
  if (data.isPublished !== undefined) {
    delete data.isPublished;
  }

  // If mentor is currently published, validate that updates don't make profile invalid
  if (existing.isPublished) {
    const validationErrors = validatePublishedProfileUpdate(existing, data);
    if (validationErrors.length > 0) {
      throw new AppError(validationErrors.join('; '), 400);
    }
  }

  // Update profile
  return mentorRepo.updateMentorProfile(userId, data);
};

const getMyProfile = async (userId) => {
  const profile = await mentorRepo.getMentorByUserId(userId);
  return profile;
};

const validateProfileCompleteness = (profileData) => {
  const errors = [];

  // Trim and validate collegeName
  const collegeName = profileData.collegeName?.trim();
  if (!collegeName || collegeName.length < 2) {
    errors.push('College name must be at least 2 characters');
  }

  // Trim and validate branch
  const branch = profileData.branch?.trim();
  if (!branch || branch.length < 2) {
    errors.push('Branch must be at least 2 characters');
  }

  // Validate graduationYear
  const graduationYear = profileData.graduationYear;
  if (!graduationYear || graduationYear < 1900 || graduationYear > new Date().getFullYear() + 10) {
    errors.push('Invalid graduation year');
  }

  // Trim and validate headline
  const headline = profileData.headline?.trim();
  if (!headline || headline.length < 2) {
    errors.push('Headline must be at least 2 characters');
  }

  // Trim and validate bio
  const bio = profileData.bio?.trim();
  if (!bio || bio.length < 10) {
    errors.push('Bio must be at least 10 characters');
  }

  // Validate expertiseTags - at least one tag
  const expertiseTags = profileData.expertiseTags;
  if (!expertiseTags || !Array.isArray(expertiseTags) || expertiseTags.length === 0) {
    errors.push('At least one expertise tag is required');
  } else {
    // Check for non-empty tags
    const hasValidTag = expertiseTags.some(tag => tag && tag.trim().length > 0);
    if (!hasValidTag) {
      errors.push('At least one valid expertise tag is required');
    }
  }

  // Validate hourlyRate - must be a positive number
  const hourlyRate = profileData.hourlyRate;
  if (!hourlyRate || isNaN(hourlyRate) || hourlyRate <= 0) {
    errors.push('Hourly rate must be a positive number');
  }

  return errors;
};

const validatePublishedProfileUpdate = (existing, newData) => {
  const errors = [];

  // Check if updating bio - must remain valid
  if (newData.bio !== undefined) {
    const bio = newData.bio?.trim();
    if (!bio || bio.length < 10) {
      errors.push('Bio must be at least 10 characters');
    }
  }

  // Check if updating headline - must remain valid
  if (newData.headline !== undefined) {
    const headline = newData.headline?.trim();
    if (!headline || headline.length < 2) {
      errors.push('Headline must be at least 2 characters');
    }
  }

  // Check if updating expertiseTags - must remain valid
  if (newData.expertiseTags !== undefined) {
    const expertiseTags = newData.expertiseTags;
    if (!expertiseTags || !Array.isArray(expertiseTags) || expertiseTags.length === 0) {
      errors.push('At least one expertise tag is required');
    } else {
      const hasValidTag = expertiseTags.some(tag => tag && tag.trim().length > 0);
      if (!hasValidTag) {
        errors.push('At least one valid expertise tag is required');
      }
    }
  }

  // Check if updating hourlyRate - must remain valid
  if (newData.hourlyRate !== undefined) {
    const hourlyRate = newData.hourlyRate;
    if (!hourlyRate || isNaN(hourlyRate) || hourlyRate <= 0) {
      errors.push('Hourly rate must be a positive number');
    }
  }

  return errors;
};

const completeOnboarding = async (userId, profileData) => {
  // Check if profile exists
  const existing = await mentorRepo.getMentorByUserId(userId);
  if (!existing) {
    throw new AppError('Mentor profile not found', 404);
  }

  // Validate profile completeness
  const validationErrors = validateProfileCompleteness(profileData);
  if (validationErrors.length > 0) {
    throw new AppError(validationErrors.join('; '), 400);
  }

  // Update profile with validated data
  const updateData = {
    collegeName: profileData.collegeName?.trim(),
    branch: profileData.branch?.trim(),
    graduationYear: profileData.graduationYear,
    headline: profileData.headline?.trim(),
    bio: profileData.bio?.trim(),
    expertiseTags: profileData.expertiseTags,
    hourlyRate: parseInt(profileData.hourlyRate),
    isAvailable: profileData.isAvailable === true,
    isPublished: true, // Backend sets this after validation
  };

  return mentorRepo.updateMentorProfile(userId, updateData);
};

const getMyAvailability = async (userId) => {
  const mentor = await mentorRepo.getMentorByUserId(userId);
  if (!mentor) {
    throw new AppError('Mentor profile not found', 404);
  }
  return prisma.mentorAvailability.findMany({
    where: { mentorProfileId: mentor.id },
    orderBy: [
      { dayOfWeek: 'asc' },
      { startTime: 'asc' }
    ]
  });
};

const checkAvailabilityOverlap = async (mentorProfileId, dayOfWeek, startTime, endTime, excludeId = null) => {
  const existing = await prisma.mentorAvailability.findMany({
    where: {
      mentorProfileId,
      dayOfWeek,
      id: excludeId ? { not: excludeId } : undefined
    }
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

    // Overlap condition: newStart < existEnd && newEnd > existStart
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

  return prisma.mentorAvailability.create({
    data: {
      mentorProfileId: mentor.id,
      dayOfWeek,
      startTime,
      endTime
    }
  });
};

const updateAvailability = async (userId, availabilityId, data) => {
  const mentor = await mentorRepo.getMentorByUserId(userId);
  if (!mentor) {
    throw new AppError('Mentor profile not found', 404);
  }

  const record = await prisma.mentorAvailability.findUnique({
    where: { id: availabilityId }
  });
  if (!record || record.mentorProfileId !== mentor.id) {
    throw new AppError('Availability window not found or unauthorized', 404);
  }

  const { dayOfWeek, startTime, endTime } = data;

  const overlap = await checkAvailabilityOverlap(mentor.id, dayOfWeek, startTime, endTime, availabilityId);
  if (overlap) {
    throw new AppError('Availability window overlaps with an existing schedule on this day', 400);
  }

  return prisma.mentorAvailability.update({
    where: { id: availabilityId },
    data: {
      dayOfWeek,
      startTime,
      endTime
    }
  });
};

const deleteAvailability = async (userId, availabilityId) => {
  const mentor = await mentorRepo.getMentorByUserId(userId);
  if (!mentor) {
    throw new AppError('Mentor profile not found', 404);
  }

  const record = await prisma.mentorAvailability.findUnique({
    where: { id: availabilityId }
  });
  if (!record || record.mentorProfileId !== mentor.id) {
    throw new AppError('Availability window not found or unauthorized', 404);
  }

  return prisma.mentorAvailability.delete({
    where: { id: availabilityId }
  });
};

const getAvailableSlots = async (mentorId, dateStr, durationMinutes) => {
  if (!dateStr || !durationMinutes) {
    throw new AppError('Date and duration parameters are required', 400);
  }

  const mentor = await mentorRepo.getMentorById(mentorId);
  if (!mentor) {
    throw new AppError('Mentor profile not found', 404);
  }

  const duration = parseInt(durationMinutes);
  if (![30, 60, 90].includes(duration)) {
    throw new AppError('Duration must be 30, 60, or 90 minutes', 400);
  }

  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateRegex.test(dateStr)) {
    throw new AppError('Invalid date format (must be YYYY-MM-DD)', 400);
  }

  const [year, month, day] = dateStr.split('-').map(Number);
  const localDate = new Date(year, month - 1, day);
  const dayOfWeek = localDate.getDay();

  // Check availability configured for this mentor
  const totalAvailabilityCount = await prisma.mentorAvailability.count({
    where: { mentorProfileId: mentorId }
  });
  const hasAvailability = totalAvailabilityCount > 0;

  if (!mentor.isAvailable) {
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
      dayOfWeek
    },
    orderBy: { startTime: 'asc' }
  });

  if (windows.length === 0) {
    return {
      date: dateStr,
      durationMinutes: duration,
      hasAvailability,
      slots: [],
    };
  }

  // Load existing conflicting sessions for this day
  const startOfDay = new Date(year, month - 1, day, 0, 0, 0, 0);
  const endOfDay = new Date(year, month - 1, day, 23, 59, 59, 999);

  const existingSessions = await prisma.session.findMany({
    where: {
      mentorProfileId: mentorId,
      status: { in: ['PENDING', 'SCHEDULED'] },
      scheduledAt: {
        gte: startOfDay,
        lte: endOfDay
      }
    }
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

  const now = new Date();
  const isToday = now.toDateString() === localDate.toDateString();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  for (const win of windows) {
    const winStart = timeToMinutes(win.startTime);
    const winEnd = timeToMinutes(win.endTime);

    // Grid interval is 30 minutes
    for (let slotStart = winStart; slotStart + duration <= winEnd; slotStart += 30) {
      const slotEnd = slotStart + duration;

      // Filter out past slots
      if (isToday && slotStart <= currentMinutes) {
        continue;
      }

      // Check overlap with existing sessions
      const overlaps = existingSessions.some(sess => {
        const sessStart = sess.scheduledAt.getHours() * 60 + sess.scheduledAt.getMinutes();
        const sessEnd = sessStart + sess.durationMinutes;
        return slotStart < sessEnd && slotEnd > sessStart;
      });

      if (!overlaps) {
        slots.push({
          startTime: minutesToTime(slotStart),
          endTime: minutesToTime(slotEnd),
          durationMinutes: duration
        });
      }
    }
  }

  return {
    date: dateStr,
    durationMinutes: duration,
    hasAvailability,
    slots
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
