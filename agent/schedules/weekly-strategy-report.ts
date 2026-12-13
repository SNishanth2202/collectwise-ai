import { defineSchedule } from "eve/schedules";

export default defineSchedule({
  cron: "30 8 * * 1",
  timezone: "Asia/Kolkata",
  content:
    "Run generateWeeklyReport to prepare Monday collection strategy summary and 4-week cash flow forecast.",
});
