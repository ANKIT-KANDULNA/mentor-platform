const SOCKET_EVENTS = require('../../constants/events');
const prisma = require('../../db/prisma');
const sessionService = require('../../modules/session/session.service');

const setupSessionSocket = (io, socket) => {
  const userId = socket.data.user.id;
  const joinedSessions = new Set();

  socket.on(SOCKET_EVENTS.JOIN_SESSION, async (payload, callback) => {
    const { sessionId } = payload || {};
    if (!sessionId) {
      return callback?.({ success: false, error: 'Session ID is required' });
    }
    try {
      const session = await prisma.session.findUnique({
        where: { id: sessionId },
        include: {
          mentorProfile: { select: { userId: true } },
          participants: { select: { userId: true, leftAt: true } },
        },
      });

      if (!session) {
        return callback?.({ success: false, error: 'Session not found' });
      }

      const joinCheck = sessionService.isSessionJoinable(session, Date.now());
      if (!joinCheck.joinable) {
        return callback?.({ success: false, error: joinCheck.reason });
      }

      const isCreator = session.creatorId === userId;
      const isMentor = session.mentorProfile?.userId === userId;
      const isParticipant = session.participants?.some((p) => p.userId === userId && !p.leftAt);

      if (!isCreator && !isMentor && !isParticipant) {
        return callback?.({ success: false, error: 'Access denied' });
      }

      socket.join(`session:${sessionId}`);
      joinedSessions.add(sessionId);

      socket.to(`session:${sessionId}`).emit('participant-joined', { userId });
      callback?.({ success: true });
    } catch (err) {
      console.error('[Socket Join Session] Error:', err.message);
      callback?.({ success: false, error: 'Internal server error' });
    }
  });

  socket.on(SOCKET_EVENTS.LEAVE_SESSION, (payload) => {
    const { sessionId } = payload || {};
    if (!sessionId) return;
    if (joinedSessions.has(sessionId)) {
      joinedSessions.delete(sessionId);
      socket.leave(`session:${sessionId}`);
      socket.to(`session:${sessionId}`).emit('participant-left', { userId });
    }
  });

  socket.on(SOCKET_EVENTS.SESSION_STARTED, async (payload) => {
    const { sessionId } = payload || {};
    if (!sessionId) return;
    try {
      const session = await prisma.session.findUnique({
        where: { id: sessionId },
        include: {
          mentorProfile: { select: { userId: true } },
        },
      });
      if (session && session.mentorProfile?.userId === userId) {
        io.to(`session:${sessionId}`).emit(SOCKET_EVENTS.SESSION_STARTED, { sessionId });
      }
    } catch (err) {
      console.error('[Socket Session Started] Error:', err.message);
    }
  });

  socket.on(SOCKET_EVENTS.DISCONNECT, () => {
    for (const sessionId of joinedSessions) {
      socket.to(`session:${sessionId}`).emit('participant-left', { userId });
    }
    joinedSessions.clear();
  });
};

module.exports = { setupSessionSocket };
