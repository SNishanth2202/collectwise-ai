import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolGetAuditHistory } from "@collectwise/domain";

export default defineTool({
  description: "Retrieve recent audit logs, policy firewall violations, and agent runs.",
  inputSchema: z.object({
    limit: z.number().int().min(1).max(200).optional().default(50),
  }),
  approval: never(),
  async execute({ limit }) {
    const prisma = getPrisma();
    return toolGetAuditHistory(prisma, DEFAULT_ORG_ID, limit);
  },
});
