const { z } = require('zod');

const createReviewSchema = z.object({
  mentorProfileId: z.string().uuid('Invalid mentor profile ID'),
  rating: z.number().int('Rating must be an integer').min(1, 'Rating must be at least 1').max(5, 'Rating must be at most 5'),
  comment: z.string().max(1000, 'Comment must be less than 1000 characters').optional().nullable(),
});

module.exports = {
  createReviewSchema,
};
