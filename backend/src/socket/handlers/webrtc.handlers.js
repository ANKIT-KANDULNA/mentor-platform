const prisma = require('../../db/prisma');
const sessionService = require('../../modules/session/session.service');
const { isUserOnline } = require('../../redis/presence');
const { redisClient } = require('../../redis/client');
const {
  getCallState,
  setCallState,
  tryAcquireActiveCall,
  tryAcceptCall,
  tryFinalizeCall,
  getUserActiveCallKey,
  untrackActiveCall,
  getActiveCallIds,
} = require('../../redis/call');
const { isValidSdp, sanitizeChatText, durationSec } = require('../webrtc.util');

const CALL_DISCONNECT_GRACE_MS = Number(process.env.CALL_DISCONNECT_GRACE_MS) || 15000;

const handleCallDatabaseFinalization = async (call, outcome) => {
  const endedAt = new Date();
  const startRef = call.connectedAt || call.answeredAt;
  const computedDuration = durationSec(startRef, endedAt);

  try {
    let dbStatus = 'ENDED';
    if (!call.answeredAt || outcome === 'MISSED') {
      dbStatus = 'MISSED';
    } else if (outcome === 'LOST' && !call.connectedAt) {
      dbStatus = 'FAILED';
    }

    await prisma.callLog.updateMany({
      where: { callId: call.callId },
      data: {
        status: dbStatus,
        endedAt,
        durationSec: computedDuration,
      },
    });
  } catch (err) {
    console.error('[CallLog DB Finalize] Error:', err.message);
  }
};

const setupWebRTCSocket = async (io, socket) => {
  const userId = socket.data.user.id;
  socket.join(`user:${userId}`);

  // Check if user reconnected within disconnect grace window
  try {
    const activeCallId = await redisClient.get(getUserActiveCallKey(userId));
    if (activeCallId) {
      const call = await getCallState(activeCallId);
      if (call && !call.finalized && call.disconnectedUserId === userId) {
        const disconnectedAt = call.disconnectedAt ? new Date(call.disconnectedAt) : null;
        const createdAt = call.createdAt ? new Date(call.createdAt) : null;
        const now = new Date();

        if (
          (disconnectedAt && now - disconnectedAt > CALL_DISCONNECT_GRACE_MS) ||
          (createdAt && now - createdAt > 3600000)
        ) {
          const finalized = await tryFinalizeCall(activeCallId, 'LOST');
          if (finalized && finalized.status === 'FINALIZED') {
            await handleCallDatabaseFinalization(finalized.call, 'LOST');
          }
        } else {
          const isCaller = call.callerId === userId;
          if (isCaller) {
            call.callerSocketId = socket.id;
          } else {
            call.calleeSocketId = socket.id;
          }
          call.disconnectedUserId = null;
          call.disconnectedAt = null;
          await setCallState(activeCallId, call);

          const partnerUserId = isCaller ? call.calleeId : call.callerId;

          io.to(`user:${partnerUserId}`).emit('webrtc:peer-status', {
            callId: activeCallId,
            status: 'reconnected',
            userId,
            newSocketId: socket.id,
          });

          socket.emit('webrtc:call-restore', {
            callId: activeCallId,
            role: isCaller ? 'caller' : 'callee',
            partnerId: partnerUserId,
            partnerSocketId: isCaller ? call.calleeSocketId : call.callerSocketId,
            answered: Boolean(call.answeredAt),
            session: call.sessionId ? { id: call.sessionId } : null,
          });
        }
      }
    }
  } catch (err) {
    console.error('[WebRTC Reconnect Check] Error:', err.message);
  }

  // Request a call
  socket.on('webrtc:call-request', async (payload) => {
    const { calleeId, sessionId } = payload || {};
    if (!calleeId) {
      socket.emit('webrtc:call-error', { message: 'Callee ID is required' });
      return;
    }

    if (userId === calleeId) {
      socket.emit('webrtc:call-error', { message: 'Cannot call yourself' });
      return;
    }

    if (sessionId) {
      try {
        const session = await prisma.session.findUnique({
          where: { id: sessionId },
          include: {
            creator: { select: { id: true } },
            mentorProfile: { include: { user: { select: { id: true } } } },
            participants: { select: { userId: true, leftAt: true } },
          },
        });

        if (!session) {
          socket.emit('webrtc:call-error', { message: 'Session not found' });
          return;
        }
        if (session.status === 'PENDING') {
          socket.emit('webrtc:call-error', { message: 'Session is not approved yet' });
          return;
        }
        if (session.status === 'CANCELLED') {
          socket.emit('webrtc:call-error', { message: 'Session has been cancelled' });
          return;
        }

        const check = sessionService.isSessionJoinable(session, Date.now());
        if (!check.joinable) {
          socket.emit('webrtc:call-error', { message: check.reason });
          return;
        }

        const isCreator = session.creatorId === userId;
        const isMentor = session.mentorProfile?.userId === userId;
        const isParticipant = session.participants?.some((p) => p.userId === userId && !p.leftAt);

        if (!isCreator && !isMentor && !isParticipant) {
          socket.emit('webrtc:call-error', { message: 'You are not authorized to call for this session' });
          return;
        }

        const expectedCalleeId = isMentor
          ? session.creatorId
          : session.mentorProfile?.userId;
        if (session.type === 'ONE_TO_ONE' && calleeId !== expectedCalleeId) {
          socket.emit('webrtc:call-error', { message: 'Invalid call target for this session' });
          return;
        }
      } catch (err) {
        console.error('[WebRTC] Session validation failed:', err.message);
        socket.emit('webrtc:call-error', { message: 'Failed to validate session' });
        return;
      }
    } else {
      try {
        const conversation = await prisma.conversation.findFirst({
          where: {
            OR: [
              { userAId: userId, userBId: calleeId },
              { userAId: calleeId, userBId: userId },
            ],
          },
        });
        if (!conversation) {
          socket.emit('webrtc:call-error', { message: 'You must have a conversation history to call this user' });
          return;
        }
      } catch (err) {
        console.error('[WebRTC] Conversation validation failed:', err.message);
        socket.emit('webrtc:call-error', { message: 'Failed to validate call authorization' });
        return;
      }
    }

    const online = await isUserOnline(calleeId);
    if (!online) {
      socket.emit('webrtc:call-error', { message: 'User is not online' });
      return;
    }

    const callId = `${userId}-${calleeId}-${Date.now()}`;

    try {
      const stuckCallId = await redisClient.get(getUserActiveCallKey(userId));
      if (stuckCallId) {
        const call = await getCallState(stuckCallId);
        if (call && !call.finalized) {
          const callAge = Date.now() - new Date(call.createdAt).getTime();
          const isLiveUnexpiredCall = Boolean(call.answeredAt) || (callAge < 45000 && !call.disconnectedUserId);
          if (isLiveUnexpiredCall) {
            if (call.callerId === calleeId && call.calleeId === userId) {
              socket.emit('webrtc:call-error', { message: 'They are already calling you! Please accept their incoming call.' });
              return;
            }
            if (call.callerId === userId && call.calleeId === calleeId) {
              socket.emit('webrtc:call-error', { message: 'You are already calling this user.' });
              return;
            }
            socket.emit('webrtc:call-error', { message: 'You are busy in another call.' });
            return;
          }
        }

        const finalized = await tryFinalizeCall(stuckCallId, 'LOST');
        if (finalized && finalized.status === 'FINALIZED') {
          const partnerUserId = finalized.call.callerId === userId ? finalized.call.calleeId : finalized.call.callerId;
          io.to(`user:${partnerUserId}`).emit('webrtc:call-ended', { callId: stuckCallId, reason: 'timeout' });
          await handleCallDatabaseFinalization(finalized.call, 'LOST');
        }
      }

      const acquisition = await tryAcquireActiveCall(userId, socket.id, calleeId, sessionId, callId);
      if (!acquisition.success) {
        socket.emit('webrtc:call-error', { message: acquisition.error || 'User is busy in another call' });
        return;
      }
    } catch (err) {
      console.error('[WebRTC] Call acquisition error:', err.message);
      socket.emit('webrtc:call-error', { message: 'Call service temporarily unavailable' });
      return;
    }

    let finalCallerName = 'Someone';
    try {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { fullName: true } });
      if (user?.fullName) finalCallerName = user.fullName;
    } catch {
      // Fallback already set
    }

    try {
      await prisma.callLog.create({
        data: {
          callId,
          callerId: userId,
          calleeId,
          status: 'INITIATED',
        },
      });
    } catch (err) {
      console.error('[CallLog] DB create failed:', err.message);
    }

    io.to(`user:${calleeId}`).emit('webrtc:incoming-call', {
      callId,
      callerId: userId,
      callerName: finalCallerName,
      sessionId,
      callerSocketId: socket.id,
    });

    socket.emit('webrtc:call-initiated', { callId });
  });

  // Callee accepts call
  socket.on('webrtc:call-accepted', async (payload) => {
    const { callId } = payload || {};
    const call = await getCallState(callId);
    if (!call || call.finalized || call.calleeId !== userId) {
      return;
    }

    const acceptance = await tryAcceptCall(callId, socket.id, new Date());
    if (!acceptance.success) {
      return;
    }

    io.to(`user:${call.callerId}`).emit('webrtc:call-accepted', {
      callId,
      calleeId: userId,
      calleeSocketId: socket.id,
    });

    io.to(`user:${userId}`).emit('webrtc:incoming-call-cancelled', { callId });

    try {
      await prisma.callLog.updateMany({
        where: { callId },
        data: { status: 'ANSWERED', answeredAt: new Date() },
      });

      if (call.sessionId) {
        await prisma.$transaction(async (tx) => {
          const session = await tx.session.findUnique({
            where: { id: call.sessionId },
            select: { status: true },
          });
          if (session && session.status === 'SCHEDULED') {
            await tx.session.update({
              where: { id: call.sessionId },
              data: { status: 'LIVE', startedAt: new Date() },
            });
          }
        });
      }
    } catch (err) {
      console.error('[CallLog] Failed to update call accepted:', err.message);
    }
  });

  // Media connected confirmation from client
  socket.on('webrtc:call-connected', async (payload) => {
    const { callId } = payload || {};
    const call = await getCallState(callId);
    if (!call || call.finalized) return;
    if (call.callerId !== userId && call.calleeId !== userId) return;

    if (!call.connectedAt) {
      const nowIso = new Date().toISOString();
      call.connectedAt = nowIso;
      await setCallState(callId, call).catch(() => null);
      await prisma.callLog
        .updateMany({
          where: { callId, connectedAt: null },
          data: { connectedAt: new Date(nowIso) },
        })
        .catch(() => null);
    }
  });

  // Callee rejects call
  socket.on('webrtc:call-rejected', async (payload) => {
    const { callId } = payload || {};
    const call = await getCallState(callId);
    if (!call || call.calleeId !== userId) {
      return;
    }

    const finalized = await tryFinalizeCall(callId, 'MISSED');
    if (!finalized || finalized.status !== 'FINALIZED') {
      return;
    }

    io.to(`user:${call.callerId}`).emit('webrtc:call-rejected', { callId });
    io.to(`user:${userId}`).emit('webrtc:incoming-call-cancelled', { callId });

    try {
      await prisma.callLog.updateMany({
        where: { callId },
        data: { status: 'MISSED', endedAt: new Date() },
      });
    } catch (err) {
      console.error('[CallLog] Failed to update call rejected:', err.message);
    }
  });

  // Relay SDP offer
  socket.on('webrtc:offer', async (payload) => {
    const { sdp, callId } = payload || {};
    if (!callId || !isValidSdp(sdp)) return;
    const call = await getCallState(callId);
    if (!call || call.finalized || call.callerId !== userId) return;

    io.to(`user:${call.calleeId}`).emit('webrtc:offer', {
      sdp,
      callId,
      callerId: userId,
      callerSocketId: call.callerSocketId,
    });
  });

  // Relay SDP answer
  socket.on('webrtc:answer', async (payload) => {
    const { sdp, callId } = payload || {};
    if (!callId || !isValidSdp(sdp)) return;
    const call = await getCallState(callId);
    if (!call || call.finalized || call.calleeId !== userId) return;

    io.to(`user:${call.callerId}`).emit('webrtc:answer', { sdp, callId });
  });

  // Relay ICE candidates
  socket.on('webrtc:ice-candidate', async (payload) => {
    const { candidate, callId } = payload || {};
    if (!callId || !candidate) return;
    const call = await getCallState(callId);
    if (!call || call.finalized) return;
    if (call.callerId !== userId && call.calleeId !== userId) return;

    const partnerUserId = userId === call.callerId ? call.calleeId : call.callerId;
    io.to(`user:${partnerUserId}`).emit('webrtc:ice-candidate', { candidate, fromId: userId, callId });
  });

  // Relay raise/lower hand state
  socket.on('webrtc:hand-state', async (payload) => {
    const { callId, raised } = payload || {};
    if (!callId) return;
    const call = await getCallState(callId);
    if (!call || call.finalized) return;
    if (call.callerId !== userId && call.calleeId !== userId) return;

    const partnerUserId = userId === call.callerId ? call.calleeId : call.callerId;
    io.to(`user:${partnerUserId}`).emit('webrtc:hand-state', { callId, raised: Boolean(raised), fromId: userId });
  });

  // Relay in-call ephemeral chat message
  socket.on('webrtc:chat-message', async (payload) => {
    const { callId, text } = payload || {};
    const sanitized = sanitizeChatText(text);
    if (!callId || !sanitized) return;
    const call = await getCallState(callId);
    if (!call || call.finalized) return;
    if (call.callerId !== userId && call.calleeId !== userId) return;

    const partnerUserId = userId === call.callerId ? call.calleeId : call.callerId;
    try {
      const sender = await prisma.user.findUnique({
        where: { id: userId },
        select: { fullName: true },
      });

      io.to(`user:${partnerUserId}`).emit('webrtc:chat-message', {
        callId,
        messageId: `${callId}-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
        createdAt: new Date(),
        senderId: userId,
        senderName: sender?.fullName || 'Participant',
        sender: sender?.fullName || 'Participant',
        text: sanitized,
      });
    } catch (err) {
      console.error('[WebRTC] Chat failed:', err.message);
    }
  });

  // End call
  socket.on('webrtc:call-ended', async (payload) => {
    const { callId } = payload || {};
    const call = await getCallState(callId);
    if (!call) return;
    if (call.callerId !== userId && call.calleeId !== userId) return;

    const finalized = await tryFinalizeCall(callId, 'ENDED');
    if (finalized && finalized.status === 'FINALIZED') {
      const partnerUserId = userId === call.callerId ? call.calleeId : call.callerId;
      io.to(`user:${partnerUserId}`).emit('webrtc:call-ended', { callId });
      if (!finalized.call.answeredAt) {
        io.to(`user:${call.calleeId}`).emit('webrtc:incoming-call-cancelled', { callId });
      }
      await handleCallDatabaseFinalization(finalized.call, 'ENDED');
    }
  });

  // Handle temporary socket disconnect with grace timeout
  socket.on('disconnect', async () => {
    try {
      const activeCallId = await redisClient.get(getUserActiveCallKey(userId));
      if (!activeCallId) return;

      const call = await getCallState(activeCallId);
      if (call && !call.finalized) {
        const isCaller = call.callerId === userId;
        const disconnectingSocketId = isCaller ? call.callerSocketId : call.calleeSocketId;

        if (socket.id === disconnectingSocketId) {
          call.disconnectedUserId = userId;
          call.disconnectedAt = new Date().toISOString();
          await setCallState(activeCallId, call);

          const partnerUserId = isCaller ? call.calleeId : call.callerId;
          io.to(`user:${partnerUserId}`).emit('webrtc:peer-status', {
            callId: activeCallId,
            status: 'disconnected',
            userId,
          });

          setTimeout(async () => {
            try {
              const currentCall = await getCallState(activeCallId);
              if (currentCall && !currentCall.finalized && currentCall.disconnectedUserId === userId) {
                const finalized = await tryFinalizeCall(activeCallId, 'LOST');
                if (finalized && finalized.status === 'FINALIZED') {
                  io.to(`user:${partnerUserId}`).emit('webrtc:call-ended', { callId: activeCallId, reason: 'timeout' });
                  await handleCallDatabaseFinalization(finalized.call, 'LOST');
                }
              }
            } catch (err) {
              console.error('[WebRTC Grace Timeout Executor] Error:', err.message);
            }
          }, CALL_DISCONNECT_GRACE_MS);
        }
      }
    } catch (err) {
      console.error('[WebRTC Disconnect Handler] Error:', err.message);
    }
  });
};

const sweepStaleCalls = async (io) => {
  try {
    const callIds = await getActiveCallIds();
    const now = Date.now();

    for (const callId of callIds) {
      const call = await getCallState(callId);
      if (!call) {
        await untrackActiveCall(callId);
        continue;
      }

      if (call.finalized) {
        await untrackActiveCall(callId);
        continue;
      }

      let shouldFinalize = false;
      let outcome = 'ENDED';

      const callTime = new Date(call.createdAt).getTime();
      if (!call.answeredAt && now - callTime > 45000) {
        shouldFinalize = true;
        outcome = 'MISSED';
      }

      if (call.disconnectedUserId && call.disconnectedAt) {
        const disconnectTime = new Date(call.disconnectedAt).getTime();
        if (now - disconnectTime > CALL_DISCONNECT_GRACE_MS) {
          shouldFinalize = true;
          outcome = 'LOST';
        }
      }

      if (shouldFinalize) {
        const finalized = await tryFinalizeCall(callId, outcome);
        if (finalized && finalized.status === 'FINALIZED') {
          if (outcome === 'MISSED') {
            io.to(`user:${finalized.call.callerId}`).emit('webrtc:call-ended', { callId, reason: 'timeout' });
            io.to(`user:${finalized.call.calleeId}`).emit('webrtc:call-ended', { callId, reason: 'timeout' });
            io.to(`user:${finalized.call.calleeId}`).emit('webrtc:incoming-call-cancelled', { callId });
          } else {
            const partnerUserId =
              finalized.call.disconnectedUserId === finalized.call.callerId
                ? finalized.call.calleeId
                : finalized.call.callerId;
            io.to(`user:${partnerUserId}`).emit('webrtc:call-ended', { callId, reason: 'timeout' });
          }
          await handleCallDatabaseFinalization(finalized.call, outcome);
        }
      }
    }
  } catch (err) {
    console.error('[WebRTC Sweep] Sweeper error:', err.message);
  }
};

module.exports = { setupWebRTCSocket, sweepStaleCalls };
