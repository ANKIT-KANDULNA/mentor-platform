const prisma = require('../../db/prisma');

/**
 * Get call history for the logged-in user.
 * Returns calls they initiated OR received, newest first.
 */
const getCallHistory = async (userId, page = 1, limit = 20) => {
  const skip = (page - 1) * limit;

  const [calls, total] = await Promise.all([
    prisma.callLog.findMany({
      where: {
        OR: [{ callerId: userId }, { calleeId: userId }],
      },
      include: {
        caller: { select: { id: true, fullName: true } },
        callee: { select: { id: true, fullName: true } },
      },
      orderBy: { startedAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.callLog.count({
      where: {
        OR: [{ callerId: userId }, { calleeId: userId }],
      },
    }),
  ]);

  return { calls, total };
};

module.exports = { getCallHistory };
