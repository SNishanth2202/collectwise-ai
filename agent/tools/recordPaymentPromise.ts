import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolRecordPaymentPromise } from "@collectwise/domain";

export default defineTool({
  description: "Parse and record a payment promise in English, Hindi, Punjabi, or Hinglish using Asia/Kolkata time. Flags ambiguous expressions instead of fabricating dates.",
  inputSchema: z.object({
    retailerId: z.string().min(1),
    rawExpression: z.string().min(1),
    sourceChannel: z.string().default("WHATSAPP_SIMULATOR"),
    fallbackAmountPaise: z.number().int().nonnegative().optional(),
  }),
  approval: never(),
  async execute(input) {
    const prisma = getPrisma();
    return toolRecordPaymentPromise(prisma, DEFAULT_ORG_ID, input);
  },
});
