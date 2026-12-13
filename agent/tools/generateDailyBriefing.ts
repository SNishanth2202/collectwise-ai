import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolGenerateDailyBriefing } from "@collectwise/domain";

export default defineTool({
  description: "Generate Today's AI Briefing summarizing top priorities, protected accounts, disputes, and pending approvals.",
  inputSchema: z.object({}),
  approval: never(),
  async execute() {
    const prisma = getPrisma();
    return toolGenerateDailyBriefing(prisma, DEFAULT_ORG_ID);
  },
});
