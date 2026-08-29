const SOCKET_EVENTS = require('../../constants/events');
const prisma = require('../../db/prisma');

/**
 * Sets up WebSocket event listeners for real-time mentorship session rooms.
 */
const setupSessionSocket = (io, socket) => {
  const userId = socket.data.user.id;

  // Join a specific session's live event room
  socket.on(SOCKET_EVENTS.JOIN_SESSION, async ({ sessionId }, callback) => {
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
        console.log(`[Socket Session] Session not found: ${sessionId}`);
        return callback?.({ success: false, error: 'Session not found' });
      }

      const isCreator = session.creatorId === userId;
      const isMentor = session.mentorProfile?.userId === userId;
      const isParticipant = session.participants?.some(p => p.userId === userId && !p.leftAt);

      if (!isCreator && !isMentor && !isParticipant) {
        console.log(`[Socket Session] User ${userId} unauthorized for session ${sessionId}`);
        return callback?.({ success: false, error: 'Access denied' });
      }

      socket.join(`session:${sessionId}`);
      console.log(`User ${userId} joined session room: ${sessionId}`);
      
      // Broadcast join event to other participants
      socket.to(`session:${sessionId}`).emit('participant-joined', { userId });
      callback?.({ success: true });
    } catch (err) {
      console.error('[Socket Join Session] Error:', err.message);
      callback?.({ success: false, error: 'Internal server error' });
    }
  });

  // Leave a specific session's room
  socket.on(SOCKET_EVENTS.LEAVE_SESSION, ({ sessionId }) => {
    if (!sessionId) return;
    socket.leave(`session:${sessionId}`);
    console.log(`User ${userId} left session room: ${sessionId}`);
    
    // Broadcast leave event to other participants
    socket.to(`session:${sessionId}`).emit('participant-left', { userId });
  });

  // Signal that session has started (triggered by mentor)
  socket.on(SOCKET_EVENTS.SESSION_STARTED, async ({ sessionId }) => {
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
};

module.exports = { setupSessionSocket };
