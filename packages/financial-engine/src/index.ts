import { formatPaiseINR } from "@collectwise/shared";

export interface FinancialInvoiceInput {
  id: string;
  invoiceNumber: string;
  issueDate: Date;
  dueDate: Date;
  totalAmountPaise: number;
  paidAmountPaise: number;
  creditedPaise: number;
  disputedPaise: number;
  status: string;
  daysPastDue: number;
  isSynthetic?: boolean;
}

export interface FinancialPaymentInput {
  id: string;
  amountPaise: number;
  unallocatedPaise: number;
  method: string;
  referenceNumber: string | null;
  verificationStatus: string; // VERIFIED | CLAIMED | UNALLOCATED_PENDING_CHECK | REFLECTED_ALREADY | REJECTED
  isAlreadyReflected: boolean;
  bankMatched: boolean;
  receivedAt: Date;
  allocatedPaise?: number;
}

export interface FinancialDisputeInput {
  id: string;
  invoiceId: string | null;
  type: string;
  amountPaise: number;
  status: string; // OPEN | EVIDENCE_REQUESTED | UNDER_REVIEW | RESOLVED_CREDIT | REJECTED
  description: string;
}

export interface FinancialCreditNoteInput {
  id: string;
  amountPaise: number;
  status: string; // PROPOSED | CONFIRMED | REJECTED
  reason: string;
}

export interface FinancialEvidenceInput {
  id: string;
  sourceType: string;
  claimedAmountPaise: number | null;
  verificationStatus: string; // UNVERIFIED | VERIFIED | CONTRADICTED | REJECTED
  title: string;
}

export interface FinancialSalesmanNoteInput {
  id: string;
  rawText: string;
  extractedEvents: string; // JSON
  recordedAt: Date;
}

export interface FinancialContradiction {
  code:
    | "DISPUTED_RETURN_UNRECORDED"
    | "UNALLOCATED_PAYMENT_REFLECTION_UNCERTAIN"
    | "UNVERIFIED_PAYMENT_CLAIM"
    | "STORE_CLOSURE_UNVERIFIED"
    | "CONTACT_CONFLICT"
    | "LEDGER_OVERPAYMENT";
  severity: "HIGH" | "MEDIUM" | "LOW";
  title: string;
  detail: string;
  amountPaise: number;
  sources: string[];
}

export interface RetailerTruthSummary {
  retailerId: string;
  recordedLedgerBalancePaise: number;
  overdueBalancePaise: number;
  maxDaysPastDue: number;
  verifiedRecoverablePaise: number;
  disputedAmountPaise: number;
  unallocatedPaymentPaise: number;
  claimedPaymentPaise: number;
  proposedCreditNotePaise: number;
  confirmedCreditNotePaise: number;
  unknownUncertainPaise: number;
  contradictions: FinancialContradiction[];
  hasUncertainBalance: boolean;
  recommendedDemandCapPaise: number;
  reconciliationRequired: boolean;
  ageingBucket: "CURRENT" | "1_15" | "16_30" | "31_60" | "61_90" | "90_PLUS";
}

export function getAgeingBucket(daysPastDue: number): RetailerTruthSummary["ageingBucket"] {
  if (daysPastDue <= 0) return "CURRENT";
  if (daysPastDue <= 15) return "1_15";
  if (daysPastDue <= 30) return "16_30";
  if (daysPastDue <= 60) return "31_60";
  if (daysPastDue <= 90) return "61_90";
  return "90_PLUS";
}

/**
 * Deterministic Financial Truth Engine calculation using strictly integer paise.
 * Never marks customer claims as verified without bank/ledger evidence.
 * Never subtracts an unallocated or already-reflected payment twice.
 */
export function calculateRetailerTruth(params: {
  retailerId: string;
  storeStatus?: string;
  invoices: FinancialInvoiceInput[];
  payments: FinancialPaymentInput[];
  disputes: FinancialDisputeInput[];
  creditNotes: FinancialCreditNoteInput[];
  evidences: FinancialEvidenceInput[];
  salesmanNotes?: FinancialSalesmanNoteInput[];
  hasInvalidContact?: boolean;
}): RetailerTruthSummary {
  const contradictions: FinancialContradiction[] = [];

  // 1. Recorded ledger balance from open/overdue/partial invoices (integer paise)
  let recordedLedgerBalancePaise = 0;
  let overdueBalancePaise = 0;
  let maxDaysPastDue = 0;

  for (const inv of params.invoices) {
    if (inv.isSynthetic && inv.status === "PAID") continue;
    const invOutstanding = Math.max(
      0,
      inv.totalAmountPaise - inv.paidAmountPaise - inv.creditedPaise
    );
    recordedLedgerBalancePaise += invOutstanding;
    if (invOutstanding > 0 && inv.daysPastDue > 0) {
      overdueBalancePaise += invOutstanding;
      if (inv.daysPastDue > maxDaysPastDue) {
        maxDaysPastDue = inv.daysPastDue;
      }
    }
  }

  // 2. Disputes (open/under review/evidence requested)
  let disputedAmountPaise = 0;
  for (const d of params.disputes) {
    if (["OPEN", "EVIDENCE_REQUESTED", "UNDER_REVIEW"].includes(d.status)) {
      disputedAmountPaise += Math.max(0, d.amountPaise);
      if (d.type === "DAMAGED_STOCK" || d.type === "SHORT_DELIVERY") {
        contradictions.push({
          code: "DISPUTED_RETURN_UNRECORDED",
          severity: "HIGH",
          title: `Unrecorded ${d.type.toLowerCase().replace("_", " ")} claim (${formatPaiseINR(d.amountPaise)})`,
          detail: d.description,
          amountPaise: d.amountPaise,
          sources: ["Invoice Ledger", "Customer Claim", "Return Receipts"],
        });
      }
    }
  }

  // 3. Credit notes (separate proposed vs confirmed; confirmed already reduces invoice.creditedPaise)
  let proposedCreditNotePaise = 0;
  let confirmedCreditNotePaise = 0;
  for (const cn of params.creditNotes) {
    if (cn.status === "PROPOSED") {
      proposedCreditNotePaise += Math.max(0, cn.amountPaise);
    } else if (cn.status === "CONFIRMED") {
      confirmedCreditNotePaise += Math.max(0, cn.amountPaise);
    }
  }

  // 4. Payments: unallocated vs claimed vs already-reflected (NEVER subtract twice!)
  let unallocatedPaymentPaise = 0;
  let claimedPaymentPaise = 0;
  let uncertainReflectionPaise = 0;

  for (const p of params.payments) {
    if (p.verificationStatus === "REJECTED") continue;

    if (p.verificationStatus === "CLAIMED") {
      claimedPaymentPaise += Math.max(0, p.amountPaise);
      contradictions.push({
        code: "UNVERIFIED_PAYMENT_CLAIM",
        severity: "MEDIUM",
        title: `Unverified payment claim (${formatPaiseINR(p.amountPaise)})`,
        detail: `Customer submitted ${p.method} claim${p.referenceNumber ? ` (${p.referenceNumber})` : ""} awaiting bank verification.`,
        amountPaise: p.amountPaise,
        sources: ["Customer Claim", "Payment Records", "Bank Feed"],
      });
      continue;
    }

    if (p.verificationStatus === "UNALLOCATED_PENDING_CHECK") {
      // Unallocated payment where reflection in invoice ledger is uncertain!
      const unalloc = Math.max(0, p.unallocatedPaise || p.amountPaise);
      unallocatedPaymentPaise += unalloc;
      if (!p.isAlreadyReflected) {
        uncertainReflectionPaise += unalloc;
        contradictions.push({
          code: "UNALLOCATED_PAYMENT_REFLECTION_UNCERTAIN",
          severity: "HIGH",
          title: `Unallocated ${p.method} payment (${formatPaiseINR(unalloc)}) reflection unverified`,
          detail: `Payment${p.referenceNumber ? ` ref ${p.referenceNumber}` : ""} received without invoice mapping. Verify whether ledger balance (${formatPaiseINR(recordedLedgerBalancePaise)}) already reflects it before sending a demand.`,
          amountPaise: unalloc,
          sources: ["Invoice Ledger", "Bank / UPI Records", "Payment Allocation"],
        });
      }
      continue;
    }

    if (p.verificationStatus === "VERIFIED" && !p.isAlreadyReflected && p.unallocatedPaise > 0) {
      unallocatedPaymentPaise += p.unallocatedPaise;
    }
  }

  // 5. Evidence contradictions (unverified screenshots or return receipts)
  for (const ev of params.evidences) {
    if (ev.verificationStatus === "UNVERIFIED" && ev.sourceType === "UPI_SCREENSHOT") {
      const alreadyFlagged = contradictions.some((c) => c.code === "UNVERIFIED_PAYMENT_CLAIM");
      if (!alreadyFlagged && ev.claimedAmountPaise) {
        contradictions.push({
          code: "UNVERIFIED_PAYMENT_CLAIM",
          severity: "MEDIUM",
          title: `Payment screenshot uploaded (${formatPaiseINR(ev.claimedAmountPaise)}) — not yet confirmed`,
          detail: "A screenshot is supporting evidence only, not confirmed settlement.",
          amountPaise: ev.claimedAmountPaise,
          sources: ["Uploaded Evidence", "Bank Settlement"],
        });
      }
    }
  }

  // 6. Store closure / renovation uncertainty (e.g., Royal Mart)
  let storeUncertaintyPaise = 0;
  if (params.storeStatus === "RENOVATION_UNVERIFIED") {
    storeUncertaintyPaise = recordedLedgerBalancePaise;
    contradictions.push({
      code: "STORE_CLOSURE_UNVERIFIED",
      severity: "HIGH",
      title: "Store closed on last 2 visits — renovation unverified",
      detail: "Neighbour reported renovation, but physical verification by salesman is incomplete.",
      amountPaise: recordedLedgerBalancePaise,
      sources: ["Salesman Notes", "Physical Store Status"],
    });
  }

  if (params.hasInvalidContact) {
    contradictions.push({
      code: "CONTACT_CONFLICT",
      severity: "HIGH",
      title: "Primary phone number invalid / ownership changed",
      detail: "Outreach blocked until new owner contact is physically verified.",
      amountPaise: 0,
      sources: ["Contact Directory", "Salesman Notes"],
    });
  }

  // Compute unknown/uncertain and verified recoverable balance deterministically.
  // Note: disputedAmountPaise and uncertainReflectionPaise are bounded by recordedLedgerBalancePaise.
  const boundedDisputed = Math.min(recordedLedgerBalancePaise, disputedAmountPaise);
  const remainingAfterDispute = Math.max(0, recordedLedgerBalancePaise - boundedDisputed);

  // For verified unallocated payments that are NOT yet reflected in invoice paidAmountPaise:
  // Only subtract verified unallocated payments once (never if isAlreadyReflected is true).
  let verifiedUnallocatedOffset = 0;
  for (const p of params.payments) {
    if (p.verificationStatus === "VERIFIED" && !p.isAlreadyReflected && p.unallocatedPaise > 0) {
      verifiedUnallocatedOffset += p.unallocatedPaise;
    }
  }
  verifiedUnallocatedOffset = Math.min(remainingAfterDispute, verifiedUnallocatedOffset);

  const boundedUncertainReflection = Math.min(
    remainingAfterDispute - verifiedUnallocatedOffset,
    uncertainReflectionPaise
  );

  // Proposed credit notes represent potential downward adjustment if approved
  const boundedProposedCredit = Math.min(
    remainingAfterDispute - verifiedUnallocatedOffset,
    proposedCreditNotePaise
  );

  const unknownUncertainPaise =
    storeUncertaintyPaise > 0
      ? recordedLedgerBalancePaise
      : Math.max(boundedUncertainReflection, claimedPaymentPaise > 0 ? Math.min(remainingAfterDispute, claimedPaymentPaise) : 0);

  // Verified recoverable = recorded - disputed - verifiedUnallocatedOffset - uncertainReflection (only undisputed, confirmed, certain balance)
  const verifiedRecoverablePaise = Math.max(
    0,
    recordedLedgerBalancePaise -
      boundedDisputed -
      verifiedUnallocatedOffset -
      boundedUncertainReflection
  );

  const hasUncertainBalance =
    disputedAmountPaise > 0 ||
    uncertainReflectionPaise > 0 ||
    claimedPaymentPaise > 0 ||
    storeUncertaintyPaise > 0;

  return {
    retailerId: params.retailerId,
    recordedLedgerBalancePaise,
    overdueBalancePaise,
    maxDaysPastDue,
    verifiedRecoverablePaise,
    disputedAmountPaise,
    unallocatedPaymentPaise,
    claimedPaymentPaise,
    proposedCreditNotePaise: boundedProposedCredit,
    confirmedCreditNotePaise,
    unknownUncertainPaise,
    contradictions,
    hasUncertainBalance,
    recommendedDemandCapPaise: verifiedRecoverablePaise,
    reconciliationRequired: contradictions.length > 0,
    ageingBucket: getAgeingBucket(maxDaysPastDue),
  };
}

/**
 * Deterministic payment allocation preview (FIFO oldest overdue invoice first),
 * preventing double-counting and overpayment.
 */
export function computeFifoAllocation(
  paymentAmountPaise: number,
  invoices: FinancialInvoiceInput[]
): Array<{ invoiceId: string; invoiceNumber: string; allocatePaise: number }> {
  let remaining = Math.max(0, Math.round(paymentAmountPaise));
  const sorted = [...invoices]
    .map((inv) => ({
      ...inv,
      outstanding: Math.max(0, inv.totalAmountPaise - inv.paidAmountPaise - inv.creditedPaise),
    }))
    .filter((inv) => inv.outstanding > 0)
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());

  const allocations: Array<{ invoiceId: string; invoiceNumber: string; allocatePaise: number }> = [];
  for (const inv of sorted) {
    if (remaining <= 0) break;
    const allocatePaise = Math.min(remaining, inv.outstanding);
    allocations.push({
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      allocatePaise,
    });
    remaining -= allocatePaise;
  }
  return allocations;
}

export interface FourWeekForecastBucket {
  weekLabel: string;
  weekStart: string;
  confirmedPromisesPaise: number;
  expectedHeuristicPaise: number;
  totalProjectedPaise: number;
  isSimulated: boolean;
}

/**
 * Build a 4-week cash flow forecast from verified promises and undisputed recoverable balances.
 * Never counts disputed or unverified amounts as guaranteed inflows.
 */
export function buildFourWeekForecast(params: {
  referenceDate: Date;
  truths: RetailerTruthSummary[];
  promises: Array<{
    retailerId: string;
    amountPaise: number;
    promisedDate: Date | null;
    status: string;
    isAmbiguous: boolean;
  }>;
}): FourWeekForecastBucket[] {
  const buckets: FourWeekForecastBucket[] = [];
  const startMs = params.referenceDate.getTime();

  for (let w = 0; w < 4; w++) {
    const wStart = new Date(startMs + w * 7 * 86400_000);
    const wEnd = new Date(startMs + (w + 1) * 7 * 86400_000);

    let confirmedPromisesPaise = 0;
    for (const pr of params.promises) {
      if (
        (pr.status === "PENDING" || pr.status === "RESCHEDULED") &&
        !pr.isAmbiguous &&
        pr.promisedDate &&
        pr.promisedDate.getTime() >= wStart.getTime() &&
        pr.promisedDate.getTime() < wEnd.getTime()
      ) {
        confirmedPromisesPaise += Math.max(0, pr.amountPaise);
      }
    }

    // Heuristic expected inflow from undisputed recoverable balances (excluding disputed/uncertain)
    let expectedHeuristicPaise = 0;
    for (const tr of params.truths) {
      if (tr.verifiedRecoverablePaise <= 0) continue;
      // Weight earlier buckets slightly higher for recent/reliable accounts
      const weight =
        tr.maxDaysPastDue <= 20 ? (w === 0 ? 0.45 : w === 1 ? 0.35 : 0.1) : w === 0 ? 0.12 : w === 1 ? 0.18 : 0.15;
      expectedHeuristicPaise += Math.round(tr.verifiedRecoverablePaise * weight);
    }

    buckets.push({
      weekLabel: `Week ${w + 1}`,
      weekStart: wStart.toISOString().slice(0, 10),
      confirmedPromisesPaise,
      expectedHeuristicPaise,
      totalProjectedPaise: confirmedPromisesPaise + expectedHeuristicPaise,
      isSimulated: true,
    });
  }

  return buckets;
}

/**
 * Only calculate DSO when required historical credit sales and receivables window data exist.
 */
export function calculateDSO(params: {
  totalReceivablesPaise: number;
  creditSalesInPeriodPaise: number | null;
  periodDays: number | null;
}): { dsoDays: number | null; available: boolean; note: string } {
  if (
    params.creditSalesInPeriodPaise === null ||
    params.creditSalesInPeriodPaise <= 0 ||
    params.periodDays === null ||
    params.periodDays <= 0
  ) {
    return {
      dsoDays: null,
      available: false,
      note: "DSO unavailable: complete historical credit sales ledger for the selected window is required.",
    };
  }
  const dsoDays = Math.round(
    (params.totalReceivablesPaise / params.creditSalesInPeriodPaise) * params.periodDays
  );
  return {
    dsoDays,
    available: true,
    note: `Calculated over ${params.periodDays}-day synthetic/historical sales window.`,
  };
}
