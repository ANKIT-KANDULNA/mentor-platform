const { z } = require('zod');

const createSessionSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters').max(100),
  description: z.string().trim().max(500).optional().nullable(),
  type: z.enum(['ONE_TO_ONE', 'ONE_TO_MANY']),
  scheduledAt: z.string().datetime({ message: 'Invalid ISO scheduled date format' }),
  durationMinutes: z.coerce.number().int().refine((val) => [30, 60, 90].includes(val), {
    message: 'Duration must be 30, 60, or 90 minutes',
  }),
  maxParticipants: z.coerce.number().int().min(1).max(100).optional(),
  mentorProfileId: z.string().uuid('Invalid mentor profile ID'),
});

const updateSessionStatusSchema = z.object({
  status: z.enum(['SCHEDULED', 'LIVE', 'COMPLETED', 'CANCELLED']),
});

const updateSessionSchema = createSessionSchema.partial().extend({
  status: z.enum(['SCHEDULED', 'LIVE', 'COMPLETED', 'CANCELLED']).optional(),
});

module.exports = {
  createSessionSchema,
  updateSessionStatusSchema,
  updateSessionSchema,
};
