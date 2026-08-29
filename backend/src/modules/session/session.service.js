const sessionRepo = require('./session.repository');
const mentorRepo = require('../mentor/mentor.repository');
const notificationService = require('../notification/notification.service');
const prisma = require('../../db/prisma');
const AppError = require('../../utils/AppError');

const createSession = async (currentUser, sessionData) => {
  const { title, description, type, scheduledAt, maxParticipants, mentorProfileId, durationMinutes } = sessionData;

  // Only STUDENT role can create mentor booking requests
  if (currentUser.role !== 'STUDENT') {
    throw new AppError('Only students can book mentor sessions', 403);
  }

  const mentorProfile = await mentorRepo.getMentorById(mentorProfileId);
  if (!mentorProfile) throw new AppError('Mentor profile not found', 404);

  const mentorUser = await prisma.user.findUnique({
    where: { id: mentorProfile.userId },
  });

  if (!mentorUser || mentorUser.role !== 'MENTOR') {
    throw new AppError('Invalid mentor profile', 400);
  }

  if (!mentorUser.isActive) {
    throw new AppError('Mentor account is not active', 403);
  }

  if (!mentorProfile.isPublished) {
    throw new AppError('Mentor profile is not published', 403);
  }

  // Validate mentor is available
  if (!mentorProfile.isAvailable) {
    throw new AppError('Mentor is currently not accepting bookings', 403);
  }

  // Prevent self-booking
  if (mentorProfile.userId === currentUser.id) {
    throw new AppError('Cannot book a session with yourself', 400);
  }

  // Validate scheduled time is in the future
  const scheduledDate = new Date(scheduledAt);
  const now = new Date();
  if (scheduledDate <= now) {
    throw new AppError('Session must be scheduled in the future', 400);
  }

  const duration = parseInt(durationMinutes);
  if (![30, 60, 90].includes(duration)) {
    throw new AppError('Duration must be 30, 60, or 90 minutes', 400);
  }

  const sessionDurationMs = duration * 60 * 1000;

  const session = await prisma.$transaction(async (tx) => {
    // 1. Lock the mentor profile row to serialize bookings
    await tx.$executeRawUnsafe(`SELECT 1 FROM "MentorProfile" WHERE id = $1 FOR UPDATE`, mentorProfileId);

    // Re-verify mentor profile under transaction
    const mProfile = await tx.mentorProfile.findUnique({
      where: { id: mentorProfileId }
    });
    if (!mProfile) throw new AppError('Mentor profile not found', 404);
    if (!mProfile.isAvailable) {
      throw new AppError('Mentor is currently not accepting bookings', 403);
    }
    if (!mProfile.isPublished) {
      throw new AppError('Mentor profile is not published', 403);
    }

    // 2. Validate that the requested interval fits entirely within defined availability windows
    const dayOfWeek = scheduledDate.getDay();
    const windows = await tx.mentorAvailability.findMany({
      where: {
        mentorProfileId,
        dayOfWeek
      }
    });

    const timeToMinutes = (t) => {
      const [h, m] = t.split(':').map(Number);
      return h * 60 + m;
    };

    const reqStartMins = scheduledDate.getHours() * 60 + scheduledDate.getMinutes();
    const reqEndMins = reqStartMins + duration;

    // Check if there is an availability window that fully covers the request
    const fitsAvailability = windows.some((win) => {
      const winStart = timeToMinutes(win.startTime);
      const winEnd = timeToMinutes(win.endTime);
      return reqStartMins >= winStart && reqEndMins <= winEnd;
    });

    if (!fitsAvailability) {
      throw new AppError('Requested time is outside mentor availability', 400);
    }

    // 3. Check for overlaps for the mentor on the same day
    const startOfDay = new Date(scheduledDate.getFullYear(), scheduledDate.getMonth(), scheduledDate.getDate(), 0, 0, 0, 0);
    const endOfDay = new Date(scheduledDate.getFullYear(), scheduledDate.getMonth(), scheduledDate.getDate(), 23, 59, 59, 999);

    const mentorSessions = await tx.session.findMany({
      where: {
        mentorProfileId,
        status: { in: ['PENDING', 'SCHEDULED', 'LIVE'] },
        scheduledAt: {
          gte: new Date(startOfDay.getTime() - 4 * 60 * 60 * 1000),
          lte: new Date(endOfDay.getTime() + 4 * 60 * 60 * 1000)
        }
      }
    });

    const reqStartMs = scheduledDate.getTime();
    const reqEndMs = reqStartMs + sessionDurationMs;

    const hasMentorConflict = mentorSessions.some(session => {
      const sessStartMs = new Date(session.scheduledAt).getTime();
      const sessEndMs = sessStartMs + session.durationMinutes * 60 * 1000;
      return sessStartMs < reqEndMs && sessEndMs > reqStartMs;
    });

    if (hasMentorConflict) {
      throw new AppError('Mentor already has a session during this time', 409);
    }

    // 4. Check for overlaps for the student on the same day
    const studentSessions = await tx.session.findMany({
      where: {
        OR: [
          { creatorId: currentUser.id },
          { participants: { some: { userId: currentUser.id, leftAt: null } } }
        ],
        status: { in: ['PENDING', 'SCHEDULED', 'LIVE'] },
        scheduledAt: {
          gte: new Date(startOfDay.getTime() - 4 * 60 * 60 * 1000),
          lte: new Date(endOfDay.getTime() + 4 * 60 * 60 * 1000)
        }
      }
    });

    const hasStudentConflict = studentSessions.some(session => {
      const sessStartMs = new Date(session.scheduledAt).getTime();
      const sessEndMs = sessStartMs + session.durationMinutes * 60 * 1000;
      return sessStartMs < reqEndMs && sessEndMs > reqStartMs;
    });

    if (hasStudentConflict) {
      throw new AppError('You already have a session during this time', 409);
    }

    // 5. Create the session
    const created = await tx.session.create({
      data: {
        title,
        description,
        type,
        scheduledAt: scheduledDate,
        durationMinutes: duration,
        maxParticipants: maxParticipants ? parseInt(maxParticipants) : 1,
        creatorId: currentUser.id,
        mentorProfileId,
        status: 'PENDING',
      },
      include: {
        creator: { select: { id: true, fullName: true, email: true } },
        mentorProfile: { include: { user: { select: { fullName: true } } } },
      }
    });

    return created;
  });

  // Notify mentor about new booking request
  await notificationService.createNotification({
    userId: mentorUser.id,
    type: 'SESSION_BOOKED',
    title: 'New Booking Request',
    body: `${session.creator.fullName} wants to book a session with you`,
    data: { sessionId: session.id },
  });

  return session;
};

const getSessions = async (currentUser, filters, page, limit) => {
  return sessionRepo.getSessions(currentUser.id, currentUser.role, filters, page, limit);
};

const getSessionById = async (sessionId, currentUser) => {
  const session = await sessionRepo.getSessionById(sessionId);
  if (!session) {
    throw new AppError('Session not found', 404);
  }

  // Verify user has access to this session
  const isCreator = session.creatorId === currentUser.id;
  const isMentor = currentUser.role === 'MENTOR' && session.mentorProfile?.userId === currentUser.id;
  const isParticipant = session.participants?.some(p => p.userId === currentUser.id && !p.leftAt);

  if (!isCreator && !isMentor && !isParticipant) {
    throw new AppError('You do not have access to this session', 403);
  }

  return session;
};

const joinSession = async (sessionId, currentUser) => {
  const session = await sessionRepo.getSessionById(sessionId);
  if (!session) {
    throw new AppError('Session not found', 404);
  }

  const check = isSessionJoinable(session, Date.now());
  if (!check.joinable) {
    throw new AppError(check.reason, 400);
  }

  // Verify user has access to join this session
  const isCreator = session.creatorId === currentUser.id;
  const isMentor = currentUser.role === 'MENTOR' && session.mentorProfile?.userId === currentUser.id;
  
  if (!isCreator && !isMentor) {
    throw new AppError('You are not authorized to join this session', 403);
  }

  // Check if session is full
  const activeParticipantsCount = session.participants.filter(p => !p.leftAt).length;
  if (activeParticipantsCount >= session.maxParticipants) {
    throw new AppError('Session is already full', 400);
  }

  // Check if already joined
  const alreadyJoined = session.participants.some(p => p.userId === currentUser.id && !p.leftAt);
  if (alreadyJoined) {
    throw new AppError('You have already joined this session', 400);
  }

  return sessionRepo.addParticipant(sessionId, currentUser.id);
};

const leaveSession = async (sessionId, currentUser) => {
  const session = await sessionRepo.getSessionById(sessionId);
  if (!session) {
    throw new AppError('Session not found', 404);
  }

  const participant = session.participants.find(p => p.userId === currentUser.id && !p.leftAt);
  if (!participant) {
    throw new AppError('You are not an active participant in this session', 400);
  }

  return sessionRepo.removeParticipant(participant.id);
};

// Valid state transitions
const VALID_TRANSITIONS = {
  PENDING: ['SCHEDULED', 'CANCELLED'],
  SCHEDULED: ['LIVE', 'CANCELLED'],
  LIVE: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

const updateSessionStatus = async (sessionId, currentUser, status) => {
  return prisma.$transaction(async (tx) => {
    // Look up the session details inside transaction
    const session = await tx.session.findUnique({
      where: { id: sessionId },
      include: {
        creator: { select: { id: true, fullName: true, email: true } },
        mentorProfile: { include: { user: { select: { id: true, fullName: true, email: true } } } },
      },
    });

    if (!session) throw new AppError('Session not found', 404);

    // Validate state transition
    const allowedTransitions = VALID_TRANSITIONS[session.status] || [];
    if (!allowedTransitions.includes(status)) {
      throw new AppError(`Cannot transition session from ${session.status} to ${status}`, 400);
    }

    // Only the mentor of the session, creator, or SYSTEM can update status
    const isMentor = currentUser.role === 'MENTOR' && session.mentorProfile?.userId === currentUser.id;
    const isCreator = session.creatorId === currentUser.id;
    const isSystem = currentUser.role === 'SYSTEM';

    if (status === 'SCHEDULED' && session.status === 'PENDING') {
      if (!isMentor && !isSystem) throw new AppError('Only the mentor can approve a pending session', 403);
    } else if (status === 'CANCELLED' && session.status === 'PENDING') {
      if (!isMentor && !isCreator && !isSystem) throw new AppError('Unauthorized to decline this session', 403);
    } else {
      if (!isMentor && !isCreator && !isSystem) throw new AppError('Unauthorized to update this session', 403);
    }

    // Prepare update data with timestamps
    const updateData = { status };
    
    // Set startedAt when transitioning to LIVE
    if (status === 'LIVE' && session.status === 'SCHEDULED') {
      updateData.startedAt = new Date();
    }
    
    // Set endedAt when transitioning to COMPLETED or CANCELLED from LIVE
    if ((status === 'COMPLETED' || status === 'CANCELLED') && session.status === 'LIVE') {
      updateData.endedAt = new Date();
    }

    // Update mentor statistics when session is completed (and status is LIVE)
    if (status === 'COMPLETED' && session.status === 'LIVE') {
      await tx.mentorProfile.update({
        where: { id: session.mentorProfileId },
        data: {
          totalSessions: { increment: 1 },
        },
      });
    }

    // Create notifications based on status changes
    if (status === 'SCHEDULED' && session.status === 'PENDING') {
      // Notify student that booking was accepted
      await notificationService.createNotification({
        userId: session.creatorId,
        type: 'SESSION_BOOKED',
        title: 'Booking Accepted',
        body: `Your session with ${session.mentorProfile?.user?.fullName || 'your mentor'} has been scheduled`,
        data: { sessionId: session.id },
      });
    } else if (status === 'CANCELLED') {
      // Notify the other party about cancellation
      const notifyUserId = isMentor ? session.creatorId : session.mentorProfile?.userId;
      if (notifyUserId) {
        await notificationService.createNotification({
          userId: notifyUserId,
          type: 'SESSION_BOOKED',
          title: 'Session Cancelled',
          body: `A session has been cancelled`,
          data: { sessionId: session.id },
        });
      }
    }

    return tx.session.update({
      where: { id: sessionId },
      data: updateData,
      include: {
        creator: { select: { id: true, fullName: true } },
        mentorProfile: { include: { user: { select: { fullName: true } } } },
      },
    });
  });
};

const isSessionJoinable = (session, nowMs) => {
  if (session.status !== 'SCHEDULED' && session.status !== 'LIVE') {
    return { joinable: false, reason: 'Cannot join a session that is not scheduled or live' };
  }
  const sessionStart = new Date(session.scheduledAt).getTime();
  const sessionEnd = sessionStart + (session.durationMinutes || 60) * 60 * 1000;

  if (nowMs < sessionStart) {
    return { joinable: false, reason: 'Session has not started yet' };
  }
  if (nowMs >= sessionEnd) {
    return { joinable: false, reason: 'Session has ended' };
  }
  return { joinable: true };
};

module.exports = {
  createSession,
  getSessions,
  getSessionById,
  joinSession,
  leaveSession,
  updateSessionStatus,
  isSessionJoinable,
};
