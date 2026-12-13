import { defineAgent } from "eve";
import { anthropic } from "eve/models/anthropic";
import { openai } from "eve/models/openai";
import { mockModel } from "eve/evals";

function resolveModel() {
  if (process.env.AI_GATEWAY_API_KEY) {
    return process.env.EVE_AGENT_MODEL || "openai/gpt-4o-mini";
  }
  if (process.env.OPENAI_API_KEY) {
    return openai("gpt-4o-mini");
  }
  if (process.env.ANTHROPIC_API_KEY) {
    return anthropic("claude-sonnet-4-5");
  }
  // Local deterministic fallback when no external LLM API key is configured
  return mockModel(
    ({ lastUserMessage }) =>
      `[Local Deterministic Mode] Received query: "${lastUserMessage}". Configure AI_GATEWAY_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY on Node >= 24 for live LLM orchestration.`
  );
}

export default defineAgent({
  model: resolveModel(),
  approval: ({ toolName }) => {
    const gatedTools = new Set([
      "requestApproval",
      "executeApprovedAction",
      "createDispute",
      "proposePaymentAllocation",
    ]);
    if (gatedTools.has(toolName)) {
      return "user-approval";
    }
    return undefined;
  },
});
