# Deployment Guide — Mentor Platform (Render + Vercel + Supabase + Redis)

## 1. Current Verified Deployment Targets

| Component | Platform | Verified URL |
|---|---|---|
| Frontend | Vercel | `https://mentor-platform-zeta.vercel.app` |
| Backend | Render | `https://mentor-platform-backend-tp3e.onrender.com` |
| Health Check | Render | `https://mentor-platform-backend-tp3e.onrender.com/health` |

> Note: Legacy references in older repo files (`mentor-platform-sooty-mu.vercel.app`, `mentor-platform-505z.onrender.com`) return `404 DEPLOYMENT_NOT_FOUND` / `x-render-routing: no-server`.

---

## 2. Backend Environment Variables (Render)

Open **Render Dashboard → `mentor-platform-backend-tp3e` → Environment** and ensure every variable below is set:

| Variable | Required | Value / Notes |
|---|---|---|
| `NODE_ENV` | Yes | `production` |
| `PORT` | Yes | `8080` (or Render-assigned `PORT`) |
| `APP_TIMEZONE` | Recommended | `Asia/Kolkata` (ensures slot generation & booking match IST) |
| `DATABASE_URL` | Yes | Supabase **Transaction Pooler** URI (`:6543/postgres?pgbouncer=true`) |
| `DIRECT_URL` | Yes | Supabase **Session Pooler** URI (`:5432/postgres` on `aws-0-<region>.pooler.supabase.com` — IPv4 compatible for Render) |
| `REDIS_URL` | Yes | Active `rediss://default:<password>@<host>:<port>` (e.g., Upstash or Render Redis) |
| `JWT_ACCESS_SECRET` | Yes | Strong random secret (do not rotate casually or active sessions break) |
| `JWT_REFRESH_SECRET` | Yes | Distinct strong random secret |
| `ACCESS_TOKEN_EXPIRES` | Yes | `15m` |
| `REFRESH_TOKEN_EXPIRES` | Yes | `7d` |
| `CLIENT_URL` | Yes | `https://mentor-platform-zeta.vercel.app` (exact origin, **no trailing slash**) |
| `CORS_ORIGINS` | Recommended | `https://mentor-platform-zeta.vercel.app` (comma-separated if multiple origins) |
| `KAFKA_ENABLED` | Optional | `false` (keep `false` unless a managed Kafka broker is configured) |
| `KAFKA_BROKERS` | Optional | Leave empty when `KAFKA_ENABLED=false` |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` | Optional | Leave empty if SMTP email is not used |

### How to get `DATABASE_URL` and `DIRECT_URL` from Supabase
1. Open **Supabase Dashboard** → project `hyczxpuozwlmerhmocdi` (confirm status is **Active**, not Paused).
2. Click **Connect** → **ORMs** → **Prisma**.
3. Copy the **Transaction pooler** string (`:6543`, `?pgbouncer=true`) into `DATABASE_URL`.
4. Copy the **Session pooler** string (`:5432` on `aws-0-<region>.pooler.supabase.com`) into `DIRECT_URL`. (Avoid `db.<ref>.supabase.co:5432` unless Render has IPv4 add-on enabled.)

### Verify `REDIS_URL`
1. Open your Redis provider dashboard (e.g., Upstash Console).
2. Confirm the Redis database is **Active** (not paused/archived) and copy the `rediss://` TCP Redis URL (do **not** use the HTTPS REST URL).

---

## 3. Render Service Settings

### Option A: Docker Runtime (matches `backend/Dockerfile`)
- **Root Directory:** `backend`
- **Dockerfile Path:** `./Dockerfile`
- **Health Check Path:** `/health`
- `docker-entrypoint.sh` runs up to 10 bounded migration attempts (`npx prisma migrate deploy`) before starting `node src/server.js`.

### Option B: Native Node Runtime
- **Root Directory:** `backend`
- **Build Command:** `npm ci && npx prisma generate`
- **Pre-Deploy / Release Command:** `npx prisma migrate deploy`
- **Start Command:** `npm start`
- **Health Check Path:** `/health`

---

## 4. Frontend Environment Variables (Vercel)

Open **Vercel Dashboard → `mentor-platform` project → Settings → Environment Variables** (Production):

| Variable | Value |
|---|---|
| `VITE_API_URL` | `https://mentor-platform-backend-tp3e.onrender.com/api/v1` |
| `VITE_SOCKET_URL` | `https://mentor-platform-backend-tp3e.onrender.com` |
| `VITE_TURN_SERVER_URL` | Optional TURN URI (e.g. `turns:global.relay.metered.ca:443?transport=tcp`) if cross-network WebRTC relay is configured |
| `VITE_TURN_USERNAME` | Optional TURN username (publicly visible in Vite bundle; use scoped/ephemeral demo credentials only) |
| `VITE_TURN_CREDENTIAL` | Optional TURN credential |

**Vercel Build Settings:**
- **Root Directory:** `frontend`
- **Framework Preset:** Vite
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **Important:** After editing any `VITE_*` variable in Vercel, you **must trigger a Redeploy** (Vite bakes env vars at build time).

---

## 5. Verification Commands After Redeploy

```bash
# 1. Verify backend health (expects HTTP 200 with database: "up", redis: "up")
curl -i https://mentor-platform-backend-tp3e.onrender.com/health

# 2. Verify CORS preflight for live Vercel origin (expects 204 and Access-Control-Allow-Origin)
curl -i -X OPTIONS https://mentor-platform-backend-tp3e.onrender.com/api/v1/auth/login \
  -H "Origin: https://mentor-platform-zeta.vercel.app" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: content-type,authorization"

# 3. Verify public mentors endpoint
curl -i https://mentor-platform-backend-tp3e.onrender.com/api/v1/mentors
```

---

## 6. Local Development & Docker Fallback Procedures

### Native Local Startup (Fallback for Interview)
1. Ensure local PostgreSQL (`5435`) and Redis (`6380`) are running, and `backend/.env` has `DIRECT_URL` matching `DATABASE_URL`.
2. Apply migrations & optionally seed demo accounts:
   ```bash
   cd backend
   npx prisma migrate deploy
   DEMO_PASSWORD="YourDemoPassword1" node scripts/seed-demo.js
   npm run dev
   ```
3. Start frontend:
   ```bash
   cd frontend
   npm run dev
   ```
   Open `http://localhost:3000`.

### Docker Compose Startup
1. From repo root, verify `.env` sets `POSTGRES_PASSWORD` and `backend/.env` has `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`.
2. Run:
   ```bash
   docker compose up --build -d
   ```
   - Backend API: `http://localhost:8080/health`
   - Frontend Nginx HTTPS: `https://localhost:3443`

---

## 7. Rollback & Troubleshooting

- **If Render returns `503` on `/health`:** Inspect `checks.database` and `checks.redis` in the JSON response; check Render logs for exact DB/Redis connection errors.
- **If Vercel shows CORS error:** Verify `CLIENT_URL` / `CORS_ORIGINS` on Render matches `https://mentor-platform-zeta.vercel.app` with no trailing slash.
- **If third-party cookies block refresh on strict browsers:** Either test in standard Chromium or configure a Vercel rewrite `/api/v1/:path* -> https://mentor-platform-backend-tp3e.onrender.com/api/v1/:path*` with `VITE_API_URL=/api/v1` (note: keep `VITE_SOCKET_URL=https://mentor-platform-backend-tp3e.onrender.com` for WebSockets).
- **Rollback:** In Render or Vercel Deployments, click **Rollback** to the previous working deployment, or `git checkout main` locally (do not run `prisma migrate reset` on production).
