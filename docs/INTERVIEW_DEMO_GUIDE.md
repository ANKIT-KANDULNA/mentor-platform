# Interview Demonstration Guide — Mentor Platform

**Live Frontend:** `https://mentor-platform-zeta.vercel.app`  
**Backend Health Check:** `https://mentor-platform-backend-tp3e.onrender.com/health`

---

## 1. Pre-Interview Checklist (Run 10 Minutes Before Demo)

1. **Wake & Verify Backend Health:**
   Open `https://mentor-platform-backend-tp3e.onrender.com/health` in a browser tab (or run `curl -i https://mentor-platform-backend-tp3e.onrender.com/health`).
   - Expect HTTP `200` with `"status": "ok"`, `"database": "up"`, `"redis": "up"`.
   - If Render Free Tier was asleep, the first request can take **30–60 seconds** to cold-start. Keep this tab loaded once before starting screen share.
2. **Prepare Two Independent Browser Contexts:**
   - **Window 1 (Normal Chrome):** Log in as the **Mentor** account.
   - **Window 2 (Incognito Chrome or Firefox):** Log in as the **Student** account.
   *(Using two separate profiles/incognito ensures separate `localStorage` tokens and cookies.)*
3. **Prepare Demo Data (Optional Idempotent Seed):**
   If seeding fresh demo data against your target database:
   ```bash
   cd backend
   DEMO_PASSWORD="YourChosenDemoPassword1" node scripts/seed-demo.js
   ```
   *(Never store real passwords in repository files.)*

---

## 2. Step-by-Step Live Demonstration Flow

1. **Authentication & Protected Routing:**
   - Show `/signup` (role toggle: Student vs Mentor) and log in to Window 1 (Mentor) and Window 2 (Student).
   - Reload a protected page (`/dashboard`) to show persistent JWT session restoration.
2. **Mentor Onboarding & Weekly Availability (Mentor Window):**
   - Navigate to `/profile` (or `/onboarding` on a fresh mentor) to show headline, bio, skills, INR hourly rate, availability toggle, and weekly time windows.
3. **Mentor Discovery & Booking (Student Window):**
   - Open `/mentors`, filter by expertise tag / search / sort by price.
   - Click a mentor card -> open the **Availability** tab -> pick duration (e.g., `60 mins`), date, and an IST time slot -> submit booking (`PENDING` request created).
4. **Session Approval & Lifecycle (Both Windows):**
   - In Mentor Window (`/sessions` → **Booking Requests**), accept the pending booking (`PENDING` → `SCHEDULED`).
   - Notice real-time notification bell badge updates in Student Window; clicking the notification navigates to `/sessions`.
5. **Real-Time 1-on-1 Chat & Presence (Both Windows):**
   - Open `/chat`, send messages back and forth, show instant delivery, typing indicator, online status, and persistence after page refresh.
6. **Live Audio/Video Call (Both Windows):**
   - From `/sessions` (during an active session window) or `/chat` (**Join Video**), initiate a video call from Student -> Mentor accepts -> verify remote audio/video, mute/unmute, camera toggle, in-call chat, and clean hangup + **Call History** entry.
7. **Session Completion, Reviews & Dashboards:**
   - Mentor clicks **Complete** on a `LIVE` session (`LIVE` → `COMPLETED`).
   - Student submits a 1–5 star review on the mentor's profile -> mentor's average rating and dashboard metrics update.
8. **Communities:**
   - Open `/community`, show the default **General** community (or create a new one as Mentor), join as Student, and exchange real-time messages.

---

## 3. Troubleshooting & Fallback During the Interview

- **If the backend is waking from a cold start:** Refresh `/health` once; wait up to 45s before retrying login.
- **If camera/mic permission fails or camera is busy:** Grant browser camera/mic permissions for `https://mentor-platform-zeta.vercel.app`. If your webcam is in use by the interview video app (Zoom/Meet), the platform automatically falls back to **audio-only** when the webcam reports `NotReadableError` / `NotFoundError`.
- **If cross-network video fails on restrictive Wi-Fi/hotspot:** Verify `VITE_TURN_*` credentials are configured in Vercel; otherwise test both browsers on the same network or use the local fallback below.
- **Local Fallback (if cloud hosting has an outage):**
  1. Start local PostgreSQL (`5435`) and Redis (`6380`) (or `docker compose up -d`).
  2. Run `cd backend && npm run dev` and `cd frontend && npm run dev`.
  3. Open `http://localhost:3000` (Normal + Incognito windows).
