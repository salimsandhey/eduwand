import "dotenv/config";
import { prisma } from "./lib/prisma";
import { sendFollowUpTask, FollowUpSendError } from "./lib/follow-up";
import { runCsvExport } from "./lib/exports";
import { deleteExpiredContextSources } from "./lib/contextRetention";
import { purgeExpiredClassSections } from "./lib/class-lifecycle";

const TICK_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

// No automatic messages to families and no automatic follow-up tasks: the
// counsellor's Today list (next_follow_up_at on each enquiry) is what keeps
// leads from going cold. The worker only sends reminders a person scheduled.

async function processDueFollowUps() {
  const dueTasks = await prisma.followUpTask.findMany({
    where: { status: "pending", dueAt: { lte: new Date() } },
    select: { id: true },
  });

  for (const task of dueTasks) {
    try {
      await sendFollowUpTask(task.id);
      console.log(`[worker] sent follow-up task ${task.id}`);
    } catch (err) {
      console.error(`[worker] failed to send follow-up task ${task.id}`, err);
      // A reminder that can never go out (no consent, no phone/email) is marked
      // failed once, instead of being retried every minute forever.
      if (err instanceof FollowUpSendError) {
        await prisma.followUpTask
          .updateMany({ where: { id: task.id, status: "pending" }, data: { status: "failed" } })
          .catch(() => undefined);
      }
    }
  }
}

function isScheduleDue(schedule: { frequency: string; lastRunAt: Date | null }): boolean {
  if (!schedule.lastRunAt) return true;
  const windowMs = schedule.frequency === "daily" ? DAY_MS : 7 * DAY_MS;
  return Date.now() - schedule.lastRunAt.getTime() >= windowMs;
}

async function processScheduledExports() {
  const schedules = await prisma.csvExportSchedule.findMany({ where: { isActive: true } });

  for (const schedule of schedules) {
    if (!isScheduleDue(schedule)) continue;

    try {
      const requester = await prisma.appUser.findFirst({
        where: { schoolId: schedule.schoolId, role: "admin", status: "active" },
        select: { id: true },
      });
      if (!requester) {
        console.warn(`[worker] no active admin found for school ${schedule.schoolId}, skipping scheduled export`);
        continue;
      }

      await runCsvExport(schedule.schoolId, requester.id);
      await prisma.csvExportSchedule.update({ where: { id: schedule.id }, data: { lastRunAt: new Date() } });
      console.log(`[worker] ran scheduled export for school ${schedule.schoolId}`);
    } catch (err) {
      console.error(`[worker] scheduled export failed for school ${schedule.schoolId}`, err);
    }
  }
}

// Copyright compliance - uploaded context files/text are purged 24h after
// upload (see lib/contextRetention.ts). Runs every tick (60s), same as every
// other worker job - cheap no-op query when nothing has expired yet.
async function processContextRetention() {
  try {
    const purged = await deleteExpiredContextSources();
    if (purged > 0) console.log(`[worker] purged ${purged} expired context source(s)`);
  } catch (err) {
    console.error("[worker] context retention purge failed", err);
  }
}

// Deleted classes are restorable for CLASS_DELETE_GRACE_DAYS; after that the
// class and all its data are hard-deleted (see lib/class-lifecycle.ts).
async function processDeletedClassPurge() {
  try {
    const purged = await purgeExpiredClassSections();
    if (purged > 0) console.log(`[worker] permanently deleted ${purged} expired class(es)`);
  } catch (err) {
    console.error("[worker] deleted class purge failed", err);
  }
}

async function tick() {
  await processDueFollowUps();
  await processScheduledExports();
  await processContextRetention();
  await processDeletedClassPurge();
}

console.log(`[worker] started, ticking every ${TICK_MS}ms`);
tick();
setInterval(tick, TICK_MS);
