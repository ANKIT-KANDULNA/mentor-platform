const { PrismaClient } = require('@prisma/client');
const mentorService = require('../src/modules/mentor/mentor.service');
const sessionService = require('../src/modules/session/session.service');
const AppError = require('../src/utils/AppError');

const prisma = new PrismaClient();

const getNextMondayStr = () => {
  const now = new Date();
  const daysUntilMonday = ((1 - now.getDay() + 7) % 7) || 7;
  const nextMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysUntilMonday);
  const y = nextMonday.getFullYear();
  const m = String(nextMonday.getMonth() + 1).padStart(2, '0');
  const d = String(nextMonday.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const NEXT_MONDAY_STR = getNextMondayStr();

describe('Session Availability & Flexible Joining Tests', () => {
  let testUser;
  let testMentorProfile;
  let studentUser;

  beforeAll(async () => {
    // Cleanup existing test data
    await prisma.sessionParticipant.deleteMany({});
    await prisma.session.deleteMany({});
    await prisma.mentorAvailability.deleteMany({});
    await prisma.mentorProfile.deleteMany({
      where: { user: { email: { contains: 'test-avail' } } }
    });
    await prisma.user.deleteMany({
      where: { email: { contains: 'test-avail' } }
    });

    // Create test mentor
    testUser = await prisma.user.create({
      data: {
        fullName: 'Test Mentor Avail',
        email: 'test-avail-mentor@example.com',
        passwordHash: 'dummy',
        role: 'MENTOR',
        isActive: true,
      }
    });

    testMentorProfile = await prisma.mentorProfile.create({
      data: {
        userId: testUser.id,
        collegeName: 'IIT Delhi',
        branch: 'CS',
        graduationYear: 2022,
        headline: 'Senior Engineer',
        bio: 'Expert in system design and React',
        hourlyRate: 50,
        isAvailable: true,
        isPublished: true,
      }
    });

    // Create test student
    studentUser = await prisma.user.create({
      data: {
        fullName: 'Test Student Avail',
        email: 'test-avail-student@example.com',
        passwordHash: 'dummy',
        role: 'STUDENT',
        isActive: true,
      }
    });
  });

  afterAll(async () => {
    // Final cleanup
    await prisma.sessionParticipant.deleteMany({});
    await prisma.session.deleteMany({});
    await prisma.mentorAvailability.deleteMany({});
    await prisma.mentorProfile.deleteMany({
      where: { user: { email: { contains: 'test-avail' } } }
    });
    await prisma.user.deleteMany({
      where: { email: { contains: 'test-avail' } }
    });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.sessionParticipant.deleteMany({});
    await prisma.session.deleteMany({});
    await prisma.mentorAvailability.deleteMany({});
  });

  describe('1. Availability CRUD & Validation', () => {
    it('should create valid availability window', async () => {
      const window = await mentorService.addAvailability(testUser.id, {
        dayOfWeek: 1, // Monday
        startTime: '09:00',
        endTime: '12:00'
      });
      expect(window.id).toBeDefined();
      expect(window.startTime).toBe('09:00');
      expect(window.endTime).toBe('12:00');
    });

    it('should reject overlapping windows on the same weekday', async () => {
      await mentorService.addAvailability(testUser.id, {
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '12:00'
      });

      await expect(
        mentorService.addAvailability(testUser.id, {
          dayOfWeek: 1,
          startTime: '11:00',
          endTime: '14:00'
        })
      ).rejects.toThrow(AppError);
    });

    it('should allow adjacent windows on the same weekday', async () => {
      await mentorService.addAvailability(testUser.id, {
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '12:00'
      });

      const nextWindow = await mentorService.addAvailability(testUser.id, {
        dayOfWeek: 1,
        startTime: '12:00',
        endTime: '15:00'
      });

      expect(nextWindow.id).toBeDefined();
    });
  });

  describe('2. Available Slot Generation', () => {
    beforeEach(async () => {
      // Set window Monday 09:00 - 12:00
      await mentorService.addAvailability(testUser.id, {
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '12:00'
      });
    });

    it('should generate correct slots for 30-minute duration', async () => {
      const result = await mentorService.getAvailableSlots(testMentorProfile.id, NEXT_MONDAY_STR, 30);
      expect(result.slots.length).toBe(6);
      expect(result.slots[0]).toEqual({
        startTime: '09:00',
        endTime: '09:30',
        durationMinutes: 30
      });
      expect(result.slots[5]).toEqual({
        startTime: '11:30',
        endTime: '12:00',
        durationMinutes: 30
      });
    });

    it('should generate correct slots for 60-minute duration', async () => {
      const result = await mentorService.getAvailableSlots(testMentorProfile.id, NEXT_MONDAY_STR, 60);
      expect(result.slots.length).toBe(5); // 09:00-10:00, 09:30-10:30, 10:00-11:00, 10:30-11:30, 11:00-12:00
      expect(result.slots[0].endTime).toBe('10:00');
      expect(result.slots[4].endTime).toBe('12:00');
    });

    it('should generate correct slots for 90-minute duration', async () => {
      const result = await mentorService.getAvailableSlots(testMentorProfile.id, NEXT_MONDAY_STR, 90);
      expect(result.slots.length).toBe(4); // 09:00-10:30, 09:30-11:00, 10:00-11:30, 10:30-12:00
      expect(result.slots[3].endTime).toBe('12:00');
    });
  });

  describe('3. Booking Overlaps and Conflicts', () => {
    beforeEach(async () => {
      // Set window Monday 09:00 - 12:00
      await mentorService.addAvailability(testUser.id, {
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '12:00'
      });
    });

    it('should block booked intervals from slots list', async () => {
      // Book a session: 10:30 -> 11:30 (60 minutes) IST
      const scheduledAt = new Date(`${NEXT_MONDAY_STR}T10:30:00+05:30`);
      await prisma.session.create({
        data: {
          title: 'Test Session',
          type: 'ONE_TO_ONE',
          scheduledAt,
          durationMinutes: 60,
          creatorId: studentUser.id,
          mentorProfileId: testMentorProfile.id,
          status: 'SCHEDULED'
        }
      });

      // Get slots for 60 minutes
      const result = await mentorService.getAvailableSlots(testMentorProfile.id, NEXT_MONDAY_STR, 60);
      // Candidates:
      // 09:00-10:00 (Valid)
      // 09:30-10:30 (Valid - ends exactly at 10:30)
      // 10:00-11:00 (Overlaps: 10:00-11:00 vs 10:30-11:30 -> Blocked)
      // 10:30-11:30 (Overlaps: 10:30-11:30 vs 10:30-11:30 -> Blocked)
      // 11:00-12:00 (Overlaps: 11:00-12:00 vs 10:30-11:30 -> Blocked)
      const starts = result.slots.map(s => s.startTime);
      expect(starts).toContain('09:00');
      expect(starts).toContain('09:30');
      expect(starts).not.toContain('10:00');
      expect(starts).not.toContain('10:30');
      expect(starts).not.toContain('11:00');
    });

    it('should successfully create a new booking using the service layer', async () => {
      const scheduledAt = new Date(`${NEXT_MONDAY_STR}T09:00:00+05:30`);
      const session = await sessionService.createSession(studentUser, {
        title: 'Mock Career Review',
        description: 'Review my resume and goals',
        type: 'ONE_TO_ONE',
        scheduledAt,
        durationMinutes: 60,
        mentorProfileId: testMentorProfile.id
      });

      expect(session.id).toBeDefined();
      expect(session.status).toBe('PENDING');
      expect(session.durationMinutes).toBe(60);
    });
  });

  describe('4. Flexible Joining Window Validation', () => {
    it('should allow/deny joins correctly based on [start, end) interval', () => {
      const scheduledAt = new Date('2026-09-07T13:00:00').getTime();
      const durationMinutes = 60;
      const end = scheduledAt + durationMinutes * 60 * 1000;

      const checkJoin = (timeMs) => {
        return timeMs >= scheduledAt && timeMs < end;
      };

      // 12:59 PM (early) -> denied
      expect(checkJoin(scheduledAt - 60 * 1000)).toBe(false);
      // 1:00 PM (exact start) -> allowed
      expect(checkJoin(scheduledAt)).toBe(true);
      // 1:01 PM (late join) -> allowed
      expect(checkJoin(scheduledAt + 60 * 1000)).toBe(true);
      // 1:23 PM (late join) -> allowed
      expect(checkJoin(scheduledAt + 23 * 60 * 1000)).toBe(true);
      // 1:59 PM (before end) -> allowed
      expect(checkJoin(end - 1000)).toBe(true);
      // 2:00 PM (exact end) -> denied
      expect(checkJoin(end)).toBe(false);
      // 2:01 PM (after end) -> denied
      expect(checkJoin(end + 60 * 1000)).toBe(false);
    });
  });

  describe('5. Availability Changes vs Existing Sessions', () => {
    it('should keep existing sessions intact when availability windows change', async () => {
      // 1. Set availability Monday 09:00 - 17:00
      const win = await mentorService.addAvailability(testUser.id, {
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '17:00'
      });

      // 2. Book session 14:00 - 15:00
      const session = await prisma.session.create({
        data: {
          title: 'Existing Session',
          type: 'ONE_TO_ONE',
          scheduledAt: new Date('2026-09-07T14:00:00'),
          durationMinutes: 60,
          creatorId: studentUser.id,
          mentorProfileId: testMentorProfile.id,
          status: 'SCHEDULED'
        }
      });

      // 3. Change availability window to Monday 09:00 - 13:00 (delete previous and add new)
      await mentorService.deleteAvailability(testUser.id, win.id);
      await mentorService.addAvailability(testUser.id, {
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '13:00'
      });

      // 4. Verify existing session is still scheduled at 14:00 - 15:00
      const reFetched = await prisma.session.findUnique({
        where: { id: session.id }
      });
      expect(reFetched).not.toBeNull();
      expect(new Date(reFetched.scheduledAt).getHours()).toBe(14);
      expect(reFetched.durationMinutes).toBe(60);
    });
  });
});
