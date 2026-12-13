import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolDetectLedgerConflicts } from "@collectwise/domain";

export default defineTool({
  description: "Detect contradictions across invoice records, payments, bank transactions, salesman notes, customer claims, return receipts, and store status.",
  inputSchema: z.object({
    retailerId: z.string().optional(),
  }),
  approval: never(),
  async execute({ retailerId }) {
    const prisma = getPrisma();
    return toolDetectLedgerConflicts(prisma, DEFAULT_ORG_ID, retailerId);
  },
});
