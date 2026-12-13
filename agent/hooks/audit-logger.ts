import { defineHook } from "eve/hooks";
import { DEFAULT_ORG_ID, getPrisma, recordAuditLog } from "@collectwise/domain";

export default defineHook({
  events: {
    async "session.started"(_event, ctx) {
      const prisma = getPrisma();
      await recordAuditLog(prisma, {
        organisationId: DEFAULT_ORG_ID,
        actorId: ctx.session.id,
        actorRole: "AGENT",
        action: "EVE_SESSION_STARTED",
        entityType: "AgentSession",
        entityId: ctx.session.id,
        reason: "Eve agent session started.",
        result: "SUCCESS",
      });
    },
    async "call.settled"(event, ctx) {
      const prisma = getPrisma();
      await recordAuditLog(prisma, {
        organisationId: DEFAULT_ORG_ID,
        actorId: ctx.session.id,
        actorRole: "AGENT",
        action: "EVE_TOOL_CALL_SETTLED",
        entityType: "ToolCall",
        entityId: event.data.callId,
        reason: `Tool call settled with outcome ${event.data.outcome}`,
        result: event.data.outcome === "completed" ? "SUCCESS" : "ERROR",
      });
    },
  },
});
