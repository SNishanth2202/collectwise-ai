import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolGenerateCashFlowPlan } from "@collectwise/domain";

export default defineTool({
  description: "Generate a constrained CashFlow Mission reverse collection plan for a target rupee amount and deadline, excluding disputed/uncertain/prohibited accounts.",
  inputSchema: z.object({
    targetAmountRupees: z.number().positive(),
    maxEffort: z.enum(["LOW", "MEDIUM", "HIGH"]).optional().default("MEDIUM"),
    relationshipProtection: z.enum(["STANDARD", "HIGH", "STRICT"]).optional().default("HIGH"),
    persist: z.boolean().optional().default(false),
  }),
  approval: never(),
  async execute(input) {
    const prisma = getPrisma();
    return toolGenerateCashFlowPlan(prisma, DEFAULT_ORG_ID, {
      targetAmountPaise: Math.round(input.targetAmountRupees * 100),
      maxEffort: input.maxEffort,
      relationshipProtection: input.relationshipProtection,
      persist: input.persist,
    });
  },
});
