const prisma = require('./prisma');

const seedDefaultCommunity = async (dbClient = prisma, preferredUser = null) => {
  try {
    const slug = 'general';
    const existing = await dbClient.community.findUnique({
      where: { slug },
    });

    if (existing) {
      return existing;
    }

    const firstUser =
      preferredUser ||
      (await dbClient.user.findFirst({
        where: { isActive: true, deletedAt: null },
        orderBy: { createdAt: 'asc' },
      }));

    if (!firstUser) {
      console.log('ℹ️ No users found in database. "General" community will be created automatically on first user signup.');
      return null;
    }

    const runSeed = async (tx) => {
      const checkAgain = await tx.community.findUnique({ where: { slug } });
      if (checkAgain) return checkAgain;

      const community = await tx.community.create({
        data: {
          name: 'General',
          slug,
          description: 'General community for all mentors and students',
          creatorId: firstUser.id,
          isPublic: true,
        },
      });

      await tx.communityMember.create({
        data: {
          communityId: community.id,
          userId: firstUser.id,
          role: 'OWNER',
        },
      });
      console.log(`✅ Default "General" community seeded successfully (Creator: ${firstUser.fullName})`);
      return community;
    };

    // If caller already passed a transaction client, use it directly; otherwise wrap in transaction
    if (typeof dbClient.$transaction === 'function') {
      return await dbClient.$transaction(runSeed);
    }
    return await runSeed(dbClient);
  } catch (error) {
    // Handle concurrent first-user race gracefully if unique slug already exists
    if (error.code === 'P2002') {
      return dbClient.community.findUnique({ where: { slug: 'general' } }).catch(() => null);
    }
    console.error('❌ Error seeding default community:', error.message);
    return null;
  }
};

module.exports = { seedDefaultCommunity };
