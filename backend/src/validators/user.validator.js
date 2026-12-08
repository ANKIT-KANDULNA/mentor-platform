const { z } = require('zod');

const studentProfileUpdateSchema = z
  .object({
    currentClass: z.string().trim().max(100).nullable().optional(),
    interestedBranch: z.string().trim().max(150).nullable().optional(),
    targetExam: z.string().trim().max(150).nullable().optional(),
    city: z.string().trim().max(100).nullable().optional(),
  })
  .strict();

const mentorProfileSafeUpdateSchema = z
  .object({
    collegeName: z.string().trim().min(2, 'College name must be at least 2 characters').max(150).optional(),
    branch: z.string().trim().min(2, 'Branch must be at least 2 characters').max(150).optional(),
    graduationYear: z.coerce.number().int().min(1900).max(new Date().getFullYear() + 10).optional(),
    bio: z.string().trim().max(1000, 'Bio must be under 1000 characters').nullable().optional(),
    headline: z.string().trim().max(150, 'Headline must be under 150 characters').nullable().optional(),
    expertiseTags: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    linkedinUrl: z.string().trim().url('Invalid LinkedIn URL').nullable().optional().or(z.literal('')),
    hourlyRate: z.coerce.number().int().positive('Hourly rate must be a positive number').nullable().optional(),
    isAvailable: z.boolean().optional(),
  })
  .strict();

const updateUserProfileSchema = z
  .object({
    fullName: z.string().trim().min(3, 'Name must be at least 3 characters').max(50).optional(),
    email: z.string().trim().email('Invalid email format').toLowerCase().optional(),
    studentProfile: studentProfileUpdateSchema.optional(),
    mentorProfile: mentorProfileSafeUpdateSchema.optional(),
  })
  .strict();

const updateUserSettingsSchema = z
  .object({
    emailNotifications: z.boolean().optional(),
    pushNotifications: z.boolean().optional(),
    showOnlineStatus: z.boolean().optional(),
    theme: z.enum(['light', 'dark']).optional(),
  })
  .strict();

module.exports = {
  updateUserProfileSchema,
  updateUserSettingsSchema,
};
