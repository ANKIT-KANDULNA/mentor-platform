/**
 * Idempotent Demo Data Seed Script
 *
 * Usage (from backend/):
 *   DEMO_PASSWORD="YourStrongPassword1" node scripts/seed-demo.js
 *
 * Creates or updates:
 *   - 1 published, available MENTOR (with weekly availability windows + a community)
 *   - 1 STUDENT
 *   - 1 conversation with starter messages
 *   - 1 joinable SCHEDULED session right now (or configurable offset) for immediate demo
 */
require('dotenv').config();
const prisma = require('../src/db/prisma');
const { hashPassword } = require('../src/utils/hash');
const { seedDefaultCommunity } = require('../src/db/seed');

const DEMO_PASSWORD = process.env.DEMO_PASSWORD;
if (!DEMO_PASSWORD || DEMO_PASSWORD.length < 8) {
  console.error('❌ Please provide DEMO_PASSWORD env var (min 8 chars, e.g. DEMO_PASSWORD="DemoPass123").');
  process.exit(1);
}

const MENTOR_EMAIL = process.env.DEMO_MENTOR_EMAIL || 'demo.mentor@mentormatch.local';
const STUDENT_EMAIL = process.env.DEMO_STUDENT_EMAIL || 'demo.student@mentormatch.local';

async function upsertUser({ fullName, email, role, passwordHash }) {
  return prisma.user.upsert({
    where: { email },
    update: { fullName, isActive: true, deletedAt: null },
    create: {
      fullName,
      email,
      passwordHash,
      role,
      isActive: true,
      isVerified: true,
    },
  });
}

async function main() {
  const passwordHash = await hashPassword(DEMO_PASSWORD);

  const mentorUser = await upsertUser({
    fullName: 'Aarav Sharma (Demo Mentor)',
    email: MENTOR_EMAIL,
    role: 'MENTOR',
    passwordHash,
  });

  const studentUser = await upsertUser({
    fullName: 'Priya Verma (Demo Student)',
    email: STUDENT_EMAIL,
    role: 'STUDENT',
    passwordHash,
  });

  await Promise.all([
    prisma.userSettings.upsert({
      where: { userId: mentorUser.id },
      update: {},
      create: { userId: mentorUser.id },
    }),
    prisma.userSettings.upsert({
      where: { userId: studentUser.id },
      update: {},
      create: { userId: studentUser.id },
    }),
    prisma.studentProfile.upsert({
      where: { userId: studentUser.id },
      update: {
        currentClass: 'Final Year B.Tech',
        interestedBranch: 'Computer Science',
        targetExam: 'Software Engineering Placements',
        city: 'Bengaluru',
      },
      create: {
        userId: studentUser.id,
        currentClass: 'Final Year B.Tech',
        interestedBranch: 'Computer Science',
        targetExam: 'Software Engineering Placements',
        city: 'Bengaluru',
      },
    }),
  ]);

  const mentorProfile = await prisma.mentorProfile.upsert({
    where: { userId: mentorUser.id },
    update: {
      collegeName: 'IIT Delhi',
      branch: 'Computer Science',
      graduationYear: 2021,
      headline: 'Senior Software Engineer · Distributed Systems & React',
      bio: 'Helping students master system design, data structures, and production React/Node.js engineering.',
      expertiseTags: ['System Design', 'React', 'Node.js', 'DSA'],
      hourlyRate: 800,
      isPublished: true,
      isAvailable: true,
    },
    create: {
      userId: mentorUser.id,
      collegeName: 'IIT Delhi',
      branch: 'Computer Science',
      graduationYear: 2021,
      headline: 'Senior Software Engineer · Distributed Systems & React',
      bio: 'Helping students master system design, data structures, and production React/Node.js engineering.',
      expertiseTags: ['System Design', 'React', 'Node.js', 'DSA'],
      hourlyRate: 800,
      isPublished: true,
      isAvailable: true,
    },
  });

  // Ensure weekly availability windows (Mon-Sun 09:00-22:00 IST) exist idempotently
  const existingAvail = await prisma.mentorAvailability.findMany({
    where: { mentorProfileId: mentorProfile.id },
  });
  if (existingAvail.length === 0) {
    await prisma.mentorAvailability.createMany({
      data: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        mentorProfileId: mentorProfile.id,
        dayOfWeek,
        startTime: '09:00',
        endTime: '22:00',
      })),
    });
  }

  // Ensure General community exists and both demo accounts are members
  const general = await seedDefaultCommunity(prisma, mentorUser);
  if (general) {
    for (const u of [mentorUser, studentUser]) {
      await prisma.communityMember.upsert({
        where: { userId_communityId: { userId: u.id, communityId: general.id } },
        update: {},
        create: {
          userId: u.id,
          communityId: general.id,
          role: u.id === general.creatorId ? 'OWNER' : 'MEMBER',
        },
      });
    }
  }

  // Ensure 1:1 conversation exists idempotently
  const [userAId, userBId] =
    studentUser.id < mentorUser.id ? [studentUser.id, mentorUser.id] : [mentorUser.id, studentUser.id];
  const conversation = await prisma.conversation.upsert({
    where: { userAId_userBId: { userAId, userBId } },
    update: {},
    create: {
      userAId,
      userBId,
      lastMessage: 'Hi Aarav! Looking forward to our mock interview session.',
      lastMsgAt: new Date(),
    },
  });

  const existingMessages = await prisma.message.count({ where: { conversationId: conversation.id } });
  if (existingMessages === 0) {
    await prisma.message.create({
      data: {
        conversationId: conversation.id,
        senderId: studentUser.id,
        content: 'Hi Aarav! Looking forward to our mock interview session.',
      },
    });
  }

  // Ensure a joinable SCHEDULED session exists (starting 5 minutes ago, 90 min window)
  const activeWindowStart = new Date(Date.now() - 5 * 60 * 1000);
  const existingDemoSession = await prisma.session.findFirst({
    where: {
      creatorId: studentUser.id,
      mentorProfileId: mentorProfile.id,
      title: 'Live Interview Demo: System Design & React',
      status: { in: ['SCHEDULED', 'LIVE'] },
    },
  });

  if (!existingDemoSession) {
    await prisma.session.create({
      data: {
        title: 'Live Interview Demo: System Design & React',
        description: 'Ready-to-join demonstration session.',
        type: 'ONE_TO_ONE',
        scheduledAt: activeWindowStart,
        durationMinutes: 90,
        maxParticipants: 2,
        status: 'SCHEDULED',
        creatorId: studentUser.id,
        mentorProfileId: mentorProfile.id,
      },
    });
  }

  console.log('✅ Idempotent demo data ready:');
  console.log(`   Mentor email:  ${MENTOR_EMAIL}`);
  console.log(`   Student email: ${STUDENT_EMAIL}`);
  console.log(`   MentorProfile ID: ${mentorProfile.id}`);
}

main()
  .catch((err) => {
    console.error('❌ Demo seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
