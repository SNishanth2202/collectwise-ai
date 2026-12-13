import { defineAgent } from "eve";
import { openai } from "eve/models/openai";

function resolveModel() {
  if (process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN) {
    return process.env.EVE_AGENT_MODEL || "openai/gpt-4o-mini";
  }
  return openai("gpt-4o-mini");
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
