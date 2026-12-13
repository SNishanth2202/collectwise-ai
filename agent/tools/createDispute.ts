import { defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolCreateDispute } from "@collectwise/domain";

export default defineTool({
  description: "Record a customer invoice dispute and automatically invalidate stale pending reminder approvals.",
  inputSchema: z.object({
    retailerId: z.string().min(1),
    invoiceId: z.string().optional(),
    type: z.enum(["DAMAGED_STOCK", "SHORT_DELIVERY", "RATE_DIFFERENCE", "ALREADY_PAID"]),
    amountPaise: z.number().int().positive(),
    description: z.string().min(1),
    raisedBy: z.string().default("AGENT"),
  }),
  approval: always(),
  async execute(input) {
    const prisma = getPrisma();
    return toolCreateDispute(prisma, DEFAULT_ORG_ID, input);
  },
});
