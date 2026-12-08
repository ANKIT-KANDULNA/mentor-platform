/**
 * Review Service Tests
 *
 * Tests for review service functionality:
 * - Invalid rating validation
 * - Duplicate concurrent reviews
 * - No completed session requirement
 * - Successful review creation
 * - Rating aggregation
 */

const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");
const reviewService = require("../src/modules/review/review.service");
const AppError = require("../src/utils/AppError");

const prisma = new PrismaClient();

describe("Review Service", () => {
  let testStudent;
  let testMentor;
  let testMentorProfile;
  let testSession;

  beforeAll(async () => {
    // Clean up test data
    await prisma.mentorReview.deleteMany({
      where: { author: { email: { contains: "test-review" } } },
    });
    await prisma.session.deleteMany({
      where: { creator: { email: { contains: "test-review" } } },
    });
    await prisma.mentorProfile.deleteMany({
      where: { user: { email: { contains: "test-review-mentor" } } },
    });
    await prisma.user.deleteMany({
      where: { email: { contains: "test-review" } },
    });

    // Create test student
    const studentPasswordHash = await bcrypt.hash("Test123456", 10);
    testStudent = await prisma.user.create({
      data: {
        fullName: "Test Review Student",
        email: "test-review-student@example.com",
        passwordHash: studentPasswordHash,
        role: "STUDENT",
        isActive: true,
      },
    });

    // Create test mentor user
    const mentorPasswordHash = await bcrypt.hash("Test123456", 10);
    const testMentorUser = await prisma.user.create({
      data: {
        fullName: "Test Review Mentor",
        email: "test-review-mentor@example.com",
        passwordHash: mentorPasswordHash,
        role: "MENTOR",
        isActive: true,
      },
    });

    // Create mentor profile
    testMentorProfile = await prisma.mentorProfile.create({
      data: {
        userId: testMentorUser.id,
        collegeName: "IIT Test",
        branch: "CS",
        graduationYear: 2023,
        headline: "Senior Mentor",
        bio: "Test mentor bio for review testing",
        expertiseTags: ["test"],
        hourlyRate: 500,
        isPublished: true,
        isAvailable: true,
        avgRating: 0,
        ratingCount: 0,
      },
    });

    testMentor = { ...testMentorUser, id: testMentorUser.id };

    // Create completed session
    testSession = await prisma.session.create({
      data: {
        title: "Test Session",
        description: "Test session description",
        creatorId: testStudent.id,
        mentorProfileId: testMentorProfile.id,
        status: "COMPLETED",
        scheduledAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
        type: "ONE_TO_ONE",
      },
    });
  });

  afterAll(async () => {
    // Clean up test data
    await prisma.mentorReview.deleteMany({
      where: { author: { email: { contains: "test-review" } } },
    });
    await prisma.session.deleteMany({
      where: { creator: { email: { contains: "test-review" } } },
    });
    await prisma.mentorProfile.deleteMany({
      where: { user: { email: { contains: "test-review-mentor" } } },
    });
    await prisma.user.deleteMany({
      where: { email: { contains: "test-review" } },
    });
    await prisma.$disconnect();
  });

  describe("Invalid Rating Validation", () => {
    it("should reject rating below 1", async () => {
      await expect(
        reviewService.createReview(testStudent, {
          mentorProfileId: testMentorProfile.id,
          rating: 0,
          comment: "Test comment",
        })
      ).rejects.toThrow("Rating must be at least 1");
    });

    it("should reject rating above 5", async () => {
      await expect(
        reviewService.createReview(testStudent, {
          mentorProfileId: testMentorProfile.id,
          rating: 6,
          comment: "Test comment",
        })
      ).rejects.toThrow("Rating must be at most 5");
    });

    it("should reject non-integer rating", async () => {
      await expect(
        reviewService.createReview(testStudent, {
          mentorProfileId: testMentorProfile.id,
          rating: 3.5,
          comment: "Test comment",
        })
      ).rejects.toThrow();
    });

    it("should reject oversized comment", async () => {
      const longComment = "a".repeat(1001);
      await expect(
        reviewService.createReview(testStudent, {
          mentorProfileId: testMentorProfile.id,
          rating: 5,
          comment: longComment,
        })
      ).rejects.toThrow("Comment must be less than 1000 characters");
    });

    it("should reject invalid UUID", async () => {
      await expect(
        reviewService.createReview(testStudent, {
          mentorProfileId: "invalid-uuid",
          rating: 5,
          comment: "Test comment",
        })
      ).rejects.toThrow("Invalid mentor profile ID");
    });
  });

  describe("No Completed Session", () => {
    it("should reject review without completed session", async () => {
      // Create a new mentor profile without completed session
      const otherMentorUser = await prisma.user.create({
        data: {
          fullName: "Other Test Mentor",
          email: "other-test-mentor@example.com",
          passwordHash: await bcrypt.hash("Test123456", 10),
          role: "MENTOR",
          isActive: true,
        },
      });

      const otherMentorProfile = await prisma.mentorProfile.create({
        data: {
          userId: otherMentorUser.id,
          bio: "Other test mentor bio",
          expertise: ["test"],
          hourlyRate: 50,
          avgRating: 0,
          ratingCount: 0,
        },
      });

      await expect(
        reviewService.createReview(testStudent, {
          mentorProfileId: otherMentorProfile.id,
          rating: 5,
          comment: "Test comment",
        })
      ).rejects.toThrow("You can only review mentors after completing a session with them");

      // Cleanup
      await prisma.mentorProfile.delete({ where: { id: otherMentorProfile.id } });
      await prisma.user.delete({ where: { id: otherMentorUser.id } });
    });
  });

  describe("Self Review Prevention", () => {
    it("should reject mentor reviewing themselves", async () => {
      await expect(
        reviewService.createReview(testMentor, {
          mentorProfileId: testMentorProfile.id,
          rating: 5,
          comment: "Test comment",
        })
      ).rejects.toThrow("Cannot review yourself");
    });
  });

  describe("Duplicate Concurrent Reviews", () => {
    it("should handle concurrent duplicate review attempts", async () => {
      // Create a fresh mentor profile for this test
      const concurrentMentorUser = await prisma.user.create({
        data: {
          fullName: "Concurrent Test Mentor",
          email: "concurrent-test-mentor@example.com",
          passwordHash: await bcrypt.hash("Test123456", 10),
          role: "MENTOR",
          isActive: true,
        },
      });

      const concurrentMentorProfile = await prisma.mentorProfile.create({
        data: {
          userId: concurrentMentorUser.id,
          bio: "Concurrent test mentor bio",
          expertise: ["test"],
          hourlyRate: 50,
          avgRating: 0,
          ratingCount: 0,
        },
      });

      // Create completed session
      await prisma.session.create({
        data: {
          title: "Concurrent Test Session",
          description: "Concurrent test session",
          creatorId: testStudent.id,
          mentorProfileId: concurrentMentorProfile.id,
          status: "COMPLETED",
          scheduledAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
          type: "ONE_TO_ONE",
        },
      });

      // Simulate concurrent review attempts
      const review1 = reviewService.createReview(testStudent, {
        mentorProfileId: concurrentMentorProfile.id,
        rating: 5,
        comment: "First review",
      });

      const review2 = reviewService.createReview(testStudent, {
        mentorProfileId: concurrentMentorProfile.id,
        rating: 4,
        comment: "Second review",
      });

      const results = await Promise.allSettled([review1, review2]);

      const successCount = results.filter((r) => r.status === "fulfilled").length;
      const failureCount = results.filter((r) => r.status === "rejected").length;

      // Exactly one should succeed and one should fail
      expect(successCount).toBe(1);
      expect(failureCount).toBe(1);

      // The failed one should be due to duplicate review
      const failedResult = results.find((r) => r.status === "rejected");
      expect(failedResult.reason.message).toContain("already reviewed");

      // Cleanup
      await prisma.mentorReview.deleteMany({
        where: { mentorProfileId: concurrentMentorProfile.id },
      });
      await prisma.session.deleteMany({
        where: { mentorProfileId: concurrentMentorProfile.id },
      });
      await prisma.mentorProfile.delete({ where: { id: concurrentMentorProfile.id } });
      await prisma.user.delete({ where: { id: concurrentMentorUser.id } });
    });
  });

  describe("Successful Review Creation", () => {
    it("should successfully create a valid review", async () => {
      const review = await reviewService.createReview(testStudent, {
        mentorProfileId: testMentorProfile.id,
        rating: 5,
        comment: "Excellent mentor!",
      });

      expect(review).toHaveProperty("id");
      expect(review.rating).toBe(5);
      expect(review.comment).toBe("Excellent mentor!");
      expect(review.authorId).toBe(testStudent.id);
      expect(review.mentorProfileId).toBe(testMentorProfile.id);
    });

    it("should handle review without comment", async () => {
      // Create another mentor for no-comment test
      const noCommentMentorUser = await prisma.user.create({
        data: {
          fullName: "No Comment Test Mentor",
          email: "no-comment-mentor@example.com",
          passwordHash: await bcrypt.hash("Test123456", 10),
          role: "MENTOR",
          isActive: true,
        },
      });

      const noCommentMentorProfile = await prisma.mentorProfile.create({
        data: {
          userId: noCommentMentorUser.id,
          bio: "No comment test mentor bio",
          expertise: ["test"],
          hourlyRate: 50,
          avgRating: 0,
          ratingCount: 0,
        },
      });

      // Create completed session
      await prisma.session.create({
        data: {
          title: "No Comment Test Session",
          description: "No comment test session",
          creatorId: testStudent.id,
          mentorProfileId: noCommentMentorProfile.id,
          status: "COMPLETED",
          scheduledAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
          type: "ONE_TO_ONE",
        },
      });

      const review = await reviewService.createReview(testStudent, {
        mentorProfileId: noCommentMentorProfile.id,
        rating: 4,
        comment: null,
      });

      expect(review.rating).toBe(4);
      expect(review.comment).toBeNull();

      // Cleanup
      await prisma.mentorReview.deleteMany({
        where: { mentorProfileId: noCommentMentorProfile.id },
      });
      await prisma.session.deleteMany({
        where: { mentorProfileId: noCommentMentorProfile.id },
      });
      await prisma.mentorProfile.delete({ where: { id: noCommentMentorProfile.id } });
      await prisma.user.delete({ where: { id: noCommentMentorUser.id } });
    });
  });

  describe("Rating Aggregation", () => {
    it("should correctly calculate average rating", async () => {
      // Create a fresh mentor for aggregation test
      const aggMentorUser = await prisma.user.create({
        data: {
          fullName: "Aggregation Test Mentor",
          email: "agg-test-mentor@example.com",
          passwordHash: await bcrypt.hash("Test123456", 10),
          role: "MENTOR",
          isActive: true,
        },
      });

      const aggMentorProfile = await prisma.mentorProfile.create({
        data: {
          userId: aggMentorUser.id,
          bio: "Aggregation test mentor bio",
          expertise: ["test"],
          hourlyRate: 50,
          avgRating: 0,
          ratingCount: 0,
        },
      });

      // Create completed session
      await prisma.session.create({
        data: {
          title: "Aggregation Test Session",
          description: "Aggregation test session",
          creatorId: testStudent.id,
          mentorProfileId: aggMentorProfile.id,
          status: "COMPLETED",
          scheduledAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
          type: "ONE_TO_ONE",
        },
      });

      // Create multiple reviews
      await reviewService.createReview(testStudent, {
        mentorProfileId: aggMentorProfile.id,
        rating: 5,
        comment: "Great!",
      });

      // Create another student for multiple reviews
      const otherStudent = await prisma.user.create({
        data: {
          fullName: "Other Test Student",
          email: "other-test-student@example.com",
          passwordHash: await bcrypt.hash("Test123456", 10),
          role: "STUDENT",
          isActive: true,
        },
      });

      // Create completed session for other student
      await prisma.session.create({
        data: {
          title: "Other Student Session",
          description: "Other student session",
          creatorId: otherStudent.id,
          mentorProfileId: aggMentorProfile.id,
          status: "COMPLETED",
          scheduledAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
          type: "ONE_TO_ONE",
        },
      });

      await reviewService.createReview(otherStudent, {
        mentorProfileId: aggMentorProfile.id,
        rating: 3,
        comment: "Okay",
      });

      // Check mentor profile stats
      const updatedProfile = await prisma.mentorProfile.findUnique({
        where: { id: aggMentorProfile.id },
      });

      expect(updatedProfile.ratingCount).toBe(2);
      expect(updatedProfile.avgRating).toBe(4.0); // (5 + 3) / 2 = 4

      // Cleanup
      await prisma.mentorReview.deleteMany({
        where: { mentorProfileId: aggMentorProfile.id },
      });
      await prisma.session.deleteMany({
        where: { mentorProfileId: aggMentorProfile.id },
      });
      await prisma.mentorProfile.delete({ where: { id: aggMentorProfile.id } });
      await prisma.user.deleteMany({
        where: { email: { contains: "agg-test-mentor" } },
      });
      await prisma.user.delete({ where: { id: otherStudent.id } });
    });

    it("should maintain consistency between avgRating and ratingCount", async () => {
      // Create a fresh mentor for consistency test
      const consMentorUser = await prisma.user.create({
        data: {
          fullName: "Consistency Test Mentor",
          email: "cons-test-mentor@example.com",
          passwordHash: await bcrypt.hash("Test123456", 10),
          role: "MENTOR",
          isActive: true,
        },
      });

      const consMentorProfile = await prisma.mentorProfile.create({
        data: {
          userId: consMentorUser.id,
          bio: "Consistency test mentor bio",
          expertise: ["test"],
          hourlyRate: 50,
          avgRating: 0,
          ratingCount: 0,
        },
      });

      // Create completed session
      await prisma.session.create({
        data: {
          title: "Consistency Test Session",
          description: "Consistency test session",
          creatorId: testStudent.id,
          mentorProfileId: consMentorProfile.id,
          status: "COMPLETED",
          scheduledAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
          type: "ONE_TO_ONE",
        },
      });

      // Create a review
      await reviewService.createReview(testStudent, {
        mentorProfileId: consMentorProfile.id,
        rating: 4,
        comment: "Good",
      });

      // Verify consistency
      const profile = await prisma.mentorProfile.findUnique({
        where: { id: consMentorProfile.id },
      });

      const reviews = await prisma.mentorReview.findMany({
        where: { mentorProfileId: consMentorProfile.id },
        select: { rating: true },
      });

      const calculatedAvg = reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length;

      expect(profile.ratingCount).toBe(reviews.length);
      expect(profile.avgRating).toBe(parseFloat(calculatedAvg.toFixed(2)));

      // Cleanup
      await prisma.mentorReview.deleteMany({
        where: { mentorProfileId: consMentorProfile.id },
      });
      await prisma.session.deleteMany({
        where: { mentorProfileId: consMentorProfile.id },
      });
      await prisma.mentorProfile.delete({ where: { id: consMentorProfile.id } });
      await prisma.user.delete({ where: { id: consMentorUser.id } });
    });
  });
});
