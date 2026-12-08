const express = require('express');
const router = express.Router();
const sessionController = require('./session.controller');
const { protect } = require('../../middleware/auth.middleware');
const { validate } = require('../../middleware/validate.middleware');
const { createSessionSchema, updateSessionStatusSchema } = require('../../validators/session.validator');

router.use(protect);

router.post('/', validate(createSessionSchema), sessionController.createSession);
router.get('/', sessionController.getSessions);
router.get('/:sessionId', sessionController.getSessionById);
router.post('/:sessionId/join', sessionController.joinSession);
router.post('/:sessionId/leave', sessionController.leaveSession);
router.patch('/:sessionId/status', validate(updateSessionStatusSchema), sessionController.updateSessionStatus);

module.exports = router;
