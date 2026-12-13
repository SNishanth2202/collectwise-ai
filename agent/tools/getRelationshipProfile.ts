import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolGetRelationshipProfile } from "@collectwise/domain";

export default defineTool({
  description: "Retrieve Relationship Digital Twin scores, owner-defined restrictions, allowed channels, and maximum permitted tone for a retailer.",
  inputSchema: z.object({
    retailerIdOrName: z.string().min(1),
  }),
  approval: never(),
  async execute({ retailerIdOrName }) {
    const prisma = getPrisma();
    return toolGetRelationshipProfile(prisma, DEFAULT_ORG_ID, retailerIdOrName);
  },
});
