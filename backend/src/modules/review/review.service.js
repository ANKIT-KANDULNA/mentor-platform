const reviewRepo = require('./review.repository');
const notificationService = require('../notification/notification.service');
const prisma = require('../../db/prisma');
const AppError = require('../../utils/AppError');
const { createReviewSchema } = require('../../validators/review.validator');
const { deleteCache } = require('../../redis/cache');
const { CACHE_KEYS } = require('../../constants/cacheKeys');

const createReview = async (currentUser, input) => {
  if (currentUser.role !== 'STUDENT') {
    throw new AppError('Only students can submit reviews', 403);
  }

  const parsed = createReviewSchema.safeParse(input);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((e) => e.message).join(', ');
    throw new AppError(msg || 'Invalid review input', 400);
  }

  const { mentorProfileId, rating, comment } = parsed.data;

  const { review, notification } = await prisma.$transaction(async (tx) => {
    // Serialize review submissions and rating recalculation per mentor
    await tx.$queryRaw`SELECT 1 FROM "MentorProfile" WHERE id = ${mentorProfileId} FOR UPDATE`;

    const mentor = await tx.mentorProfile.findUnique({
      where: { id: mentorProfileId },
      include: {
        user: { select: { id: true, isActive: true, deletedAt: true } },
      },
    });

    if (!mentor || !mentor.user?.isActive || mentor.user?.deletedAt || !mentor.isPublished) {
      throw new AppError('Mentor not found', 404);
    }

    if (mentor.userId === currentUser.id) {
      throw new AppError('Cannot review yourself', 400);
    }

    const already = await tx.mentorReview.findFirst({
      where: { authorId: currentUser.id, mentorProfileId },
    });
    if (already) {
      throw new AppError('You have already reviewed this mentor', 400);
    }

    // Verify student has a completed session with this mentor (creator or active participant)
    const completedSession = await tx.session.findFirst({
      where: {
        mentorProfileId,
        status: 'COMPLETED',
        OR: [
          { creatorId: currentUser.id },
          { participants: { some: { userId: currentUser.id, leftAt: null } } },
        ],
      },
    });

    if (!completedSession) {
      throw new AppError('You can only review mentors after completing a session with them', 403);
    }

    let createdReview;
    try {
      createdReview = await tx.mentorReview.create({
        data: {
          authorId: currentUser.id,
          mentorProfileId,
          rating,
          comment: comment ? comment.trim() : null,
        },
        include: {
          author: { select: { id: true, fullName: true } },
        },
      });
    } catch (err) {
      if (err.code === 'P2002') {
        throw new AppError('You have already reviewed this mentor', 400);
      }
      throw err;
    }

    const aggregate = await tx.mentorReview.aggregate({
      where: { mentorProfileId },
      _avg: { rating: true },
      _count: { rating: true },
    });

    const avgRating = Number.parseFloat((aggregate._avg.rating || 0).toFixed(2));
    const ratingCount = aggregate._count.rating || 0;

    await tx.mentorProfile.update({
      where: { id: mentorProfileId },
      data: { avgRating, ratingCount },
    });

    const notif = await notificationService.createNotification({
      userId: mentor.userId,
      type: 'REVIEW_RECEIVED',
      title: 'New Review Received',
      body: `${createdReview.author.fullName} gave you a ${rating}-star review`,
      data: { reviewId: createdReview.id, mentorProfileId },
      tx,
      deferEmit: true,
    });

    return { review: createdReview, notification: notif };
  });

  try {
    notificationService.emitNotification(notification);
  } catch (err) {
    console.warn('[Review] Notification emit warning:', err.message);
  }
  await deleteCache(CACHE_KEYS.ACTIVE_MENTORS);

  return review;
};

const getReviewsByMentor = async (mentorProfileId, page, limit) => {
  return reviewRepo.getReviewsByMentor(mentorProfileId, page, limit);
};

module.exports = { createReview, getReviewsByMentor };
