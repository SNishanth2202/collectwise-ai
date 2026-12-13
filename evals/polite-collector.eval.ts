import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description: "Verify Polite Collector enforces Malhotra family restriction and Kapoor dispute protection.",
  async test(t) {
    const turn = await t.send("Why did the agent decide not to contact Malhotra Stores or demand ₹38,000 from Kapoor Kiryana?");
    t.succeeded();
    t.calledTool("getRetailers").soft();
    t.check(turn.reply, includes("Malhotra")).soft();
  },
});
