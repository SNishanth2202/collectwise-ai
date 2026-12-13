import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolGetPaymentHistory } from "@collectwise/domain";

export default defineTool({
  description: "Inspect payment history, unallocated UPI/NEFT receipts, and verification statuses.",
  inputSchema: z.object({
    retailerId: z.string().optional(),
  }),
  approval: never(),
  async execute({ retailerId }) {
    const prisma = getPrisma();
    return toolGetPaymentHistory(prisma, DEFAULT_ORG_ID, retailerId);
  },
});
