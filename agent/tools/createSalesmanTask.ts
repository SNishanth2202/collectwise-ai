import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolCreateSalesmanTask } from "@collectwise/domain";

export default defineTool({
  description: "Create a field verification or collection visit task for salesman Bittu.",
  inputSchema: z.object({
    retailerId: z.string().min(1),
    taskType: z.enum([
      "COLLECTION_VISIT",
      "CONTACT_VERIFICATION",
      "STORE_VERIFICATION",
      "EVIDENCE_COLLECTION",
      "DISPUTE_CHECK",
      "FOLLOW_UP",
    ]),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("HIGH"),
    title: z.string().min(1),
    talkingPoints: z.array(z.string()).default([]),
  }),
  approval: never(),
  async execute(input) {
    const prisma = getPrisma();
    return toolCreateSalesmanTask(prisma, DEFAULT_ORG_ID, input);
  },
});
