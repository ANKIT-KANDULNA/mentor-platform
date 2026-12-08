const { standardLimiter, authLimiter, refreshLimiter } = require('../config/rateLimit');

module.exports = {
  standardLimiter,
  authLimiter,
  refreshLimiter,
};
