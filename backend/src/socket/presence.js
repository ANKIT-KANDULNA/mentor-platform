const { setUserOnline, setUserOffline, isUserOnline, getOnlineUsers } = require('../redis/presence');
const { deleteSocketActiveConversation, deleteSocketActiveCommunity } = require('../redis/activeConversation');
const SOCKET_EVENTS = require('../constants/events');
const prisma = require('../db/prisma');

const setupPresence = async (io, socket) => {
  const userId = socket.data.user.id;

  try {
    await setUserOnline(userId, socket.id);
  } catch (err) {
    console.error('[Presence] setUserOnline failed:', err.message);
  }

  socket.join(`user:${userId}`);
  socket.broadcast.emit(SOCKET_EVENTS.USER_ONLINE, { userId });

  // Send currently online conversation partners to the connecting socket
  try {
    const conversations = await prisma.conversation.findMany({
      where: { OR: [{ userAId: userId }, { userBId: userId }] },
      select: { userAId: true, userBId: true },
    });
    const partnerIds = [...new Set(conversations.map((c) => (c.userAId === userId ? c.userBId : c.userAId)))];
    if (partnerIds.length > 0) {
      const onlineIds = await getOnlineUsers(partnerIds);
      socket.emit(SOCKET_EVENTS.ONLINE_USERS, { userIds: onlineIds });
    }
  } catch (err) {
    console.warn('[Presence] Failed to send initial online users:', err.message);
  }

  socket.on(SOCKET_EVENTS.DISCONNECT, async () => {
    try {
      await Promise.allSettled([
        setUserOffline(userId, socket.id),
        deleteSocketActiveConversation(socket.id),
        deleteSocketActiveCommunity(socket.id),
      ]);
      const online = await isUserOnline(userId);
      if (!online) {
        await prisma.user
          .update({
            where: { id: userId },
            data: { lastSeenAt: new Date() },
          })
          .catch((err) => console.error('[Presence] lastSeenAt update error:', err.message));

        io.emit(SOCKET_EVENTS.USER_OFFLINE, { userId });
      }
    } catch (err) {
      console.error('[Presence] Disconnect cleanup error:', err.message);
    }
  });
};

module.exports = { setupPresence };
