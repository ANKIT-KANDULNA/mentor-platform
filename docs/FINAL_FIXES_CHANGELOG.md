# Final Fixes Changelog — Mentor Platform Stabilization

**Stabilization Branch:** `fix/interview-production-readiness`  
**Baseline Commit:** `27f2d9783de041fe1968b8d13e268702536c67f6`

Every significant defect resolved during stabilization is documented below with its original behavior, root cause, chosen fix, affected files, verification, and trade-offs.

---

## 1. Prisma Schema Drift & `DIRECT_URL` Configuration

- **Original Implementation:** `backend/prisma/schema.prisma` declared `directUrl = env("DIRECT_URL")` in commit `27f2d97`, while `backend/.env.example`, `docker-compose.yml`, and `backend/src/config/env.js` omitted `DIRECT_URL`. Additionally, migration `20260821120000_calllog_connected_at` added `CallStatus.FAILED` and `CallLog.connectedAt`, which were missing from `schema.prisma`.
- **Root Cause & Symptoms:** Prisma CLI (`npx prisma validate`, `npx prisma migrate deploy`) immediately failed with `P1012: Environment variable not found: DIRECT_URL` whenever `DIRECT_URL` was absent, and `CallLog.connectedAt` / `CallStatus.FAILED` caused schema-to-migration drift.
- **Affected Files:** `backend/prisma/schema.prisma`, `backend/.env.example`, `docker-compose.yml`, `backend/src/config/env.js`.
- **Selected Solution:** Synced `CallStatus.FAILED` and `CallLog.connectedAt` into `schema.prisma` (without altering any applied migration files), added `DIRECT_URL` to `.env.example`, `docker-compose.yml`, and `env.js` (with URL syntax validation and runtime fallback to `DATABASE_URL`).
- **Verification:** `npx prisma validate` (with `DIRECT_URL` set) and `npx prisma generate` both passed cleanly.

---

## 2. Backend Startup Hang, Infinite Migration Retry & Redis/BullMQ/Kafka Stability

- **Original Implementation:**
  - `backend/docker-entrypoint.sh` ran `until npx prisma migrate deploy; do sleep 3; done` indefinitely.
  - `backend/src/redis/client.js` used deprecated `url.parse()` (dropping ACL usernames and breaking colon-containing passwords), had no `connectTimeout` or startup `reconnectStrategy` cap, and defaulted to RESP3 `HELLO 3` (rejected by Redis < 6.0).
  - `backend/src/server.js` started BullMQ workers at module import time before Redis connected, awaited `kafka/producer.initProducer()` synchronously before `httpServer.listen()`, and only disconnected Prisma on `SIGTERM`.
  - BullMQ queues and workers had no `.on('error')` listeners.
- **Root Cause & Symptoms:** When Supabase was paused (`FATAL: (ENOTFOUND) tenant/user postgres.hyczxpuozwlmerhmocdi not found`), `docker-entrypoint.sh` looped forever and `node src/server.js` never started, causing Render to hold HTTP requests indefinitely until timeout.
- **Affected Files:** `backend/docker-entrypoint.sh`, `backend/Dockerfile`, `backend/src/redis/client.js`, `backend/src/redis/cache.js`, `backend/src/redis/presence.js`, `backend/src/jobs/queues/*.js`, `backend/src/jobs/workers/*.js`, `backend/src/kafka/client.js`, `backend/src/kafka/producer.js`, `backend/src/server.js`, `backend/src/app.js`, `backend/src/socket/index.js`.
- **Selected Solution:**
  - Bounded `docker-entrypoint.sh` to `MIGRATE_MAX_RETRIES=10` (30s) so permanent DB/migration errors fail fast with clear logs.
  - Updated `redis/client.js` to use WHATWG `new URL()`, `RESP: 2`, `disableClientInfo: true`, `connectTimeout: 10000`, and a 5-retry startup cap; replaced `KEYS` with `scanIterator` in `cache.js`; made `setUserOffline` atomic via Lua in `presence.js`.
  - Moved BullMQ worker initialization into `startEmailWorker()` / `startNotificationWorker()` invoked after Redis connects, added `.on('error')` listeners, made Kafka opt-in (`KAFKA_ENABLED=true`) and non-blocking at startup, enhanced `/health` to verify DB + Redis readiness (`200` vs `503`), and implemented full graceful shutdown on `SIGTERM`/`SIGINT`.
- **Verification:** Verified `connectRedis()`, `cache.js`, `presence.js`, and `call.js` Lua scripts against live Redis (`localhost:6380`) in `tests/stabilization.regression.test.js`.

---

## 3. Reverse Proxy `trust proxy`, Rate Limiting, CORS & Express 5 Query Validation

- **Original Implementation:** `app.js` omitted `app.set('trust proxy', 1)`; `auth.routes.js` applied strict `authLimiter` (10 req/hr) to `/refresh` as well as `/login` and `/signup`; `cors.js` passed plain `Error` (returning HTTP `500` instead of `403`) and failed on trailing slashes; `validateQuery` assigned `req.query = result.data`, which is a getter-only property in Express 5.
- **Affected Files:** `backend/src/app.js`, `backend/src/config/cors.js`, `backend/src/config/rateLimit.js`, `backend/src/middleware/rateLimit.middleware.js`, `backend/src/modules/auth/auth.routes.js`, `backend/src/middleware/validate.middleware.js`.
- **Selected Solution:** Added `app.set('trust proxy', 1)`, mounted `requestIdMiddleware` and `standardLimiter`, separated `refreshLimiter` (120/15m) from `authLimiter` (20/15m), normalized CORS origins and returned `AppError(..., 403)`, and used `Object.defineProperty(req, 'query', ...)` in `validateQuery`.
- **Verification:** Supertest regression tests verified Express 5 `validateQuery` coercion/400 rejection and CORS/error-handler behavior.

---

## 4. Authentication Security, Token Uniqueness & Atomic Refresh Rotation

- **Original Implementation:**
  - `auth.repository.js` returned full Prisma `User` rows (including `passwordHash`) on `POST /auth/signup`.
  - `utils/token.js` signed JWTs without `jwtid` (`jti`), allowing same-second token collisions (`P2002`).
  - `auth.service.js` rotated refresh tokens non-atomically outside a transaction and omitted `user.isActive` / `deletedAt` checks; `auth.middleware.js` and `socket/auth.js` did not check DB `isActive`/`deletedAt`.
  - `auth.controller.js` crashed (`500 TypeError`) in Express 5 when `req.body` was undefined on empty `/refresh` or `/logout`, and returned raw `refreshToken` in JSON bodies.
- **Affected Files:** `backend/src/utils/token.js`, `backend/src/modules/auth/auth.repository.js`, `backend/src/modules/auth/auth.service.js`, `backend/src/modules/auth/auth.controller.js`, `backend/src/middleware/auth.middleware.js`, `backend/src/socket/auth.js`, `backend/src/db/seed.js`.
- **Selected Solution:** Added `crypto.randomUUID()` `jwtid` to access/refresh tokens; sanitized `createUserWithProfile` with `safeUserSelect` and auto-seeded `"General"` community on first signup; wrapped `refresh()` in a `prisma.$transaction` with atomic `updateMany({ where: { token, isRevoked: false } })` and `isActive`/`deletedAt` checks; omitted `refreshToken` from HTTP JSON responses (keeping `httpOnly` cookie only) and used `req.body?.refreshToken`.
- **Verification:** Verified `jti` uniqueness and empty-body `/refresh` (`401`) & `/logout` (`200`) in `tests/stabilization.regression.test.js`; updated `tests/auth.service.test.js` to use real signed JWTs.

---

## 5. Mentor Mass Assignment, Student Profile URL & Discovery Fixes

- **Original Implementation:** `PATCH /api/v1/users/profile` had no Zod validator and passed `mentorProfile` directly to Prisma, allowing `isPublished`/`totalSessions`/`avgRating` tampering and bypassing published-profile checks. `GET /api/v1/mentors/:mentorId` had no optional auth so mentors received `404` on their own unpublished profile. `StudentProfile.jsx` called `/user/profile` (404) instead of `/users/profile` and read `response.data.studentProfile` instead of `response.data.data.studentProfile`. `MentorList.jsx` ignored 2nd+ tags and sorted only the first 10 results.
- **Affected Files:** `backend/src/validators/user.validator.js`, `backend/src/modules/user/user.routes.js`, `backend/src/modules/user/user.service.js`, `backend/src/modules/user/user.repository.js`, `backend/src/modules/mentor/mentor.routes.js`, `backend/src/modules/mentor/mentor.service.js`, `backend/src/modules/mentor/mentor.repository.js`, `backend/src/validators/mentor.validator.js`, `frontend/src/pages/StudentProfile.jsx`, `frontend/src/pages/MentorList.jsx`, `frontend/src/pages/MentorOnboarding.jsx`.
- **Selected Solution:** Added strict `user.validator.js` schemas matching Prisma columns, routed mentor updates in `user.service.js` through `mentorService.updateProfile`, revoked all refresh tokens on account deactivation, added `optionalProtect` to `GET /mentors/:mentorId`, fixed `StudentProfile.jsx` API URL/envelope, added multi-tag & server-side price sorting in `mentor.repository.js`, and aligned `MentorOnboarding.jsx` currency/rate rules with backend validation.

---

## 6. Timezone Consistency, Session Locking & Lifecycle Integrity

- **Original Implementation:** Backend slot generation and booking validation used host-local `.getDay()`, `.getHours()`, `.getMinutes()` (shifting by 5h30m on UTC cloud hosts relative to `Asia/Kolkata`), `getAvailableSlots` omitted `LIVE` conflicts and past-date filtering, `createSession` locked only `MentorProfile` (not student `User`), `updateSessionStatus` lacked a row lock (risking double `totalSessions` increments) and emitted notifications before commit, and `joinSession` failed on `ONE_TO_ONE` capacity (`maxParticipants: 1`) and threw `P2002` on rejoin after leaving.
- **Affected Files:** `backend/src/utils/timezone.js`, `backend/src/modules/mentor/mentor.service.js`, `backend/src/modules/session/session.service.js`, `backend/src/modules/session/session.repository.js`, `backend/src/modules/session/session.routes.js`, `backend/src/validators/session.validator.js`, `backend/src/constants/status.js`, `backend/src/modules/notification/notification.service.js`, `backend/src/modules/notification/notification.repository.js`, `frontend/src/pages/MentorProfile.jsx`, `frontend/src/pages/Session.jsx`.
- **Selected Solution:** Built `utils/timezone.js` (`Intl.DateTimeFormat` for `APP_TIMEZONE=Asia/Kolkata`), replaced `$executeRawUnsafe` with parameterized `$queryRaw` row locks on both mentor and student, aligned `getAvailableSlots` and `createSession` conflict/past-date logic, fixed `ONE_TO_ONE` capacity to 2 and `joinSession` `upsert` for rejoin, deferred notification socket emits until after transaction commit, fixed IST booking timestamp construction (`+05:30`) and `min` date in `MentorProfile.jsx`, and added expired-`PENDING` filtering + `Complete`/`Cancel` controls in `Session.jsx`.

---

## 7. Reviews, Dashboard, Communities, Chat & WebRTC Stabilization

- **Reviews:** Wired `createReviewSchema` on `POST /api/v1/reviews` and inside `review.service.js`; serialized review creation & rating aggregation with `FOR UPDATE` inside `prisma.$transaction`; handled `P2002` cleanly.
- **Dashboard:** Added `upcomingSessions` count and `LIVE` session support in `dashboard.repository.js`; fixed light-theme `#FFF` invisible text and hardcoded `"Today"` label in `Dashboard.jsx`.
- **Communities & Chat:** Enforced `isPublic` check on private community access/join, cleaned socket rooms on `leaveCommunity`, guarded socket payloads against null/oversized inputs, fixed `ONLINE_USERS` initial sync in `socket/presence.js` + `Chat.jsx`, replaced N+1 unread queries with `groupBy`, and fixed `Chat.jsx` conversation switching/presence/contrast bugs.
- **Frontend Auth & Socket:** Added `timeout: 20000` and `/auth/*` bypass in `axios.js`, cleared stale `Authorization` headers and client stores on login/logout, guarded `ProtectedRoute` during async `checkAuth()` hydration, and prevented silent JWT refresh from disconnecting active WebRTC calls (`socket.js` + `VideoCall.jsx`).
- **WebRTC Signaling & Cleanup:** Added `ACCEPTED -> CONNECTED` and `NEGOTIATING -> CONNECTED` transitions in `callState.js` (eliminating fast-ICE deadlocks), added desktop/mobile audio fallback for missing/busy cameras in `mediaErrors.js`, fixed `VideoCall.jsx` track/timer leaks on errors/unmount, prevented `tryAcceptCall` from accepting finalized calls, stopped `webrtc:call-ended` from prematurely auto-completing `LIVE` sessions, fixed `sweepStaleCalls` missed-call notifications to both parties, and added `<GlobalCallOverlay />` in `App.jsx`.
