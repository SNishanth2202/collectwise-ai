import { defineTool } from "eve/tools";
import { never } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolCreateReminderDraft, toolGetRetailerProfile } from "@collectwise/domain";

export default defineTool({
  description: "Draft a polite, culturally appropriate reminder in English, Hindi, Punjabi, or Hinglish without sending it. Respects family restrictions.",
  inputSchema: z.object({
    retailerIdOrName: z.string().min(1),
    language: z.enum(["en", "hi", "pa", "hinglish"]).default("hinglish"),
    tone: z.enum(["NONE", "GENTLE", "POLITE_FIRM", "FIRM"]).default("POLITE_FIRM"),
    amountRupees: z.number().positive().optional(),
  }),
  approval: never(),
  async execute(input) {
    const prisma = getPrisma();
    const profile = await toolGetRetailerProfile(prisma, DEFAULT_ORG_ID, input.retailerIdOrName);
    if (!profile) return { error: `Retailer "${input.retailerIdOrName}" not found.` };

    const amountPaise = input.amountRupees
      ? Math.round(input.amountRupees * 100)
      : profile.truth.verifiedRecoverablePaise || profile.truth.recordedLedgerBalancePaise;

    return toolCreateReminderDraft({
      retailerName: profile.retailer.name,
      ownerName: profile.retailer.ownerName,
      amountPaise,
      language: input.language,
      tone: input.tone,
      scenarioTag: profile.retailer.scenarioTag,
      disputedPaise: profile.truth.disputedAmountPaise,
    });
  },
});
