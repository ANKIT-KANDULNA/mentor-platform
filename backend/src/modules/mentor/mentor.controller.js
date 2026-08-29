const mentorService = require('./mentor.service');
const asyncHandler = require('../../utils/asyncHandler');
const { sendSuccess } = require('../../utils/response');
const AppError = require('../../utils/AppError');

const getMentors = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10, ...filters } = req.query;
  const result = await mentorService.getMentors(filters, +page, +limit);
  sendSuccess(res, result.mentors, 200, 'Success', {
    page: +page, limit: +limit, total: result.total,
  });
});

const getMentorById = asyncHandler(async (req, res) => {
  const mentor = await mentorService.getMentorById(req.params.mentorId, req.user);
  sendSuccess(res, mentor);
});

const updateProfile = asyncHandler(async (req, res) => {
  // Only mentors can update their mentor profile
  if (req.user.role !== 'MENTOR') {
    throw new AppError('Only mentors can update mentor profiles', 403);
  }
  const profile = await mentorService.updateProfile(req.user.id, req.body);
  sendSuccess(res, profile);
});

const getMyProfile = asyncHandler(async (req, res) => {
  // Only mentors can access their mentor profile
  if (req.user.role !== 'MENTOR') {
    throw new AppError('Only mentors can access mentor profiles', 403);
  }
  const mentor = await mentorService.getMyProfile(req.user.id);
  sendSuccess(res, mentor);
});

const completeOnboarding = asyncHandler(async (req, res) => {
  // Only mentors can complete onboarding
  if (req.user.role !== 'MENTOR') {
    throw new AppError('Only mentors can complete mentor onboarding', 403);
  }
  const profile = await mentorService.completeOnboarding(req.user.id, req.body);
  sendSuccess(res, profile, 200, 'Onboarding completed successfully');
});

const getMyAvailability = asyncHandler(async (req, res) => {
  const availability = await mentorService.getMyAvailability(req.user.id);
  sendSuccess(res, availability);
});

const addAvailability = asyncHandler(async (req, res) => {
  const item = await mentorService.addAvailability(req.user.id, req.body);
  sendSuccess(res, item, 201, 'Availability window added successfully');
});

const updateAvailability = asyncHandler(async (req, res) => {
  const item = await mentorService.updateAvailability(req.user.id, req.params.availabilityId, req.body);
  sendSuccess(res, item, 200, 'Availability window updated successfully');
});

const deleteAvailability = asyncHandler(async (req, res) => {
  await mentorService.deleteAvailability(req.user.id, req.params.availabilityId);
  sendSuccess(res, null, 200, 'Availability window deleted successfully');
});

const getAvailableSlots = asyncHandler(async (req, res) => {
  const { date, duration } = req.query;
  const result = await mentorService.getAvailableSlots(req.params.mentorId, date, duration);
  sendSuccess(res, result);
});

module.exports = {
  getMentors,
  getMentorById,
  updateProfile,
  getMyProfile,
  completeOnboarding,
  getMyAvailability,
  addAvailability,
  updateAvailability,
  deleteAvailability,
  getAvailableSlots,
};
