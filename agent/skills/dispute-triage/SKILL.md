---
description: Triage damaged stock claims, return receipts, and unallocated UPI payments without double-subtracting or demanding disputed amounts.
---

# Dispute & Reconciliation Triage Skill

Use when a retailer reports damaged stock returns (Kapoor Kiryana ₹12,000) or unallocated payments (Jain Departmental ₹25,000 UPI):

1. Call `calculateVerifiedBalance` and `detectLedgerConflicts`.
2. Separate `recordedLedgerBalancePaise`, `disputedAmountPaise`, `unallocatedPaymentPaise`, and `verifiedRecoverablePaise`.
3. Never demand the disputed amount or send an automated demand while an unallocated payment's reflection in the ledger is unverified.
4. Request supporting evidence (return receipt photo / UTR reference) and propose allocation via `proposePaymentAllocation`.
