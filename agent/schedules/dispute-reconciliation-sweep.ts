import { defineSchedule } from "eve/schedules";

export default defineSchedule({
  cron: "0 11 * * *",
  timezone: "Asia/Kolkata",
  content:
    "Run detectLedgerConflicts to surface unallocated UPI receipts and open damaged-stock disputes for owner/accountant reconciliation.",
});
