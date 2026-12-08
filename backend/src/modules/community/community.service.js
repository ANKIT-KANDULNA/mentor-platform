const communityRepo = require('./community.repository');
const AppError = require('../../utils/AppError');
const prisma = require('../../db/prisma');

const slugify = (str) =>
  String(str || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

const getAllCommunities = async (userId) => {
  return communityRepo.getAllCommunities(userId);
};

const getCommunityById = async (communityId, userId) => {
  const community = await communityRepo.getCommunityById(communityId);
  if (!community) throw new AppError('Community not found', 404);

  const membership = await communityRepo.getMembership(userId, communityId);
  if (!community.isPublic && !membership) {
    throw new AppError('Community not found', 404);
  }

  if (!membership) {
    community.members = [];
  }

  return community;
};

const createCommunity = async ({ name, description, creatorId, customSlug }) => {
  let slug = customSlug ? slugify(customSlug) : slugify(name);
  if (!slug) {
    slug = `community-${Date.now()}`;
  }

  const existing = await communityRepo.getCommunityBySlug(slug);
  if (existing) throw new AppError('A community with this name already exists', 409);

  return communityRepo.createCommunity({ name: name.trim(), slug, description, creatorId });
};

const joinCommunity = async (userId, communityId) => {
  const community = await communityRepo.getCommunityById(communityId);
  if (!community) throw new AppError('Community not found', 404);

  if (!community.isPublic) {
    throw new AppError('This community is private', 403);
  }

  const existing = await communityRepo.getMembership(userId, communityId);
  if (existing) throw new AppError('Already a member', 409);

  try {
    return await communityRepo.joinCommunity(userId, communityId);
  } catch (err) {
    if (err.code === 'P2002') {
      throw new AppError('Already a member', 409);
    }
    throw err;
  }
};

const leaveCommunity = async (userId, communityId) => {
  const membership = await communityRepo.getMembership(userId, communityId);
  if (!membership) throw new AppError('You are not a member', 404);
  if (membership.role === 'OWNER') throw new AppError('Owner cannot leave. Delete the community instead.', 400);

  const result = await communityRepo.leaveCommunity(userId, communityId);

  try {
    const { getIO } = require('../../socket/index');
    const io = getIO();
    io.in(`user:${userId}`).socketsLeave(`community:${communityId}`);
  } catch {
    // Socket.IO not initialized in test or offline context
  }

  return result;
};

const getCommunityMessages = async (communityId, userId, limit = 50) => {
  const membership = await communityRepo.getMembership(userId, communityId);
  if (!membership) throw new AppError('You must join this community to view messages', 403);

  const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 50;
  return communityRepo.getCommunityMessages(communityId, safeLimit);
};

const createCommunityMessage = async ({ communityId, senderId, content }) => {
  const membership = await communityRepo.getMembership(senderId, communityId);
  if (!membership) throw new AppError('You must join this community to send messages', 403);

  if (typeof content !== 'string' || !content.trim()) {
    throw new AppError('Message content cannot be empty', 400);
  }

  const cleanContent = content.trim();
  if (cleanContent.length > 5000) {
    throw new AppError('Message cannot exceed 5000 characters', 400);
  }

  const message = await communityRepo.createCommunityMessage({
    communityId,
    senderId,
    content: cleanContent,
  });

  const [community, sender] = await Promise.all([
    prisma.community.findUnique({ where: { id: communityId }, select: { name: true } }),
    prisma.user.findUnique({ where: { id: senderId }, select: { fullName: true } }),
  ]);

  try {
    const { getIO } = require('../../socket/index');
    const io = getIO();
    const SOCKET_EVENTS = require('../../constants/events');
    io.to(`community:${communityId}`).emit(SOCKET_EVENTS.COMMUNITY_MESSAGE, message);
  } catch (err) {
    console.error('Failed to emit community message via Socket:', err.message);
  }

  try {
    const members = await prisma.communityMember.findMany({
      where: {
        communityId,
        userId: { not: senderId },
      },
      select: { userId: true },
    });

    const { isUserViewingCommunity } = require('../../redis/activeConversation');
    const notificationService = require('../notification/notification.service');
    const snippet = `${sender?.fullName || 'Someone'}: ${cleanContent.substring(0, 40)}${cleanContent.length > 40 ? '...' : ''}`;

    await Promise.allSettled(
      members.map(async (member) => {
        const isViewing = await isUserViewingCommunity(member.userId, communityId);
        if (!isViewing) {
          await notificationService.createNotification({
            userId: member.userId,
            type: 'MESSAGE',
            title: `New Message in #${community?.name || 'community'}`,
            body: snippet,
            data: { communityId },
          });
        }
      })
    );
  } catch (err) {
    console.error('Failed to generate notifications for community members:', err.message);
  }

  return message;
};

module.exports = {
  getAllCommunities,
  getCommunityById,
  createCommunity,
  joinCommunity,
  leaveCommunity,
  getCommunityMessages,
  createCommunityMessage,
};
