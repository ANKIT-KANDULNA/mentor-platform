const sessionRepo = require('./session.repository');
const mentorRepo = require('../mentor/mentor.repository');
const notificationService = require('../notification/notification.service');
const prisma = require('../../db/prisma');
const AppError = require('../../utils/AppError');
const { deleteCache } = require('../../redis/cache');
const { CACHE_KEYS } = require('../../constants/cacheKeys');
const { getZonedDateParts, getZonedDayBoundsUtc } = require('../../utils/timezone');

const createSession = async (currentUser, sessionData) => {
  const { title, description, type, scheduledAt, maxParticipants, mentorProfileId, durationMinutes } = sessionData;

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

  if (!mentorUser.isActive || mentorUser.deletedAt) {
    throw new AppError('Mentor account is not active', 403);
  }

  if (!mentorProfile.isPublished) {
    throw new AppError('Mentor profile is not published', 403);
  }

  if (!mentorProfile.isAvailable) {
    throw new AppError('Mentor is currently not accepting bookings', 403);
  }

  if (mentorProfile.userId === currentUser.id) {
    throw new AppError('Cannot book a session with yourself', 400);
  }

  const scheduledDate = new Date(scheduledAt);
  if (Number.isNaN(scheduledDate.getTime())) {
    throw new AppError('Invalid scheduled date', 400);
  }

  const now = new Date();
  if (scheduledDate <= now) {
    throw new AppError('Session must be scheduled in the future', 400);
  }

  const duration = Number.parseInt(durationMinutes, 10);
  if (![30, 60, 90].includes(duration)) {
    throw new AppError('Duration must be 30, 60, or 90 minutes', 400);
  }

  const resolvedMaxParticipants =
    type === 'ONE_TO_ONE' ? 2 : Math.max(2, Number.parseInt(maxParticipants, 10) || 10);
  const sessionDurationMs = duration * 60 * 1000;
  const scheduledParts = getZonedDateParts(scheduledDate);
  const { startOfDay, endOfDay } = getZonedDayBoundsUtc(scheduledParts.dateStr);

  const { session, notification } = await prisma.$transaction(async (tx) => {
    // 1. Lock mentor profile and student user rows to serialize concurrent bookings for both parties
    await tx.$queryRaw`SELECT 1 FROM "MentorProfile" WHERE id = ${mentorProfileId} FOR UPDATE`;
    await tx.$queryRaw`SELECT 1 FROM "User" WHERE id = ${currentUser.id} FOR UPDATE`;

    const mProfile = await tx.mentorProfile.findUnique({
      where: { id: mentorProfileId },
      include: { user: { select: { isActive: true, deletedAt: true } } },
    });
    if (!mProfile || !mProfile.user?.isActive || mProfile.user?.deletedAt) {
      throw new AppError('Mentor account is not active', 403);
    }
    if (!mProfile.isAvailable) {
      throw new AppError('Mentor is currently not accepting bookings', 403);
    }
    if (!mProfile.isPublished) {
      throw new AppError('Mentor profile is not published', 403);
    }

    // 2. Validate against mentor availability in configured scheduling timezone
    const windows = await tx.mentorAvailability.findMany({
      where: {
        mentorProfileId,
        dayOfWeek: scheduledParts.weekday,
      },
    });

    const timeToMinutes = (t) => {
      const [h, m] = t.split(':').map(Number);
      return h * 60 + m;
    };

    const reqStartMins = scheduledParts.minutesOfDay;
    const reqEndMins = reqStartMins + duration;

    const fitsAvailability = windows.some((win) => {
      const winStart = timeToMinutes(win.startTime);
      const winEnd = timeToMinutes(win.endTime);
      return reqStartMins >= winStart && reqEndMins <= winEnd;
    });

    if (!fitsAvailability) {
      throw new AppError('Requested time is outside mentor availability', 400);
    }

    // 3. Check mentor conflicts
    const mentorSessions = await tx.session.findMany({
      where: {
        mentorProfileId,
        status: { in: ['PENDING', 'SCHEDULED', 'LIVE'] },
        scheduledAt: {
          gte: new Date(startOfDay.getTime() - 4 * 60 * 60 * 1000),
          lte: new Date(endOfDay.getTime() + 4 * 60 * 60 * 1000),
        },
      },
    });

    const reqStartMs = scheduledDate.getTime();
    const reqEndMs = reqStartMs + sessionDurationMs;

    const hasMentorConflict = mentorSessions.some((s) => {
      const sessStartMs = new Date(s.scheduledAt).getTime();
      const sessEndMs = sessStartMs + (s.durationMinutes || 60) * 60 * 1000;
      return sessStartMs < reqEndMs && sessEndMs > reqStartMs;
    });

    if (hasMentorConflict) {
      throw new AppError('Mentor already has a session during this time', 409);
    }

    // 4. Check student conflicts
    const studentSessions = await tx.session.findMany({
      where: {
        OR: [
          { creatorId: currentUser.id },
          { participants: { some: { userId: currentUser.id, leftAt: null } } },
        ],
        status: { in: ['PENDING', 'SCHEDULED', 'LIVE'] },
        scheduledAt: {
          gte: new Date(startOfDay.getTime() - 4 * 60 * 60 * 1000),
          lte: new Date(endOfDay.getTime() + 4 * 60 * 60 * 1000),
        },
      },
    });

    const hasStudentConflict = studentSessions.some((s) => {
      const sessStartMs = new Date(s.scheduledAt).getTime();
      const sessEndMs = sessStartMs + (s.durationMinutes || 60) * 60 * 1000;
      return sessStartMs < reqEndMs && sessEndMs > reqStartMs;
    });

    if (hasStudentConflict) {
      throw new AppError('You already have a session during this time', 409);
    }

    const created = await tx.session.create({
      data: {
        title,
        description,
        type,
        scheduledAt: scheduledDate,
        durationMinutes: duration,
        maxParticipants: resolvedMaxParticipants,
        creatorId: currentUser.id,
        mentorProfileId,
        status: 'PENDING',
      },
      include: {
        creator: { select: { id: true, fullName: true, email: true } },
        mentorProfile: { include: { user: { select: { fullName: true } } } },
      },
    });

    const notif = await notificationService.createNotification({
      userId: mentorUser.id,
      type: 'SESSION_BOOKED',
      title: 'New Booking Request',
      body: `${created.creator.fullName} wants to book a session with you`,
      data: { sessionId: created.id },
      tx,
      deferEmit: true,
    });

    return { session: created, notification: notif };
  });

  // Emit socket notification only after DB commit
  notificationService.emitNotification(notification);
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

  const isCreator = session.creatorId === currentUser.id;
  const isMentor = currentUser.role === 'MENTOR' && session.mentorProfile?.userId === currentUser.id;
  const isParticipant = session.participants?.some((p) => p.userId === currentUser.id && !p.leftAt);

  if (!isCreator && !isMentor && !isParticipant) {
    throw new AppError('You do not have access to this session', 403);
  }

  return session;
};

const joinSession = async (sessionId, currentUser) => {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Session" WHERE id = ${sessionId} FOR UPDATE`;

    const session = await tx.session.findUnique({
      where: { id: sessionId },
      include: {
        mentorProfile: { select: { userId: true } },
        participants: true,
      },
    });

    if (!session) {
      throw new AppError('Session not found', 404);
    }

    const check = isSessionJoinable(session, Date.now());
    if (!check.joinable) {
      throw new AppError(check.reason, 400);
    }

    const isCreator = session.creatorId === currentUser.id;
    const isMentor = currentUser.role === 'MENTOR' && session.mentorProfile?.userId === currentUser.id;
    const isOneToManyStudent = session.type === 'ONE_TO_MANY' && currentUser.role === 'STUDENT';

    if (!isCreator && !isMentor && !isOneToManyStudent) {
      throw new AppError('You are not authorized to join this session', 403);
    }

    const alreadyJoined = session.participants.some((p) => p.userId === currentUser.id && !p.leftAt);
    if (alreadyJoined) {
      throw new AppError('You have already joined this session', 400);
    }

    const effectiveCapacity =
      session.type === 'ONE_TO_ONE' ? Math.max(session.maxParticipants, 2) : session.maxParticipants;
    const activeParticipantsCount = session.participants.filter((p) => !p.leftAt).length;

    if (activeParticipantsCount >= effectiveCapacity) {
      throw new AppError('Session is already full', 400);
    }

    return sessionRepo.addParticipant(sessionId, currentUser.id, tx);
  });
};

const leaveSession = async (sessionId, currentUser) => {
  const session = await sessionRepo.getSessionById(sessionId);
  if (!session) {
    throw new AppError('Session not found', 404);
  }

  const participant = session.participants.find((p) => p.userId === currentUser.id && !p.leftAt);
  if (!participant) {
    throw new AppError('You are not an active participant in this session', 400);
  }

  return sessionRepo.removeParticipant(participant.id);
};

const VALID_TRANSITIONS = {
  PENDING: ['SCHEDULED', 'CANCELLED'],
  SCHEDULED: ['LIVE', 'CANCELLED'],
  LIVE: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

const updateSessionStatus = async (sessionId, currentUser, status) => {
  const { updated, notification } = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Session" WHERE id = ${sessionId} FOR UPDATE`;

    const session = await tx.session.findUnique({
      where: { id: sessionId },
      include: {
        creator: { select: { id: true, fullName: true, email: true } },
        mentorProfile: { include: { user: { select: { id: true, fullName: true, email: true } } } },
      },
    });

    if (!session) throw new AppError('Session not found', 404);

    const allowedTransitions = VALID_TRANSITIONS[session.status] || [];
    if (!allowedTransitions.includes(status)) {
      throw new AppError(`Cannot transition session from ${session.status} to ${status}`, 400);
    }

    const isMentor = currentUser.role === 'MENTOR' && session.mentorProfile?.userId === currentUser.id;
    const isCreator = session.creatorId === currentUser.id;
    const isSystem = currentUser.role === 'SYSTEM';

    if (status === 'SCHEDULED' && session.status === 'PENDING') {
      if (!isMentor && !isSystem) throw new AppError('Only the mentor can approve a pending session', 403);
    } else if (status === 'LIVE' || status === 'COMPLETED') {
      if (!isMentor && !isSystem) {
        throw new AppError('Only the mentor can start or complete this session', 403);
      }
    } else if (status === 'CANCELLED') {
      if (!isMentor && !isCreator && !isSystem) {
        throw new AppError('Unauthorized to cancel this session', 403);
      }
    } else if (!isMentor && !isCreator && !isSystem) {
      throw new AppError('Unauthorized to update this session', 403);
    }

    const updateData = { status };
    if (status === 'LIVE' && session.status === 'SCHEDULED') {
      updateData.startedAt = new Date();
    }
    if ((status === 'COMPLETED' || status === 'CANCELLED') && session.status === 'LIVE') {
      updateData.endedAt = new Date();
    }

    const updatedSession = await tx.session.update({
      where: { id: sessionId },
      data: updateData,
      include: {
        creator: { select: { id: true, fullName: true } },
        mentorProfile: { include: { user: { select: { id: true, fullName: true } } } },
      },
    });

    if (status === 'COMPLETED' && session.status === 'LIVE') {
      await tx.mentorProfile.update({
        where: { id: session.mentorProfileId },
        data: { totalSessions: { increment: 1 } },
      });
    }

    let notif = null;
    if (status === 'SCHEDULED' && session.status === 'PENDING') {
      notif = await notificationService.createNotification({
        userId: session.creatorId,
        type: 'SESSION_BOOKED',
        title: 'Booking Accepted',
        body: `Your session with ${session.mentorProfile?.user?.fullName || 'your mentor'} has been scheduled`,
        data: { sessionId: session.id },
        tx,
        deferEmit: true,
      });
    } else if (status === 'CANCELLED') {
      const notifyUserId = isMentor ? session.creatorId : session.mentorProfile?.userId;
      if (notifyUserId) {
        notif = await notificationService.createNotification({
          userId: notifyUserId,
          type: 'SESSION_BOOKED',
          title: 'Session Cancelled',
          body: 'A session has been cancelled',
          data: { sessionId: session.id },
          tx,
          deferEmit: true,
        });
      }
    }

    return { updated: updatedSession, notification: notif };
  });

  if (notification) {
    notificationService.emitNotification(notification);
  }
  if (status === 'COMPLETED') {
    await deleteCache(CACHE_KEYS.PLATFORM_STATS);
  }

  return updated;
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
