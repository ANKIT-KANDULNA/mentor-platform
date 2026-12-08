/**
 * Auth Service Tests
 *
 * Tests for authentication service functionality:
 * - Deactivated user refresh rejection
 * - Expired refresh token handling
 * - Already-revoked refresh token handling
 * - Concurrent refresh attempts using the same token
 * - Normal refresh token rotation
 */

const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");
const authRepository = require("../src/modules/auth/auth.repository");
const authService = require("../src/modules/auth/auth.service");
const { generateRefreshToken } = require("../src/utils/token");
const AppError = require("../src/utils/AppError");

const prisma = new PrismaClient();

describe("Auth Service - Refresh Token", () => {
  let testUser;
  let testRefreshToken;
  let expiredRefreshToken;
  let revokedRefreshToken;

  beforeAll(async () => {
    // Clean up test data
    await prisma.refreshToken.deleteMany({
      where: { user: { email: { contains: "test-auth-refresh" } } },
    });
    await prisma.user.deleteMany({
      where: { email: { contains: "test-auth-refresh" } },
    });

    // Create test user
    const passwordHash = await bcrypt.hash("Test123456", 10);
    testUser = await prisma.user.create({
      data: {
        fullName: "Test Auth Refresh",
        email: "test-auth-refresh@example.com",
        passwordHash,
        role: "STUDENT",
        isActive: true,
      },
    });

    // Create active refresh token (valid signed JWT with unique jti)
    const activeTokenExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    testRefreshToken = await prisma.refreshToken.create({
      data: {
        userId: testUser.id,
        token: generateRefreshToken({ id: testUser.id }),
        expiresAt: activeTokenExpiry,
        isRevoked: false,
      },
    });

    // Create expired refresh token
    const expiredTokenExpiry = new Date(Date.now() - 24 * 60 * 60 * 1000);
    expiredRefreshToken = await prisma.refreshToken.create({
      data: {
        userId: testUser.id,
        token: generateRefreshToken({ id: testUser.id }),
        expiresAt: expiredTokenExpiry,
        isRevoked: false,
      },
    });

    // Create revoked refresh token
    const revokedTokenExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    revokedRefreshToken = await prisma.refreshToken.create({
      data: {
        userId: testUser.id,
        token: generateRefreshToken({ id: testUser.id }),
        expiresAt: revokedTokenExpiry,
        isRevoked: true,
      },
    });
  });

  afterAll(async () => {
    // Clean up test data
    await prisma.refreshToken.deleteMany({
      where: { user: { email: { contains: "test-auth-refresh" } } },
    });
    await prisma.user.deleteMany({
      where: { email: { contains: "test-auth-refresh" } },
    });
    await prisma.$disconnect();
  });

  describe("Deactivated User Refresh", () => {
    it("should reject refresh when user is deactivated", async () => {
      // Deactivate the user
      await prisma.user.update({
        where: { id: testUser.id },
        data: { isActive: false },
      });

      // Try to refresh with valid token
      await expect(authService.refresh(testRefreshToken.token)).rejects.toThrow(
        "Account is deactivated"
      );

      // Reactivate the user for other tests
      await prisma.user.update({
        where: { id: testUser.id },
        data: { isActive: true },
      });
    });
  });

  describe("Expired Refresh Token", () => {
    it("should reject expired refresh token", async () => {
      await expect(authService.refresh(expiredRefreshToken.token)).rejects.toThrow(
        "Refresh token expired"
      );
    });
  });

  describe("Already-Revoked Refresh Token", () => {
    it("should reject already-revoked refresh token", async () => {
      await expect(authService.refresh(revokedRefreshToken.token)).rejects.toThrow(
        "Refresh token already revoked"
      );
    });
  });

  describe("Concurrent Refresh Attempts", () => {
    it("should prevent concurrent refresh attempts using the same token", async () => {
      // Create a fresh token for this test
      const freshToken = await prisma.refreshToken.create({
        data: {
          userId: testUser.id,
          token: generateRefreshToken({ id: testUser.id }),
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          isRevoked: false,
        },
      });

      // Simulate concurrent refresh attempts
      const refresh1 = authService.refresh(freshToken.token);
      const refresh2 = authService.refresh(freshToken.token);

      // Both should complete, but only one should succeed
      const results = await Promise.allSettled([refresh1, refresh2]);

      const successCount = results.filter((r) => r.status === "fulfilled").length;
      const failureCount = results.filter((r) => r.status === "rejected").length;

      // Exactly one should succeed and one should fail
      expect(successCount).toBe(1);
      expect(failureCount).toBe(1);

      // The failed one should be due to token already revoked
      const failedResult = results.find((r) => r.status === "rejected");
      expect(failedResult.reason.message).toContain("revoked");
    });
  });

  describe("Normal Rotation", () => {
    it("should successfully rotate refresh token normally", async () => {
      // Create a fresh token for this test
      const freshToken = await prisma.refreshToken.create({
        data: {
          userId: testUser.id,
          token: generateRefreshToken({ id: testUser.id }),
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          isRevoked: false,
        },
      });

      // Perform refresh
      const result = await authService.refresh(freshToken.token);

      // Should return new tokens
      expect(result).toHaveProperty("accessToken");
      expect(result).toHaveProperty("refreshToken");
      expect(typeof result.accessToken).toBe("string");
      expect(typeof result.refreshToken).toBe("string");

      // Old token should be revoked
      const oldToken = await prisma.refreshToken.findUnique({
        where: { token: freshToken.token },
      });
      expect(oldToken.isRevoked).toBe(true);

      // New token should exist and be active
      const newToken = await prisma.refreshToken.findUnique({
        where: { token: result.refreshToken },
      });
      expect(newToken).not.toBeNull();
      expect(newToken.isRevoked).toBe(false);
    });
  });
});