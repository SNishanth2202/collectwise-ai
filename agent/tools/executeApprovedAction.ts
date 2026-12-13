import { defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolExecuteApprovedAction } from "@collectwise/domain";

export default defineTool({
  description: "Execute an APPROVED action after revalidating the Relationship Protection Firewall, binding hash, and idempotency key.",
  inputSchema: z.object({
    approvalId: z.string().min(1),
    actorId: z.string().default("usr-gurpreet"),
    actorRole: z.string().default("OWNER"),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) => `Execute approved action ${input.approvalId}?`,
  },
  async execute(input) {
    const prisma = getPrisma();
    return toolExecuteApprovedAction(prisma, DEFAULT_ORG_ID, input);
  },
});
