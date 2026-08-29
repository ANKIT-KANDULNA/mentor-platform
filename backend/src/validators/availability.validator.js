const { z } = require('zod');

const timeRegex = /^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$/;

const createAvailabilitySchema = z.object({
  dayOfWeek: z.coerce.number().int().min(0, 'Day of week must be between 0 and 6').max(6, 'Day of week must be between 0 and 6'),
  startTime: z.string().regex(timeRegex, 'Start time must be in HH:mm format'),
  endTime: z.string().regex(timeRegex, 'End time must be in HH:mm format'),
}).refine((data) => data.endTime > data.startTime, {
  message: 'End time must be after start time',
  path: ['endTime'],
});

const updateAvailabilitySchema = createAvailabilitySchema;

module.exports = {
  createAvailabilitySchema,
  updateAvailabilitySchema,
};
