import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolCalculateCollectionPriority } from "@collectwise/domain";

export default defineTool({
  description: "Calculate deterministic collection priority rankings across all retailers using configurable heuristic weights.",
  inputSchema: z.object({
    overdueAmountWeight: z.number().min(0).max(1).optional(),
    ageingWeight: z.number().min(0).max(1).optional(),
    brokenPromiseWeight: z.number().min(0).max(1).optional(),
  }),
  approval: never(),
  async execute(input) {
    const prisma = getPrisma();
    const weights =
      input.overdueAmountWeight !== undefined &&
      input.ageingWeight !== undefined &&
      input.brokenPromiseWeight !== undefined
        ? {
            overdueAmountWeight: input.overdueAmountWeight,
            ageingWeight: input.ageingWeight,
            brokenPromiseWeight: input.brokenPromiseWeight,
          }
        : undefined;
    return toolCalculateCollectionPriority(prisma, DEFAULT_ORG_ID, weights);
  },
});
