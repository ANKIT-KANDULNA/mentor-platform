const prisma = require('../db/prisma');
const { verifyAccessToken } = require('../utils/token');

const socketAuthMiddleware = async (socket, next) => {
  try {
    const authHeader = socket.handshake.headers?.authorization;
    const headerToken =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : null;
    const token = socket.handshake.auth?.token || headerToken;

    if (!token) {
      return next(new Error('Authentication required'));
    }

    const decoded = verifyAccessToken(token);
    const user = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: { id: true, role: true, isActive: true, deletedAt: true },
    });

    if (!user || user.deletedAt || !user.isActive) {
      return next(new Error('Account is deactivated'));
    }

    socket.data.user = { id: user.id, role: user.role };
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return next(new Error('Token expired'));
    }
    next(new Error('Invalid token'));
  }
};

module.exports = { socketAuthMiddleware };
