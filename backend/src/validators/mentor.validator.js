const { z } = require('zod');

const updateMentorProfileSchema = z.object({
  collegeName: z.string().trim().min(2, 'College name must be at least 2 characters').optional(),
  branch: z.string().trim().min(2, 'Branch must be at least 2 characters').optional(),
  graduationYear: z.coerce.number().int().min(1900).max(new Date().getFullYear() + 10).optional(),
  bio: z.string().trim().max(1000, 'Bio must be under 1000 characters').nullable().optional(),
  headline: z.string().trim().max(150, 'Headline must be under 150 characters').nullable().optional(),
  expertiseTags: z.array(z.string().trim().min(1)).optional(),
  linkedinUrl: z.string().trim().url('Invalid LinkedIn URL').nullable().optional().or(z.literal('')),
  hourlyRate: z.coerce.number().int().positive('Hourly rate must be a positive number').nullable().optional(),
  isAvailable: z.boolean().optional(),
});

module.exports = {
  updateMentorProfileSchema,
};
