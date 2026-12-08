const prisma = require('../db/prisma');
const { verifyAccessToken } = require('../utils/token');
const AppError = require('../utils/AppError');

const extractBearerToken = (authHeader) => {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  return authHeader.slice(7).trim() || null;
};

const verifyActiveUser = async (decoded) => {
  const user = await prisma.user.findUnique({
    where: { id: decoded.id },
    select: { id: true, role: true, isActive: true, deletedAt: true },
  });

  if (!user || user.deletedAt) {
    throw new AppError('User account no longer exists', 401);
  }
  if (!user.isActive) {
    throw new AppError('Account is deactivated', 403);
  }

  return { id: user.id, role: user.role };
};

const protect = async (req, res, next) => {
  try {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      throw new AppError('Authentication required', 401);
    }

    const decoded = verifyAccessToken(token);
    req.user = await verifyActiveUser(decoded);
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError') {
      return next(new AppError('Invalid token', 401));
    }
    if (error.name === 'TokenExpiredError') {
      return next(new AppError('Token expired - please refresh', 401));
    }
    next(error);
  }
};

const optionalProtect = async (req, res, next) => {
  try {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      return next();
    }
    const decoded = verifyAccessToken(token);
    req.user = await verifyActiveUser(decoded);
    next();
  } catch {
    // Optional auth treats invalid/expired token as anonymous viewer
    next();
  }
};

module.exports = { protect, optionalProtect };
