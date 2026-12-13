import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolGenerateWeeklyReport } from "@collectwise/domain";

export default defineTool({
  description: "Generate the weekly collection strategy report with 4-week cash flow forecast.",
  inputSchema: z.object({}),
  approval: never(),
  async execute() {
    const prisma = getPrisma();
    return toolGenerateWeeklyReport(prisma, DEFAULT_ORG_ID);
  },
});
