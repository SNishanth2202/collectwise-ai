import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolValidateReminder } from "@collectwise/domain";

export default defineTool({
  description: "Run deterministic Relationship Protection Firewall validation on a proposed reminder before requesting approval or sending.",
  inputSchema: z.object({
    retailerId: z.string().min(1),
    channel: z.enum(["WHATSAPP_SIMULATED", "WHATSAPP_CLOUD", "SMS", "PHONE_SCRIPT", "OWNER_PRIVATE"]),
    tone: z.enum(["NONE", "GENTLE", "POLITE_FIRM", "FIRM"]),
    amountPaise: z.number().int().nonnegative(),
    content: z.string().min(1),
    approvalId: z.string().optional(),
  }),
  approval: never(),
  async execute(input) {
    const prisma = getPrisma();
    return toolValidateReminder(prisma, DEFAULT_ORG_ID, {
      ...input,
      bypassTimingChecksForPreview: true,
    });
  },
});
