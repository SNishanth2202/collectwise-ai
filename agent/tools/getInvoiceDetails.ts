import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolGetInvoiceDetails } from "@collectwise/domain";

export default defineTool({
  description: "Inspect invoice records including paid, credited, and disputed paise amounts.",
  inputSchema: z.object({
    retailerId: z.string().optional(),
    invoiceNumber: z.string().optional(),
  }),
  approval: never(),
  async execute(input) {
    const prisma = getPrisma();
    return toolGetInvoiceDetails(prisma, DEFAULT_ORG_ID, input);
  },
});
