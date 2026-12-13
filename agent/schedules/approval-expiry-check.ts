import { defineSchedule } from "eve/schedules";

export default defineSchedule({
  cron: "0 18 * * *",
  timezone: "Asia/Kolkata",
  content:
    "Sweep pending approvals for expiration or ledgerVersion mismatch and mark stale approvals as invalidated.",
});
