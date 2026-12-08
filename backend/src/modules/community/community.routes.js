const express = require('express');
const router = express.Router();
const communityController = require('./community.controller');
const { protect } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/role.middleware');
const { validate } = require('../../middleware/validate.middleware');
const { createCommunitySchema } = require('../../validators/community.validator');
const { z } = require('zod');

const communityMessageSchema = z.object({
  content: z.string().trim().min(1, 'Message content cannot be empty').max(5000, 'Message cannot exceed 5000 characters'),
});

router.use(protect);

// Community CRUD
router.get('/', communityController.getAllCommunities);
router.post('/', authorize('MENTOR'), validate(createCommunitySchema), communityController.createCommunity);
router.get('/:communityId', communityController.getCommunityById);

// Membership
router.post('/:communityId/join', communityController.joinCommunity);
router.delete('/:communityId/leave', communityController.leaveCommunity);

// Messages
router.get('/:communityId/messages', communityController.getCommunityMessages);
router.post('/:communityId/messages', validate(communityMessageSchema), communityController.createCommunityMessage);

module.exports = router;
