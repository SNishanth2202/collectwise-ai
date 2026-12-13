import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolCalculateVerifiedBalance } from "@collectwise/domain";

export default defineTool({
  description: "Deterministically calculate recorded ledger balance, verified recoverable balance, disputed amount, unallocated payments, and uncertainty for a retailer using integer paise.",
  inputSchema: z.object({
    retailerIdOrName: z.string().min(1),
  }),
  approval: never(),
  async execute({ retailerIdOrName }) {
    const prisma = getPrisma();
    const res = await toolCalculateVerifiedBalance(prisma, DEFAULT_ORG_ID, retailerIdOrName);
    return res ?? { found: false, error: `Retailer "${retailerIdOrName}" not found.` };
  },
});
