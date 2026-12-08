const express = require('express');
const router = express.Router();
const mentorController = require('./mentor.controller');
const { protect, optionalProtect } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/role.middleware');
const { validate } = require('../../middleware/validate.middleware');
const { updateMentorProfileSchema } = require('../../validators/mentor.validator');
const { createAvailabilitySchema, updateAvailabilitySchema } = require('../../validators/availability.validator');

router.get('/', mentorController.getMentors);
router.get('/me', protect, mentorController.getMyProfile);
router.patch('/profile', protect, authorize('MENTOR'), validate(updateMentorProfileSchema), mentorController.updateProfile);
router.post('/complete-onboarding', protect, authorize('MENTOR'), validate(updateMentorProfileSchema), mentorController.completeOnboarding);

// Mentor Availability CRUD
router.get('/me/availability', protect, authorize('MENTOR'), mentorController.getMyAvailability);
router.post('/me/availability', protect, authorize('MENTOR'), validate(createAvailabilitySchema), mentorController.addAvailability);
router.patch('/me/availability/:availabilityId', protect, authorize('MENTOR'), validate(updateAvailabilitySchema), mentorController.updateAvailability);
router.delete('/me/availability/:availabilityId', protect, authorize('MENTOR'), mentorController.deleteAvailability);

// Public Slots endpoint
router.get('/:mentorId/available-slots', mentorController.getAvailableSlots);

// Allow authenticated mentors to view their own unpublished profile via optionalProtect
router.get('/:mentorId', optionalProtect, mentorController.getMentorById);

module.exports = router;
