import { defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";
import { DEFAULT_ORG_ID, getPrisma, toolRequestApproval } from "@collectwise/domain";

export default defineTool({
  description: "Queue an approval request in the owner's Approval Centre, bound via SHA-256 hash to recipient, amount, content, and ledger version.",
  inputSchema: z.object({
    retailerId: z.string().min(1),
    actionType: z.enum([
      "CUSTOMER_MESSAGE",
      "INSTALMENT_PROPOSAL",
      "SALESMAN_VISIT",
      "PAYMENT_ALLOCATION",
      "CREDIT_POLICY",
      "DISPUTE_RESOLUTION",
    ]),
    tone: z.enum(["NONE", "GENTLE", "POLITE_FIRM", "FIRM"]).default("POLITE_FIRM"),
    language: z.enum(["en", "hi", "pa", "hinglish"]).default("hinglish"),
    amountPaise: z.number().int().nonnegative(),
    proposedContent: z.string().min(1),
    rationale: z.string().min(1),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) =>
      `Queue ${input.actionType} approval for retailer ${input.retailerId} (₹${Math.round(input.amountPaise / 100)})?`,
  },
  async execute(input) {
    const prisma = getPrisma();
    return toolRequestApproval(prisma, DEFAULT_ORG_ID, input);
  },
});
