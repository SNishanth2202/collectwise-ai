import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolGetRetailerProfile } from "@collectwise/domain";

export default defineTool({
  description: "Fetch complete retailer profile including invoices, payments, disputes, salesman notes, relationship restrictions, digital twin scores, and strategy options.",
  inputSchema: z.object({
    retailerIdOrName: z.string().min(1).describe("Retailer ID, code, scenarioTag, or name (e.g. 'Arora General Store')."),
  }),
  approval: never(),
  async execute({ retailerIdOrName }) {
    const prisma = getPrisma();
    const profile = await toolGetRetailerProfile(prisma, DEFAULT_ORG_ID, retailerIdOrName);
    if (!profile) {
      return { found: false, error: `Retailer "${retailerIdOrName}" not found.` };
    }
    return { found: true, profile };
  },
});
