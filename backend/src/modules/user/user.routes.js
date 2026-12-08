const express = require('express');
const router = express.Router();
const userController = require('./user.controller');
const { protect } = require('../../middleware/auth.middleware');
const { validate } = require('../../middleware/validate.middleware');
const { updateUserProfileSchema, updateUserSettingsSchema } = require('../../validators/user.validator');

router.use(protect);

router.get('/profile', userController.getProfile);
router.patch('/profile', validate(updateUserProfileSchema), userController.updateProfile);
router.patch('/settings', validate(updateUserSettingsSchema), userController.updateSettings);
router.delete('/', userController.deactivateAccount);

module.exports = router;
