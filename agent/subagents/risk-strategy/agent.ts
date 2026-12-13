import { defineAgent } from "eve";
import { mockModel } from "eve/evals";

export default defineAgent({
  description: "Risk and Strategy Agent: computes collection priority rankings, compares simulated strategies, and builds CashFlow Mission recovery plans.",
  model: process.env.AI_GATEWAY_API_KEY
    ? process.env.EVE_AGENT_MODEL || "openai/gpt-4o-mini"
    : mockModel("Strategy comparison completed."),
});
