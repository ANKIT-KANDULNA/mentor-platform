const prisma = require('../../db/prisma');
const env = require('../../config/env');
const authRepo = require('./auth.repository');
const { hashPassword, comparePassword } = require('../../utils/hash');
const {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  parseDurationMs,
} = require('../../utils/token');
const AppError = require('../../utils/AppError');

const signup = async ({ fullName, email, password, role }) => {
  const existing = await authRepo.findUserByEmail(email);
  if (existing) {
    throw new AppError('Email already registered', 409);
  }

  const passwordHash = await hashPassword(password);

  try {
    return await authRepo.createUserWithProfile({
      fullName,
      email,
      passwordHash,
      role,
    });
  } catch (err) {
    if (err.code === 'P2002') {
      throw new AppError('Email already registered', 409);
    }
    throw err;
  }
};

const login = async ({ email, password }) => {
  const user = await authRepo.findUserByEmail(email);
  if (!user || user.deletedAt) {
    throw new AppError('Invalid credentials', 401);
  }

  const isMatch = await comparePassword(password, user.passwordHash);
  if (!isMatch) {
    throw new AppError('Invalid credentials', 401);
  }

  if (!user.isActive) {
    throw new AppError('Account is deactivated', 403);
  }

  const accessToken = generateAccessToken({ id: user.id, role: user.role });
  const refreshToken = generateRefreshToken({ id: user.id });

  const refreshTtlMs = parseDurationMs(env.REFRESH_TOKEN_EXPIRES);
  const expiresAt = new Date(Date.now() + refreshTtlMs);
  await authRepo.saveRefreshToken(user.id, refreshToken, expiresAt);

  return {
    accessToken,
    refreshToken,
    user: {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
    },
  };
};

const refresh = async (refreshToken) => {
  if (!refreshToken) {
    throw new AppError('Refresh token required', 401);
  }

  let decoded;
  try {
    decoded = verifyRefreshToken(refreshToken);
  } catch {
    throw new AppError('Invalid refresh token', 401);
  }

  const refreshTtlMs = parseDurationMs(env.REFRESH_TOKEN_EXPIRES);

  return prisma.$transaction(async (tx) => {
    const tokenRecord = await tx.refreshToken.findUnique({
      where: { token: refreshToken },
      include: {
        user: {
          select: {
            id: true,
            role: true,
            isActive: true,
            deletedAt: true,
          },
        },
      },
    });

    if (!tokenRecord) {
      throw new AppError('Refresh token revoked', 401);
    }

    if (tokenRecord.isRevoked) {
      throw new AppError('Refresh token already revoked', 401);
    }

    if (tokenRecord.expiresAt < new Date()) {
      throw new AppError('Refresh token expired', 401);
    }

    const user = tokenRecord.user;
    if (!user || user.deletedAt || !user.isActive || user.id !== decoded.id) {
      throw new AppError('Account is deactivated', 403);
    }

    // Atomic compare-and-revoke prevents concurrent rotation races
    const revoked = await tx.refreshToken.updateMany({
      where: { token: refreshToken, isRevoked: false },
      data: { isRevoked: true },
    });

    if (revoked.count === 0) {
      throw new AppError('Refresh token already revoked', 401);
    }

    const newAccessToken = generateAccessToken({ id: user.id, role: user.role });
    const newRefreshToken = generateRefreshToken({ id: user.id });

    await tx.refreshToken.create({
      data: {
        userId: user.id,
        token: newRefreshToken,
        expiresAt: new Date(Date.now() + refreshTtlMs),
      },
    });

    return { accessToken: newAccessToken, refreshToken: newRefreshToken };
  });
};

const logout = async (refreshToken) => {
  if (refreshToken) {
    await authRepo.revokeRefreshToken(refreshToken).catch(() => null);
  }
};

const getMe = async (userId) => {
  const user = await authRepo.findUserById(userId);
  if (!user || !user.isActive) {
    throw new AppError('User not found or deactivated', 401);
  }
  return user;
};

module.exports = { signup, login, refresh, logout, getMe };
