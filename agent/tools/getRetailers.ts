import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolGetRetailers } from "@collectwise/domain";

export default defineTool({
  description: "List all retailers in the organisation with verified balances, overdue ageing, relationship scores, and contact status.",
  inputSchema: z.object({
    search: z.string().optional().describe("Optional retailer name, code, or scenario tag filter."),
    scenarioTag: z.string().optional(),
  }),
  approval: never(),
  async execute(input) {
    const prisma = getPrisma();
    return toolGetRetailers(prisma, DEFAULT_ORG_ID, input);
  },
});
