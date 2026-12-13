import { defineSchedule } from "eve/schedules";

export default defineSchedule({
  cron: "0 10,16 * * *",
  timezone: "Asia/Kolkata",
  content:
    "Check upcoming and broken payment promises across all retailers and schedule internal follow-up tasks without sending unapproved messages.",
});
