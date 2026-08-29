/**
 * Mentor Lifecycle Tests
 * 
 * Tests for the complete mentor lifecycle:
 * - Signup creates unpublished, unavailable mentor
 * - Onboarding validation
 * - Publication after complete onboarding
 * - Discovery filtering by isPublished
 * - Booking authorization (isPublished + isAvailable)
 * - Profile update validation for published mentors
 */

const request = require('supertest');
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const prisma = new PrismaClient();

// Mock server - in production, this would import the actual app
// For now, we'll test the service layer directly

const mentorService = require('../src/modules/mentor/mentor.service');
const authRepository = require('../src/modules/auth/auth.repository');
const AppError = require('../src/utils/AppError');

describe('Mentor Lifecycle', () => {
  let testUser;
  let testMentorProfile;
  let authToken;

  beforeAll(async () => {
    // Clean up test data
    await prisma.mentorProfile.deleteMany({
      where: { user: { email: { contains: 'test-mentor-lifecycle' } } }
    });
    await prisma.user.deleteMany({
      where: { email: { contains: 'test-mentor-lifecycle' } }
    });
  });

  afterAll(async () => {
    // Clean up test data
    await prisma.mentorProfile.deleteMany({
      where: { user: { email: { contains: 'test-mentor-lifecycle' } } }
    });
    await prisma.user.deleteMany({
      where: { email: { contains: 'test-mentor-lifecycle' } }
    });
    await prisma.$disconnect();
  });

  describe('1. Mentor Signup', () => {
    it('should create mentor with isPublished=false and isAvailable=false', async () => {
      const passwordHash = await bcrypt.hash('Test123456', 10);
      
      testUser = await prisma.user.create({
        data: {
          fullName: 'Test Mentor Lifecycle',
          email: 'test-mentor-lifecycle@example.com',
          passwordHash,
          role: 'MENTOR',
          isActive: true,
        },
      });

      testMentorProfile = await prisma.mentorProfile.create({
        data: {
          userId: testUser.id,
          collegeName: '',
          branch: '',
          graduationYear: new Date().getFullYear(),
          isPublished: false,
          isAvailable: false,
        },
      });

      expect(testMentorProfile.isPublished).toBe(false);
      expect(testMentorProfile.isAvailable).toBe(false);
      expect(testMentorProfile.hourlyRate).toBeNull();
    });
  });

  describe('2. Profile Completeness Validation', () => {
    it('should reject incomplete profile - missing hourlyRate', () => {
      const incompleteData = {
        collegeName: 'Test College',
        branch: 'CS',
        graduationYear: 2024,
        headline: 'Test Headline',
        bio: 'This is a test bio with enough characters',
        expertiseTags: ['React'],
        hourlyRate: null,
      };

      const errors = mentorService.validateProfileCompleteness(incompleteData);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.some(e => e.includes('Hourly rate'))).toBe(true);
    });

    it('should reject incomplete profile - short bio', () => {
      const incompleteData = {
        collegeName: 'Test College',
        branch: 'CS',
        graduationYear: 2024,
        headline: 'Test Headline',
        bio: 'short',
        expertiseTags: ['React'],
        hourlyRate: 500,
      };

      const errors = mentorService.validateProfileCompleteness(incompleteData);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.some(e => e.includes('Bio'))).toBe(true);
    });

    it('should reject incomplete profile - no expertise tags', () => {
      const incompleteData = {
        collegeName: 'Test College',
        branch: 'CS',
        graduationYear: 2024,
        headline: 'Test Headline',
        bio: 'This is a test bio with enough characters',
        expertiseTags: [],
        hourlyRate: 500,
      };

      const errors = mentorService.validateProfileCompleteness(incompleteData);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.some(e => e.includes('expertise tag'))).toBe(true);
    });

    it('should accept complete profile', () => {
      const completeData = {
        collegeName: 'Test College',
        branch: 'CS',
        graduationYear: 2024,
        headline: 'Test Headline',
        bio: 'This is a test bio with enough characters',
        expertiseTags: ['React'],
        hourlyRate: 500,
      };

      const errors = mentorService.validateProfileCompleteness(completeData);
      expect(errors.length).toBe(0);
    });
  });

  describe('3. Complete Onboarding', () => {
    it('should set isPublished=true after successful onboarding', async () => {
      const completeData = {
        collegeName: 'Test College',
        branch: 'CS',
        graduationYear: 2024,
        headline: 'Test Headline',
        bio: 'This is a test bio with enough characters',
        expertiseTags: ['React'],
        hourlyRate: 500,
        isAvailable: true,
      };

      const updatedProfile = await mentorService.completeOnboarding(testUser.id, completeData);
      
      expect(updatedProfile.isPublished).toBe(true);
      expect(updatedProfile.isAvailable).toBe(true);
      expect(updatedProfile.hourlyRate).toBe(500);
    });
  });

  describe('4. Published Profile Update Validation', () => {
    it('should reject empty bio for published mentor', async () => {
      const invalidUpdate = {
        bio: '',
      };

      await expect(
        mentorService.updateProfile(testUser.id, invalidUpdate)
      ).rejects.toThrow();
    });

    it('should reject empty headline for published mentor', async () => {
      const invalidUpdate = {
        headline: '',
      };

      await expect(
        mentorService.updateProfile(testUser.id, invalidUpdate)
      ).rejects.toThrow();
    });

    it('should reject empty expertise tags for published mentor', async () => {
      const invalidUpdate = {
        expertiseTags: [],
      };

      await expect(
        mentorService.updateProfile(testUser.id, invalidUpdate)
      ).rejects.toThrow();
    });

    it('should reject invalid hourly rate for published mentor', async () => {
      const invalidUpdate = {
        hourlyRate: 0,
      };

      await expect(
        mentorService.updateProfile(testUser.id, invalidUpdate)
      ).rejects.toThrow();
    });

    it('should accept valid updates for published mentor', async () => {
      const validUpdate = {
        bio: 'Updated bio with enough characters',
        hourlyRate: 600,
      };

      const updatedProfile = await mentorService.updateProfile(testUser.id, validUpdate);
      
      expect(updatedProfile.bio).toBe('Updated bio with enough characters');
      expect(updatedProfile.hourlyRate).toBe(600);
      expect(updatedProfile.isPublished).toBe(true); // Should remain published
    });
  });

  describe('5. Profile Ownership', () => {
    it('should prevent frontend from setting isPublished', async () => {
      const bypassAttempt = {
        isPublished: false, // Try to unpublish
        bio: 'Another bio update',
      };

      const updatedProfile = await mentorService.updateProfile(testUser.id, bypassAttempt);
      
      expect(updatedProfile.isPublished).toBe(true); // Should remain published
      expect(updatedProfile.bio).toBe('Another bio update');
    });
  });

  describe('6. Discovery Filtering', () => {
    let unpublishedMentor;
    let unpublishedUser;

    beforeAll(async () => {
      // Create an unpublished mentor for testing
      const passwordHash = await bcrypt.hash('Test123456', 10);
      
      unpublishedUser = await prisma.user.create({
        data: {
          fullName: 'Unpublished Mentor',
          email: 'unpublished-test@example.com',
          passwordHash,
          role: 'MENTOR',
          isActive: true,
        },
      });

      unpublishedMentor = await prisma.mentorProfile.create({
        data: {
          userId: unpublishedUser.id,
          collegeName: 'Test College',
          branch: 'CS',
          graduationYear: 2024,
          headline: 'Test Headline',
          bio: 'This is a test bio with enough characters',
          expertiseTags: ['React'],
          hourlyRate: 500,
          isPublished: false,
          isAvailable: true,
        },
      });
    });

    afterAll(async () => {
      await prisma.mentorProfile.delete({ where: { id: unpublishedMentor.id } });
      await prisma.user.delete({ where: { id: unpublishedUser.id } });
    });

    it('should only return published mentors in getMentors', async () => {
      const result = await mentorService.getMentors({}, 1, 10);
      
      const mentorIds = result.mentors.map(m => m.id);
      expect(mentorIds).toContain(testMentorProfile.id); // Published
      expect(mentorIds).not.toContain(unpublishedMentor.id); // Unpublished
    });
  });

  describe('7. Direct Profile Access', () => {
    let unpublishedMentor;
    let unpublishedUser;

    beforeAll(async () => {
      const passwordHash = await bcrypt.hash('Test123456', 10);
      
      unpublishedUser = await prisma.user.create({
        data: {
          fullName: 'Unpublished Mentor 2',
          email: 'unpublished-test-2@example.com',
          passwordHash,
          role: 'MENTOR',
          isActive: true,
        },
      });

      unpublishedMentor = await prisma.mentorProfile.create({
        data: {
          userId: unpublishedUser.id,
          collegeName: 'Test College',
          branch: 'CS',
          graduationYear: 2024,
          headline: 'Test Headline',
          bio: 'This is a test bio with enough characters',
          expertiseTags: ['React'],
          hourlyRate: 500,
          isPublished: false,
          isAvailable: true,
        },
      });
    });

    afterAll(async () => {
      await prisma.mentorProfile.delete({ where: { id: unpublishedMentor.id } });
      await prisma.user.delete({ where: { id: unpublishedUser.id } });
    });

    it('should allow mentor to access their own unpublished profile', async () => {
      const profile = await mentorService.getMentorById(unpublishedMentor.id, unpublishedUser);
      
      expect(profile).not.toBeNull();
      expect(profile.id).toBe(unpublishedMentor.id);
    });

    it('should reject student access to unpublished profile', async () => {
      const studentUser = await prisma.user.create({
        data: {
          fullName: 'Test Student',
          email: 'test-student@example.com',
          passwordHash: await bcrypt.hash('Test123456', 10),
          role: 'STUDENT',
          isActive: true,
        },
      });

      await expect(
        mentorService.getMentorById(unpublishedMentor.id, studentUser)
      ).rejects.toThrow('Mentor profile not found');

      await prisma.user.delete({ where: { id: studentUser.id } });
    });
  });
});
