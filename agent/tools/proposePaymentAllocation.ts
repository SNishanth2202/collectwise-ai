import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolProposePaymentAllocation } from "@collectwise/domain";

export default defineTool({
  description: "Propose FIFO allocation of an unallocated payment and queue owner/accountant reconciliation approval.",
  inputSchema: z.object({
    retailerId: z.string().min(1),
    paymentId: z.string().min(1),
    alreadyReflectedInLedger: z.boolean().optional().default(false),
  }),
  approval: never(),
  async execute(input) {
    const prisma = getPrisma();
    return toolProposePaymentAllocation(prisma, DEFAULT_ORG_ID, input);
  },
});
