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
  trackActiveCall,
  untrackActiveCall,
  getActiveCallIds
} = require('../../redis/call');

const CALL_DISCONNECT_GRACE_MS = Number(process.env.CALL_DISCONNECT_GRACE_MS) || 15000;

// Idempotent helper to finalize a call in the database and transition session status
const handleCallDatabaseFinalization = async (call, outcome, disconnectedUserId) => {
  const endedAt = new Date();
  let durationSec = null;
  if (call.answeredAt) {
    durationSec = Math.round((endedAt - new Date(call.answeredAt)) / 1000);
  }

  try {
    const dbStatus = (!call.answeredAt || outcome === 'MISSED') ? 'MISSED' : 'ENDED';
    await prisma.callLog.updateMany({
      where: { callId: call.callId },
      data: {
        status: dbStatus,
        endedAt,
        durationSec,
      },
    });

    if (call.sessionId && call.answeredAt) {
      await sessionService.updateSessionStatus(
        call.sessionId,
        { role: 'SYSTEM' },
        'COMPLETED'
      ).catch(err => console.log('[WebRTC Sweep] Session auto-completion skipped/done:', err.message));
    }
  } catch (err) {
    console.error('[CallLog DB Finalize] Error:', err.message);
  }
};

const setupWebRTCSocket = async (io, socket) => {
  const userId = socket.data.user.id;
  socket.join(`user:${userId}`);

  // ── Reconnection check: verify if they have a pending call in disconnected status ───────
  try {
    const activeCallId = await redisClient.get(getUserActiveCallKey(userId));
    if (activeCallId) {
      const call = await getCallState(activeCallId);
      if (call && !call.finalized && call.disconnectedUserId === userId) {
        const disconnectedAt = call.disconnectedAt ? new Date(call.disconnectedAt) : null;
        const createdAt = call.createdAt ? new Date(call.createdAt) : null;
        const now = new Date();
        const graceMs = 15000; // 15 seconds

        // If disconnected too long ago, or call is generally stale (older than 1 hour)
        if (
          (disconnectedAt && (now - disconnectedAt > graceMs)) ||
          (createdAt && (now - createdAt > 3600000))
        ) {
          console.log(`[WebRTC] Reconnect: call ${activeCallId} is stale (disconnected: ${disconnectedAt ? (now - disconnectedAt) : 'N/A'}ms ago). Finalizing.`);
          const finalized = await tryFinalizeCall(activeCallId, 'LOST');
          if (finalized && finalized.status === 'FINALIZED') {
            await handleCallDatabaseFinalization(finalized.call, 'LOST', userId);
          }
          return;
        }

        console.log(`[WebRTC] Reconnect: restoring call ${activeCallId} for user ${userId}`);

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
        
        // Notify the partner of reconnection via user room
        io.to(`user:${partnerUserId}`).emit('webrtc:peer-status', {
          callId: activeCallId,
          status: 'reconnected',
          userId,
          newSocketId: socket.id
        });

        // Inform the reconnected socket to restore UI state
        socket.emit('webrtc:call-restore', {
          callId: activeCallId,
          role: isCaller ? 'caller' : 'callee',
          partnerId: partnerUserId,
          partnerSocketId: isCaller ? call.calleeSocketId : call.callerSocketId,
          session: call.sessionId ? { id: call.sessionId } : null
        });
      }
    }
  } catch (err) {
    console.error('[WebRTC Reconnect Check] Error:', err.message);
  }

  // ── Request a video call (caller -> callee) ──────────────────────────────
  socket.on('webrtc:call-request', async ({ calleeId, sessionId, callerName }) => {
    if (!calleeId) {
      socket.emit('webrtc:call-error', { message: 'Callee ID is required' });
      return;
    }

    if (userId === calleeId) {
      socket.emit('webrtc:call-error', { message: 'Cannot call yourself' });
      return;
    }

    // 1. Session-based call validation
    if (sessionId) {
      try {
        const session = await prisma.session.findUnique({
          where: { id: sessionId },
          include: {
            creator: { select: { id: true } },
            mentorProfile: { include: { user: { select: { id: true } } } },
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
        
        if (!isCreator && !isMentor) {
          socket.emit('webrtc:call-error', { message: 'You are not authorized to call for this session' });
          return;
        }
        
        let expectedCalleeId = isCreator ? session.mentorProfile?.userId : session.creatorId;
        if (calleeId !== expectedCalleeId) {
          socket.emit('webrtc:call-error', { message: 'Invalid call target for this session' });
          return;
        }
      } catch (err) {
        console.error('[WebRTC] Session validation failed:', err.message);
        socket.emit('webrtc:call-error', { message: 'Failed to validate session' });
        return;
      }
    } else {
      // 2. Chat-based call validation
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
    
    // Check if callee is online in Redis
    const online = await isUserOnline(calleeId);
    if (!online) {
      socket.emit('webrtc:call-error', { message: 'User is not online' });
      return;
    }

    const callId = `${userId}-${calleeId}-${Date.now()}`;

    // Perform atomic double-busy check and reservation in Redis
    try {
      // If the caller is stuck in an old call, forcibly clean it up so they can make a new one
      const stuckCallId = await redisClient.get(getUserActiveCallKey(userId));
      if (stuckCallId) {
        const call = await getCallState(stuckCallId);
        if (call && !call.finalized) {
          const callAge = Date.now() - new Date(call.createdAt).getTime();
          if (callAge < 45000 && !call.disconnectedUserId) {
            // It's a fresh, active call! Don't blow it up.
            if (call.callerId === calleeId && call.calleeId === userId) {
              socket.emit('webrtc:call-error', { message: 'They are already calling you! Please accept their incoming call.' });
              return;
            } else if (call.callerId === userId && call.calleeId === calleeId) {
              socket.emit('webrtc:call-error', { message: 'You are already calling this user.' });
              return;
            } else {
              socket.emit('webrtc:call-error', { message: 'You are busy in another call.' });
              return;
            }
          }
        }
        
        console.log(`[WebRTC] Forcibly cleaning up stale call ${stuckCallId} for user ${userId} before new call`);
        const finalized = await tryFinalizeCall(stuckCallId, 'LOST');
        if (finalized && finalized.status === 'FINALIZED') {
          const partnerUserId = finalized.call.callerId === userId ? finalized.call.calleeId : finalized.call.callerId;
          io.to(`user:${partnerUserId}`).emit('webrtc:call-ended', { callId: stuckCallId, reason: 'timeout' });
          await handleCallDatabaseFinalization(finalized.call, 'LOST', userId);
        }
      }

      // Attempt atomic lock
      const acquisition = await tryAcquireActiveCall(userId, socket.id, calleeId, sessionId, callId);
      if (!acquisition.success) {
        socket.emit('webrtc:call-error', { message: acquisition.error || 'User is busy in another call' });
        return;
      }
    } catch (err) {
      console.error('[WebRTC] Error forcing call cleanup:', err.message);
    }

    let finalCallerName = callerName;
    if (!finalCallerName) {
      try {
        const user = await prisma.user.findUnique({ where: { id: userId }, select: { fullName: true } });
        finalCallerName = user?.fullName || 'Someone';
      } catch (err) {
        finalCallerName = 'Someone';
      }
    }

    // Persist call log in database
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

    // Emit incoming call to ALL of callee's sockets using their user room
    io.to(`user:${calleeId}`).emit('webrtc:incoming-call', {
      callId,
      callerId: userId,
      callerName: finalCallerName,
      sessionId,
      callerSocketId: socket.id
    });

    socket.emit('webrtc:call-initiated', { callId });
  });

  // ── Callee accepts the call (signaling readiness) ─────────────────────────
  socket.on('webrtc:call-accepted', async ({ callId }) => {
    const call = await getCallState(callId);
    if (!call) {
      console.log('[WebRTC] Call not found for call-accepted:', callId);
      return;
    }
    
    if (call.calleeId !== userId) {
      console.log('[WebRTC] Unauthorized accept:', userId);
      return;
    }

    // Perform atomic acceptance check
    const acceptance = await tryAcceptCall(callId, socket.id, new Date());
    if (!acceptance.success) {
      console.log('[WebRTC] Call acceptance rejected (already accepted/failed):', callId);
      return;
    }

    // Emit call-accepted via user room to caller
    io.to(`user:${call.callerId}`).emit('webrtc:call-accepted', {
      callId,
      calleeId: userId,
      calleeSocketId: socket.id
    });

    // Notify other callee tabs/sockets to stop ringing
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
              data: {
                status: 'LIVE',
                startedAt: new Date(),
              },
            });
            console.log('[WebRTC] Session transitioned to LIVE:', call.sessionId);
          }
        });
      }
    } catch (err) {
      console.error('[CallLog] Failed to update call accepted:', err.message);
    }
  });

  // ── Callee rejects the call ───────────────────────────────────────────────
  socket.on('webrtc:call-rejected', async ({ callId }) => {
    const call = await getCallState(callId);
    if (!call) {
      console.log('[WebRTC] Call not found for call-rejected:', callId);
      return;
    }
    
    if (call.calleeId !== userId) {
      console.log('[WebRTC] Unauthorized reject:', userId);
      return;
    }

    const finalized = await tryFinalizeCall(callId, 'MISSED');
    if (!finalized || finalized.status !== 'FINALIZED') {
      console.log('[WebRTC] Reject ignored: call already finalized.');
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

  // ── Relay SDP offer (caller -> callee) ───────────────────────────────────
  socket.on('webrtc:offer', async ({ sdp, callId }) => {
    const call = await getCallState(callId);
    if (!call) return;
    if (call.callerId !== userId) return;

    // Send offer to callee room directly
    io.to(`user:${call.calleeId}`).emit('webrtc:offer', {
      sdp,
      callId,
      callerId: userId,
      callerSocketId: call.callerSocketId
    });
  });

  // ── Relay SDP answer (callee -> caller) ──────────────────────────────────
  socket.on('webrtc:answer', async ({ sdp, callId }) => {
    const call = await getCallState(callId);
    if (!call) return;
    if (call.calleeId !== userId) return;

    // Send answer to caller room directly
    io.to(`user:${call.callerId}`).emit('webrtc:answer', { sdp, callId });
  });

  // ── Relay ICE candidates ─────────────────────────────────────────────────
  socket.on('webrtc:ice-candidate', async ({ candidate, callId }) => {
    if (!callId) return;
    const call = await getCallState(callId);
    if (!call) return;
    if (call.callerId !== userId && call.calleeId !== userId) return;

    const partnerUserId = userId === call.callerId ? call.calleeId : call.callerId;
    io.to(`user:${partnerUserId}`).emit('webrtc:ice-candidate', { candidate, fromId: userId, callId });
  });

  // ── Relay raise/lower hand state ──────────────────────────────────────────
  socket.on('webrtc:hand-state', async ({ callId, raised }) => {
    const call = await getCallState(callId);
    if (!call) return;
    if (call.callerId !== userId && call.calleeId !== userId) return;
    
    const partnerUserId = userId === call.callerId ? call.calleeId : call.callerId;
    io.to(`user:${partnerUserId}`).emit('webrtc:hand-state', { callId, raised, fromId: userId });
  });

  // ── Relay in-call ephemeral chat message ─────────────────────────────────
  socket.on('webrtc:chat-message', async ({ callId, text }) => {
    if (!callId || !text || text.trim() === '') return;
    const call = await getCallState(callId);
    if (!call) return;
    if (call.callerId !== userId && call.calleeId !== userId) return;

    const partnerUserId = userId === call.callerId ? call.calleeId : call.callerId;
    try {
      const sender = await prisma.user.findUnique({
        where: { id: userId },
        select: { fullName: true }
      });
      
      io.to(`user:${partnerUserId}`).emit('webrtc:chat-message', {
        callId,
        messageId: `${callId}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        createdAt: new Date(),
        senderId: userId,
        senderName: sender?.fullName || 'Participant',
        sender: sender?.fullName || 'Participant',
        text: text.trim(),
      });
    } catch (err) {
      console.error('[WebRTC] Chat failed:', err.message);
    }
  });

  // ── End the call ─────────────────────────────────────────────────────────
  socket.on('webrtc:call-ended', async ({ callId }) => {
    const call = await getCallState(callId);
    if (!call) return;
    if (call.callerId !== userId && call.calleeId !== userId) return;
    
    const finalized = await tryFinalizeCall(callId, 'ENDED');
    if (finalized && finalized.status === 'FINALIZED') {
      const partnerUserId = userId === call.callerId ? call.calleeId : call.callerId;
      io.to(`user:${partnerUserId}`).emit('webrtc:call-ended', { callId });
      await handleCallDatabaseFinalization(finalized.call, 'ENDED', userId);
    }
  });

  // ── Cleanup on disconnect (temporary socket drops) ──────────────────────
  socket.on('disconnect', async () => {
    try {
      const activeCallId = await redisClient.get(getUserActiveCallKey(userId));
      if (!activeCallId) return;

      const call = await getCallState(activeCallId);
      if (call && !call.finalized) {
        const isCaller = call.callerId === userId;
        const disconnectingSocketId = isCaller ? call.callerSocketId : call.calleeSocketId;

        // Start grace period only if the disconnected socket matches the active socket in the call
        if (socket.id === disconnectingSocketId) {
          console.log(`[WebRTC] Active socket disconnected for user ${userId}. Starting disconnect grace period.`);
          call.disconnectedUserId = userId;
          call.disconnectedAt = new Date().toISOString();
          await setCallState(activeCallId, call);

          const partnerUserId = isCaller ? call.calleeId : call.callerId;
          
          // Notify the partner of disconnect state via room
          io.to(`user:${partnerUserId}`).emit('webrtc:peer-status', { callId: activeCallId, status: 'disconnected', userId });

          // Start the grace timeout trigger
          setTimeout(async () => {
            try {
              const currentCall = await getCallState(activeCallId);
              if (currentCall && !currentCall.finalized && currentCall.disconnectedUserId === userId) {
                console.log(`[WebRTC] Grace timeout expired for user ${userId}. Finalizing call ${activeCallId}`);
                const finalized = await tryFinalizeCall(activeCallId, 'LOST');
                if (finalized && finalized.status === 'FINALIZED') {
                  io.to(`user:${partnerUserId}`).emit('webrtc:call-ended', { callId: activeCallId, reason: 'timeout' });
                  await handleCallDatabaseFinalization(finalized.call, 'LOST', userId);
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

// Periodic Distributed-Safe Sweeper for Stale Calls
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

      if (call.finalized === '1' || call.finalized === true) {
        await untrackActiveCall(callId);
        continue;
      }

      let shouldFinalize = false;
      let outcome = 'ENDED';

      // 1. Ringing/Initiated timeout (> 45 seconds without acceptance)
      const callTime = new Date(call.createdAt).getTime();
      if (!call.answeredAt && (now - callTime) > 45000) {
        shouldFinalize = true;
        outcome = 'MISSED';
      }

      // 2. Disconnect grace timeout expired
      if (call.disconnectedUserId && call.disconnectedAt) {
        const disconnectTime = new Date(call.disconnectedAt).getTime();
        if ((now - disconnectTime) > CALL_DISCONNECT_GRACE_MS) {
          shouldFinalize = true;
          outcome = 'LOST';
        }
      }

      if (shouldFinalize) {
        console.log(`[WebRTC Sweep] Sweeping stale call ${callId} with outcome ${outcome}`);
        const finalized = await tryFinalizeCall(callId, outcome);
        if (finalized && finalized.status === 'FINALIZED') {
          const partnerUserId = finalized.call.disconnectedUserId === finalized.call.callerId 
            ? finalized.call.calleeId 
            : finalized.call.callerId;
          
          io.to(`user:${partnerUserId}`).emit('webrtc:call-ended', { callId, reason: 'timeout' });
          await handleCallDatabaseFinalization(finalized.call, outcome, finalized.call.disconnectedUserId);
        }
      }
    }
  } catch (err) {
    console.error('[WebRTC Sweep] Sweeper error:', err.message);
  }
};

module.exports = { setupWebRTCSocket, sweepStaleCalls };
