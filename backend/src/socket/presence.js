const { setUserOnline, setUserOffline, isUserOnline } = require('../redis/presence');
const { deleteSocketActiveConversation, deleteSocketActiveCommunity } = require('../redis/activeConversation');
const SOCKET_EVENTS = require('../constants/events');
const prisma = require('../db/prisma');

const setupPresence = (io, socket) => {
  const userId = socket.data.user.id;

  // Mark online
  setUserOnline(userId, socket.id);
  
  // Join personal room
  socket.join(`user:${userId}`);
  
  // Broadcast to all
  socket.broadcast.emit(SOCKET_EVENTS.USER_ONLINE, { userId });

  // Handle disconnect
  socket.on(SOCKET_EVENTS.DISCONNECT, async () => {
    await setUserOffline(userId, socket.id);
    await deleteSocketActiveConversation(socket.id);
    await deleteSocketActiveCommunity(socket.id);
    const online = await isUserOnline(userId);
    
    if (!online) {
      // Update lastSeenAt
      await prisma.user.update({
        where: { id: userId },
        data: { lastSeenAt: new Date() },
      }).catch(console.error);

      io.emit(SOCKET_EVENTS.USER_OFFLINE, { userId });
    }
  });
};

module.exports = { setupPresence };