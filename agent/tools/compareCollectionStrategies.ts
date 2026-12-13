import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolCompareCollectionStrategies } from "@collectwise/domain";

export default defineTool({
  description: "Compare simulated collection strategies (wait, gentle, polite-firm, instalments, owner call, salesman visit, dispute-first) for a retailer.",
  inputSchema: z.object({
    retailerIdOrName: z.string().min(1),
    priorityFocus: z.enum(["RELATIONSHIP", "BALANCED", "SPEED"]).optional().default("BALANCED"),
  }),
  approval: never(),
  async execute({ retailerIdOrName, priorityFocus }) {
    const prisma = getPrisma();
    return toolCompareCollectionStrategies(prisma, DEFAULT_ORG_ID, retailerIdOrName, priorityFocus);
  },
});
