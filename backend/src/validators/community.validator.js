const { z } = require('zod');

const createCommunitySchema = z.object({
  name: z
    .string()
    .min(1, 'Community name is required')
    .max(60, 'Community name cannot exceed 60 characters')
    .trim(),
  description: z
    .string()
    .max(200, 'Description cannot exceed 200 characters')
    .optional()
    .or(z.literal(''))
    .transform(val => val?.trim() || null),
  slug: z
    .string()
    .min(1, 'Slug cannot be empty')
    .max(60, 'Slug cannot exceed 60 characters')
    .regex(/^[a-z0-9-]+$/, 'Slug can only contain lowercase alphanumeric characters and hyphens')
    .optional(),
});

module.exports = {
  createCommunitySchema,
};
