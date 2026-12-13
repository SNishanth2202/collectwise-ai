import { defineAgent } from "eve";
import { mockModel } from "eve/evals";

export default defineAgent({
  description: "Negotiation Agent: parses customer replies, extracts instalment/promise commitments, detects ambiguous dates, and enforces negotiation bounds.",
  model: process.env.AI_GATEWAY_API_KEY
    ? process.env.EVE_AGENT_MODEL || "openai/gpt-4o-mini"
    : mockModel("Negotiation terms structured for owner approval."),
});
