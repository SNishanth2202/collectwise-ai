import { defineAgent } from "eve";
import { mockModel } from "eve/evals";

export default defineAgent({
  description: "Financial Truth Agent: reconciles balances, detects ledger contradictions, unallocated payments, and disputes using deterministic paise tools.",
  model: process.env.AI_GATEWAY_API_KEY
    ? process.env.EVE_AGENT_MODEL || "openai/gpt-4o-mini"
    : mockModel("Financial Truth check completed via deterministic engine."),
});
