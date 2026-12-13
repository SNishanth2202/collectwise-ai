import { defineSchedule } from "eve/schedules";

export default defineSchedule({
  cron: "0 9 * * 1-6",
  timezone: "Asia/Kolkata",
  content:
    "Generate Today's AI Briefing using generateDailyBriefing, detectLedgerConflicts, and check broken promises. Queue draft approvals only; never send external reminders autonomously.",
});
