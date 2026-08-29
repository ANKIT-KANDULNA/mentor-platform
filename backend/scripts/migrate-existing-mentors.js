/**
 * Data Migration Script
 * 
 * This script sets isPublished=true for existing mentors who already have complete profiles.
 * This ensures existing mentors remain visible after the isPublished field migration.
 * 
 * A profile is considered complete if it has:
 * - hourlyRate (positive number)
 * - bio (non-empty, trimmed)
 * - headline (non-empty, trimmed)
 * - expertiseTags (at least one tag)
 * 
 * Run with: node scripts/migrate-existing-mentors.js
 */

const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function migrateExistingMentors() {
  console.log('Starting migration of existing mentor profiles...\n');

  try {
    // Get all mentors with isPublished=false
    const unpublishedMentors = await prisma.mentorProfile.findMany({
      where: {
        isPublished: false,
      },
      select: {
        id: true,
        userId: true,
        collegeName: true,
        branch: true,
        graduationYear: true,
        headline: true,
        bio: true,
        expertiseTags: true,
        hourlyRate: true,
        isAvailable: true,
        user: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
      },
    });

    console.log(`Found ${unpublishedMentors.length} unpublished mentors\n`);

    let publishedCount = 0;
    let skippedCount = 0;

    for (const mentor of unpublishedMentors) {
      // Check if profile is complete
      const isComplete = checkProfileCompleteness(mentor);

      if (isComplete) {
        // Update to published
        await prisma.mentorProfile.update({
          where: { id: mentor.id },
          data: { isPublished: true },
        });
        
        console.log(`✅ PUBLISHED: ${mentor.user.fullName} (${mentor.user.email})`);
        console.log(`   - Headline: ${mentor.headline}`);
        console.log(`   - Hourly Rate: ₹${mentor.hourlyRate}/hr`);
        console.log(`   - Tags: ${mentor.expertiseTags.join(', ')}\n`);
        publishedCount++;
      } else {
        console.log(`⏭️  SKIPPED: ${mentor.user.fullName} (${mentor.user.email})`);
        console.log(`   - Reason: ${getIncompleteReason(mentor)}\n`);
        skippedCount++;
      }
    }

    console.log('\n=== Migration Summary ===');
    console.log(`Total unpublished mentors: ${unpublishedMentors.length}`);
    console.log(`Published: ${publishedCount}`);
    console.log(`Skipped (incomplete): ${skippedCount}`);
    console.log('\nMigration completed successfully!');

  } catch (error) {
    console.error('Migration failed:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

function checkProfileCompleteness(mentor) {
  // Check hourlyRate - must be positive
  if (!mentor.hourlyRate || mentor.hourlyRate <= 0) {
    return false;
  }

  // Check bio - must be non-empty after trimming
  if (!mentor.bio || mentor.bio.trim().length < 10) {
    return false;
  }

  // Check headline - must be non-empty after trimming
  if (!mentor.headline || mentor.headline.trim().length < 2) {
    return false;
  }

  // Check expertiseTags - must have at least one valid tag
  if (!mentor.expertiseTags || !Array.isArray(mentor.expertiseTags) || mentor.expertiseTags.length === 0) {
    return false;
  }

  const hasValidTag = mentor.expertiseTags.some(tag => tag && tag.trim().length > 0);
  if (!hasValidTag) {
    return false;
  }

  return true;
}

function getIncompleteReason(mentor) {
  const reasons = [];

  if (!mentor.hourlyRate || mentor.hourlyRate <= 0) {
    reasons.push('Missing or invalid hourly rate');
  }

  if (!mentor.bio || mentor.bio.trim().length < 10) {
    reasons.push('Missing or too short bio (min 10 chars)');
  }

  if (!mentor.headline || mentor.headline.trim().length < 2) {
    reasons.push('Missing or too short headline (min 2 chars)');
  }

  if (!mentor.expertiseTags || !Array.isArray(mentor.expertiseTags) || mentor.expertiseTags.length === 0) {
    reasons.push('Missing expertise tags');
  } else {
    const hasValidTag = mentor.expertiseTags.some(tag => tag && tag.trim().length > 0);
    if (!hasValidTag) {
      reasons.push('No valid expertise tags');
    }
  }

  return reasons.join(', ');
}

// Run migration
migrateExistingMentors();
