const express = require('express');
const router = express.Router();
const reviewController = require('./review.controller');
const { protect } = require('../../middleware/auth.middleware');
const { validate } = require('../../middleware/validate.middleware');
const { createReviewSchema } = require('../../validators/review.validator');

router.get('/mentor/:mentorProfileId', reviewController.getReviewsByMentor);
router.post('/', protect, validate(createReviewSchema), reviewController.createReview);

module.exports = router;
