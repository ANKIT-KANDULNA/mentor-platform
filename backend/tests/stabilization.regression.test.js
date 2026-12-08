const request = require('supertest');
const express = require('express');
const cookieParser = require('cookie-parser');

// Set minimal required env vars before importing backend modules if running without .env DB
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-access-secret-12345';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-refresh-secret-12345';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5435/mentor_platform';
process.env.REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6380';

const { generateRefreshToken, verifyRefreshToken, parseDurationMs } = require('../src/utils/token');
const { getZonedDateParts, zonedDateTimeToUtc, getZonedDayBoundsUtc } = require('../src/utils/timezone');
const { isValidSdp, sanitizeChatText, durationSec } = require('../src/socket/webrtc.util');
const { validateQuery } = require('../src/middleware/validate.middleware');
const { paginationSchema } = require('../src/validators/chat.validator');
const authController = require('../src/modules/auth/auth.controller');
const { errorHandler } = require('../src/middleware/error.middleware');
const { redisClient, connectRedis, closeRedis } = require('../src/redis/client');
const { getCache, setCache, deleteCache, deletePattern } = require('../src/redis/cache');
const { setUserOnline, setUserOffline, isUserOnline, getOnlineUsers } = require('../src/redis/presence');
const { tryAcquireActiveCall, tryAcceptCall, tryFinalizeCall, getCallState } = require('../src/redis/call');

describe('Stabilization Regression Suite', () => {
  describe('1. JWT Token Uniqueness & Duration Parsing', () => {
    it('generates distinct refresh tokens (unique jti) within the same millisecond', () => {
      const t1 = generateRefreshToken({ id: 'user-123' });
      const t2 = generateRefreshToken({ id: 'user-123' });
      expect(t1).not.toBe(t2);
      const d1 = verifyRefreshToken(t1);
      const d2 = verifyRefreshToken(t2);
      expect(d1.jti).toBeDefined();
      expect(d2.jti).toBeDefined();
      expect(d1.jti).not.toBe(d2.jti);
    });

    it('parses duration strings accurately', () => {
      expect(parseDurationMs('15m')).toBe(15 * 60 * 1000);
      expect(parseDurationMs('7d')).toBe(7 * 24 * 60 * 60 * 1000);
      expect(parseDurationMs('2h')).toBe(2 * 60 * 60 * 1000);
      expect(parseDurationMs('30s')).toBe(30 * 1000);
    });
  });

  describe('2. Timezone Consistency (Asia/Kolkata)', () => {
    it('extracts consistent IST wall-clock components regardless of host timezone', () => {
      // 2026-12-14T03:30:00.000Z == 2026-12-14 09:00 IST (Monday = 1)
      const utcDate = new Date('2026-12-14T03:30:00.000Z');
      const parts = getZonedDateParts(utcDate, 'Asia/Kolkata');
      expect(parts.dateStr).toBe('2026-12-14');
      expect(parts.weekday).toBe(1);
      expect(parts.hour).toBe(9);
      expect(parts.minute).toBe(0);
      expect(parts.minutesOfDay).toBe(540);
    });

    it('converts IST wall-clock date+minutes back to exact UTC Date', () => {
      const utc = zonedDateTimeToUtc('2026-12-14', 9 * 60, 'Asia/Kolkata');
      expect(utc.toISOString()).toBe('2026-12-14T03:30:00.000Z');
    });

    it('computes exact UTC bounds for an IST calendar day', () => {
      const { startOfDay, endOfDay } = getZonedDayBoundsUtc('2026-12-14', 'Asia/Kolkata');
      expect(startOfDay.toISOString()).toBe('2026-12-13T18:30:00.000Z');
      expect(endOfDay.toISOString()).toBe('2026-12-14T18:29:59.999Z');
    });
  });

  describe('3. WebRTC Utilities', () => {
    it('validates SDP objects and sanitizes chat text', () => {
      expect(isValidSdp({ type: 'offer', sdp: 'v=0...' })).toBe(true);
      expect(isValidSdp({ type: 'invalid', sdp: 'v=0...' })).toBe(false);
      expect(isValidSdp(null)).toBe(false);

      expect(sanitizeChatText('  hello  ')).toBe('hello');
      expect(sanitizeChatText('   ')).toBeNull();
      expect(sanitizeChatText(123)).toBeNull();

      expect(durationSec('2026-12-08T10:00:00Z', '2026-12-08T10:01:30Z')).toBe(90);
      expect(durationSec('2026-12-08T10:05:00Z', '2026-12-08T10:00:00Z')).toBeNull();
    });
  });

  describe('4. Express 5 Query Validation & Empty Body Refresh/Logout', () => {
    it('coerces and attaches req.query cleanly on Express 5 without TypeError', async () => {
      const testApp = express();
      testApp.get('/items', validateQuery(paginationSchema), (req, res) => {
        res.json({ query: req.query, validated: req.validatedQuery });
      });

      const res = await request(testApp).get('/items?page=2&limit=50');
      expect(res.status).toBe(200);
      expect(res.body.query).toEqual({ page: 2, limit: 50 });
      expect(res.body.validated).toEqual({ page: 2, limit: 50 });
    });

    it('rejects invalid pagination queries with HTTP 400', async () => {
      const testApp = express();
      testApp.get('/items', validateQuery(paginationSchema), (req, res) => res.json({ ok: true }));

      const res = await request(testApp).get('/items?page=-1&limit=999');
      expect(res.status).toBe(400);
    });

    it('handles POST /refresh and POST /logout with empty body gracefully (no 500 TypeError)', async () => {
      const testApp = express();
      testApp.use(express.json());
      testApp.use(cookieParser());
      testApp.post('/refresh', authController.refresh);
      testApp.post('/logout', authController.logout);
      testApp.use(errorHandler);

      const refreshRes = await request(testApp).post('/refresh').send();
      expect(refreshRes.status).toBe(401);
      expect(refreshRes.body.message).toBe('Refresh token required');

      const logoutRes = await request(testApp).post('/logout').send();
      expect(logoutRes.status).toBe(200);
    });
  });

  describe('5. Redis Integration (Cache, Presence, Call Lua Scripts)', () => {
    beforeAll(async () => {
      await connectRedis();
    });

    afterAll(async () => {
      await closeRedis().catch(() => null);
    });

    it('performs cache set/get/scan-delete cleanly when Redis is available', async () => {
      const key = `test:stab:${Date.now()}`;
      await setCache(key, { hello: 'world' }, 30);
      const val = await getCache(key);
      expect(val).toEqual({ hello: 'world' });
      await deletePattern('test:stab:*');
      const after = await getCache(key);
      expect(after).toBeNull();
    });

    it('handles atomic presence online/offline and empty array guard', async () => {
      expect(await getOnlineUsers([])).toEqual([]);
      const uid = `user-stab-${Date.now()}`;
      await setUserOnline(uid, 'sock-1');
      await setUserOnline(uid, 'sock-2');
      expect(await isUserOnline(uid)).toBe(true);
      await setUserOffline(uid, 'sock-1');
      expect(await isUserOnline(uid)).toBe(true);
      await setUserOffline(uid, 'sock-2');
      expect(await isUserOnline(uid)).toBe(false);
    });

    it('prevents late call accept after finalization in Redis Lua script', async () => {
      const ts = Date.now();
      const callerId = `c-${ts}`;
      const calleeId = `e-${ts}`;
      const callId = `${callerId}-${calleeId}-${ts}`;

      const acq = await tryAcquireActiveCall(callerId, 'sock-a', calleeId, '', callId);
      expect(acq.success).toBe(true);

      const fin = await tryFinalizeCall(callId, 'MISSED');
      expect(fin.status).toBe('FINALIZED');

      const lateAccept = await tryAcceptCall(callId, 'sock-b', new Date());
      expect(lateAccept.success).toBe(false);
      expect(lateAccept.error).toMatch(/finalized/i);

      const state = await getCallState(callId);
      expect(state.finalized).toBe(true);
    });
  });
});
