const communityRepo = require('../../modules/community/community.repository');
const communityService = require('../../modules/community/community.service');
const SOCKET_EVENTS = require('../../constants/events');
const { setSocketActiveCommunity, deleteSocketActiveCommunity } = require('../../redis/activeConversation');

const setupCommunitySocket = (io, socket) => {
  const userId = socket.data.user.id;

  socket.on(SOCKET_EVENTS.JOIN_COMMUNITY, async (payload, callback) => {
    const { communityId } = payload || {};
    if (!communityId) {
      return callback?.({ success: false, error: 'Community ID is required' });
    }
    try {
      const membership = await communityRepo.getMembership(userId, communityId);
      if (!membership) {
        return callback?.({ success: false, error: 'You must be a member to join this community room' });
      }

      const room = `community:${communityId}`;
      socket.join(room);
      callback?.({ success: true });
    } catch (error) {
      console.error('JOIN_COMMUNITY error:', error.message);
      callback?.({ success: false, error: 'Failed to join community room' });
    }
  });

  socket.on(SOCKET_EVENTS.LEAVE_COMMUNITY, async (payload) => {
    const { communityId } = payload || {};
    if (communityId) {
      socket.leave(`community:${communityId}`);
    }
    await deleteSocketActiveCommunity(socket.id).catch(() => null);
  });

  socket.on(SOCKET_EVENTS.FOCUS_COMMUNITY, async (payload) => {
    const { communityId } = payload || {};
    try {
      if (communityId) {
        const membership = await communityRepo.getMembership(userId, communityId);
        if (!membership) return;
        await setSocketActiveCommunity(socket.id, communityId);
      } else {
        await deleteSocketActiveCommunity(socket.id);
      }
    } catch (err) {
      console.error('FOCUS_COMMUNITY error:', err.message);
    }
  });

  socket.on(SOCKET_EVENTS.SEND_COMMUNITY_MSG, async (payload, callback) => {
    const { communityId, content } = payload || {};
    try {
      if (!communityId || typeof content !== 'string' || content.trim().length === 0) {
        return callback?.({ success: false, error: 'Empty message' });
      }
      if (content.trim().length > 5000) {
        return callback?.({ success: false, error: 'Message exceeds 5000 characters' });
      }

      const message = await communityService.createCommunityMessage({
        communityId,
        senderId: userId,
        content: content.trim(),
      });

      callback?.({ success: true, messageId: message.id });
    } catch (error) {
      console.error('SEND_COMMUNITY_MSG error:', error.message);
      callback?.({ success: false, error: error.message || 'Failed to send message' });
    }
  });
};

module.exports = { setupCommunitySocket };
