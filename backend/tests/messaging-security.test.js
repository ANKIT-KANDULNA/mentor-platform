const request = require('supertest');
const { PrismaClient } = require('@prisma/client');
const app = require('../src/app');
const { generateAccessToken } = require('../src/utils/token');
const communityService = require('../src/modules/community/community.service');
const AppError = require('../src/utils/AppError');
const { redisClient } = require('../src/redis/client');

const prisma = new PrismaClient();

describe('Messaging & Authorization Security Tests', () => {
  let mentorUser;
  let studentUser;
  let otherStudentUser;
  let testCommunity;
  let mentorToken;
  let studentToken;

  beforeAll(async () => {
    // Connect Redis if not connected
    if (!redisClient.isOpen) {
      await redisClient.connect();
    }

    // Cleanup test data in correct dependency order
    await prisma.notification.deleteMany({});
    await prisma.communityMessage.deleteMany({});
    await prisma.communityMember.deleteMany({});
    await prisma.community.deleteMany({});
    await prisma.message.deleteMany({});
    await prisma.conversation.deleteMany({});
    await prisma.user.deleteMany({
      where: { email: { contains: 'test-sec' } }
    });

    // Create mentor user
    mentorUser = await prisma.user.create({
      data: {
        fullName: 'Test Sec Mentor',
        email: 'test-sec-mentor@example.com',
        passwordHash: 'dummy',
        role: 'MENTOR',
        isActive: true,
      }
    });
    mentorToken = generateAccessToken({ id: mentorUser.id, role: mentorUser.role });

    // Create student user
    studentUser = await prisma.user.create({
      data: {
        fullName: 'Test Sec Student',
        email: 'test-sec-student@example.com',
        passwordHash: 'dummy',
        role: 'STUDENT',
        isActive: true,
      }
    });
    studentToken = generateAccessToken({ id: studentUser.id, role: studentUser.role });

    // Create another student user
    otherStudentUser = await prisma.user.create({
      data: {
        fullName: 'Test Sec Student 2',
        email: 'test-sec-student2@example.com',
        passwordHash: 'dummy',
        role: 'STUDENT',
        isActive: true,
      }
    });

    // Create a community owned by the mentor
    testCommunity = await communityService.createCommunity({
      name: 'Test Sec Community',
      description: 'Test Community Description',
      creatorId: mentorUser.id,
      slug: 'test-sec-community-slug',
    });
  });

  afterAll(async () => {
    // Cleanup test data in correct dependency order
    await prisma.notification.deleteMany({});
    await prisma.communityMessage.deleteMany({});
    await prisma.communityMember.deleteMany({});
    await prisma.community.deleteMany({});
    await prisma.message.deleteMany({});
    await prisma.conversation.deleteMany({});
    await prisma.user.deleteMany({
      where: { email: { contains: 'test-sec' } }
    });
    await prisma.$disconnect();

    if (redisClient.isOpen) {
      await redisClient.disconnect();
    }
  });

  describe('1. Community Membership for Messaging', () => {
    it('should reject community message sending from non-members', async () => {
      await expect(
        communityService.createCommunityMessage({
          communityId: testCommunity.id,
          senderId: studentUser.id,
          content: 'Hello World',
        })
      ).rejects.toThrow('You must join this community to send messages');
    });

    it('should allow message sending once joined', async () => {
      // Join community
      await communityService.joinCommunity(studentUser.id, testCommunity.id);

      const msg = await communityService.createCommunityMessage({
        communityId: testCommunity.id,
        senderId: studentUser.id,
        content: 'Hello Member',
      });

      expect(msg.id).toBeDefined();
      expect(msg.content).toBe('Hello Member');
      expect(msg.senderId).toBe(studentUser.id);
    });
  });

  describe('2. Direct Message Notification Isolation', () => {
    it('should isolate notification to recipient user only', async () => {
      // Find or create conversation
      const conversation = await prisma.conversation.create({
        data: {
          userAId: studentUser.id,
          userBId: mentorUser.id,
        }
      });

      // Clear notifications
      await prisma.notification.deleteMany({});

      // Student A sends message to Mentor B via HTTP POST
      const response = await request(app)
        .post(`/api/v1/chats/conversations/${conversation.id}/messages`)
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ content: 'Secret message to Mentor B' });

      expect(response.status).toBe(201);

      // Wait a short time for the non-blocking notification generation to write to DB
      await new Promise((resolve) => setTimeout(resolve, 200));

      // Check database notifications
      const notifications = await prisma.notification.findMany({});
      
      // Expect exactly one notification for Mentor B and ZERO for Student A
      expect(notifications.length).toBe(1);
      expect(notifications[0].userId).toBe(mentorUser.id);
      expect(notifications[0].type).toBe('MESSAGE');
      
      const studentNotifications = notifications.filter(n => n.userId === studentUser.id);
      expect(studentNotifications.length).toBe(0);
    });
  });
});
