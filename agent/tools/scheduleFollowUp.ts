import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolScheduleFollowUp } from "@collectwise/domain";

export default defineTool({
  description: "Schedule a follow-up check-in task on a specific ISO timestamp (resolved in Asia/Kolkata).",
  inputSchema: z.object({
    retailerId: z.string().min(1),
    title: z.string().min(1),
    dueDateISO: z.string().datetime(),
    priority: z.enum(["LOW", "MEDIUM", "HIGH"]).default("MEDIUM"),
  }),
  approval: never(),
  async execute(input) {
    const prisma = getPrisma();
    return toolScheduleFollowUp(prisma, DEFAULT_ORG_ID, {
      retailerId: input.retailerId,
      title: input.title,
      dueDate: new Date(input.dueDateISO),
      priority: input.priority,
    });
  },
});
