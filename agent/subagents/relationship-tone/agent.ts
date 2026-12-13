import { defineAgent } from "eve";
import { mockModel } from "eve/evals";

export default defineAgent({
  description: "Relationship and Tone Agent: enforces relationship restrictions, selects Punjabi/Hindi/English tone, and runs Relationship Protection Firewall checks.",
  model: process.env.AI_GATEWAY_API_KEY
    ? process.env.EVE_AGENT_MODEL || "openai/gpt-4o-mini"
    : mockModel("Tone and firewall verification completed."),
});
