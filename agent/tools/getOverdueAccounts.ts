import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolGetOverdueAccounts } from "@collectwise/domain";

export default defineTool({
  description: "List overdue accounts sorted by collection priority score, optionally filtered by minimum days past due.",
  inputSchema: z.object({
    minDaysPastDue: z.number().int().min(0).optional().default(0),
  }),
  approval: never(),
  async execute({ minDaysPastDue }) {
    const prisma = getPrisma();
    return toolGetOverdueAccounts(prisma, DEFAULT_ORG_ID, minDaysPastDue);
  },
});
