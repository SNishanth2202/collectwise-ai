import { defineAgent } from "eve";
import { mockModel } from "eve/evals";

export default defineAgent({
  description: "Follow-up Agent: monitors payment promise deadlines, flags broken promises, and creates follow-up tasks for Bittu and Gurpreet.",
  model: process.env.AI_GATEWAY_API_KEY
    ? process.env.EVE_AGENT_MODEL || "openai/gpt-4o-mini"
    : mockModel("Follow-up and promise checks completed."),
});
