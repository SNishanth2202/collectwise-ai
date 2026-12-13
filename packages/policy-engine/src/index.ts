import {
  computeApprovalBindingHash,
  detectPromptInjection,
  formatPaiseINR,
  isWithinWorkingHoursIST,
  type ToneLevel,
} from "@collectwise/shared";
import type { RetailerTruthSummary } from "@collectwise/financial-engine";

const TONE_RANK: Record<ToneLevel, number> = {
  NONE: 0,
  GENTLE: 1,
  POLITE_FIRM: 2,
  FIRM: 3,
};

export interface FirewallViolation {
  ruleCode:
    | "OPT_OUT"
    | "FORMAL_PROHIBITED"
    | "INVALID_CONTACT"
    | "CHANNEL_NOT_ALLOWED"
    | "TONE_EXCEEDS_MAX"
    | "ZERO_VERIFIED_BALANCE"
    | "DISPUTED_AMOUNT_INCLUDED"
    | "UNALLOCATED_UNCERTAIN"
    | "STORE_STATUS_UNVERIFIED"
    | "QUIET_HOURS"
    | "COOLDOWN_ACTIVE"
    | "MISSING_APPROVAL"
    | "APPROVAL_INVALIDATED"
    | "DUPLICATE_SEND"
    | "UNRESOLVED_BLOCKING_TASK"
    | "PROMPT_INJECTION";
  reason: string;
}

export interface FirewallInput {
  retailerId: string;
  retailerName: string;
  channel: string; // WHATSAPP_SIMULATED | WHATSAPP_CLOUD | SMS | PHONE_SCRIPT | OWNER_PRIVATE
  tone: ToneLevel;
  maxPermittedTone: ToneLevel;
  orgMaxAllowedTone: ToneLevel;
  allowedChannels: string[];
  formalRemindersBlocked: boolean;
  optOut: boolean;
  storeStatus: string;
  contactVerificationStatus: string; // VERIFIED | INVALID | UNVERIFIED | CHANGED
  recipientPhone: string | null;
  amountPaise: number;
  messageContent: string;
  ledgerVersion: number;
  lastContactedAt: Date | null;
  truth: RetailerTruthSummary;
  settings: {
    workingHoursStart: string;
    workingHoursEnd: string;
    quietHoursEnabled: boolean;
    cooldownHours: number;
    requireOwnerApproval: boolean;
  };
  approval?: {
    id: string;
    status: string;
    bindingHash: string;
    ledgerVersion: number;
    expiresAt: Date | null;
  } | null;
  existingIdempotencyMatch?: boolean;
  recentDuplicateMessage?: boolean;
  unresolvedBlockingTasks?: Array<{ taskType: string; title: string }>;
  now?: Date;
  bypassTimingChecksForPreview?: boolean;
}

export interface FirewallResult {
  allowed: boolean;
  decision: "ALLOW" | "BLOCK" | "NEEDS_APPROVAL";
  violations: FirewallViolation[];
  warnings: string[];
  effectiveMaxTone: ToneLevel;
}

/**
 * Deterministic Relationship Protection Firewall.
 * Never delegates enforcement to an LLM. Validates identity, contact verification,
 * restrictions, ledger certainty, approval binding hash, tone, cooldown, quiet hours, and idempotency.
 */
export function evaluateCommunicationFirewall(input: FirewallInput): FirewallResult {
  const now = input.now ?? new Date();
  const violations: FirewallViolation[] = [];
  const warnings: string[] = [];

  const effectiveMaxToneRank = Math.min(
    TONE_RANK[input.maxPermittedTone],
    TONE_RANK[input.orgMaxAllowedTone]
  );
  const effectiveMaxTone = (Object.entries(TONE_RANK).find(([, r]) => r === effectiveMaxToneRank)?.[0] ??
    "NONE") as ToneLevel;

  // 1. Prompt injection defense on message content
  const injection = detectPromptInjection(input.messageContent);
  if (injection.flagged) {
    violations.push({
      ruleCode: "PROMPT_INJECTION",
      reason: "Message content matched restricted override/injection pattern and was blocked.",
    });
  }

  // 2. Opt-out check
  if (input.optOut) {
    violations.push({
      ruleCode: "OPT_OUT",
      reason: `${input.retailerName} has opted out of automated reminders. Only manual owner resolution is permitted.`,
    });
  }

  // 3. Family / formal reminders prohibited check (e.g. Malhotra Stores)
  const isFormalChannel = input.channel !== "OWNER_PRIVATE";
  if (input.formalRemindersBlocked && isFormalChannel) {
    violations.push({
      ruleCode: "FORMAL_PROHIBITED",
      reason: `Formal messages are prohibited for ${input.retailerName} (family/relationship restriction). Suggest a private owner follow-up instead.`,
    });
  }

  // 4. Contact verification check (e.g. New Bharat Provision)
  if (isFormalChannel && (input.contactVerificationStatus !== "VERIFIED" || !input.recipientPhone)) {
    violations.push({
      ruleCode: "INVALID_CONTACT",
      reason: `Primary contact for ${input.retailerName} is ${input.contactVerificationStatus}. External reminders are blocked until contact verification completes.`,
    });
  }

  // 5. Channel preference check
  const normalizedChannel = input.channel.startsWith("WHATSAPP") ? "WHATSAPP" : input.channel;
  if (
    isFormalChannel &&
    input.allowedChannels.length > 0 &&
    !input.allowedChannels.includes(normalizedChannel) &&
    !input.allowedChannels.includes(input.channel)
  ) {
    violations.push({
      ruleCode: "CHANNEL_NOT_ALLOWED",
      reason: `Channel ${input.channel} is not in ${input.retailerName}'s allowed channels (${input.allowedChannels.join(", ")}).`,
    });
  }

  // 6. Tone ceiling check
  if (isFormalChannel && TONE_RANK[input.tone] > effectiveMaxToneRank) {
    violations.push({
      ruleCode: "TONE_EXCEEDS_MAX",
      reason: `Requested tone ${input.tone} exceeds maximum permitted tone ${effectiveMaxTone} for ${input.retailerName}.`,
    });
  }

  // 7. Financial Truth checks: zero balance, disputed amount, unallocated uncertain, store status unverified
  if (input.truth.recordedLedgerBalancePaise <= 0) {
    violations.push({
      ruleCode: "ZERO_VERIFIED_BALANCE",
      reason: `${input.retailerName} has no outstanding recorded balance.`,
    });
  }

  if (input.storeStatus === "RENOVATION_UNVERIFIED" && isFormalChannel) {
    violations.push({
      ruleCode: "STORE_STATUS_UNVERIFIED",
      reason: `${input.retailerName} was closed on recent visits (unverified renovation). Physical verification is required before sending formal demands.`,
    });
  }

  const hasUncertainUnallocated = input.truth.contradictions.some(
    (c) => c.code === "UNALLOCATED_PAYMENT_REFLECTION_UNCERTAIN"
  );
  if (hasUncertainUnallocated && input.amountPaise > input.truth.verifiedRecoverablePaise) {
    violations.push({
      ruleCode: "UNALLOCATED_UNCERTAIN",
      reason: `Demand amount (${formatPaiseINR(input.amountPaise)}) exceeds verified balance (${formatPaiseINR(input.truth.verifiedRecoverablePaise)}) while an unallocated payment (${formatPaiseINR(input.truth.unallocatedPaymentPaise)}) requires reconciliation.`,
    });
  }

  if (
    input.truth.disputedAmountPaise > 0 &&
    input.amountPaise > input.truth.verifiedRecoverablePaise
  ) {
    violations.push({
      ruleCode: "DISPUTED_AMOUNT_INCLUDED",
      reason: `Demand amount (${formatPaiseINR(input.amountPaise)}) includes disputed amount (${formatPaiseINR(input.truth.disputedAmountPaise)}). Max demandable undisputed balance is ${formatPaiseINR(input.truth.verifiedRecoverablePaise)}.`,
    });
  }

  // 8. Blocking unresolved tasks check
  if (input.unresolvedBlockingTasks && input.unresolvedBlockingTasks.length > 0 && isFormalChannel) {
    const blocking = input.unresolvedBlockingTasks.find((t) =>
      ["CONTACT_VERIFICATION", "STORE_VERIFICATION"].includes(t.taskType)
    );
    if (blocking) {
      violations.push({
        ruleCode: "UNRESOLVED_BLOCKING_TASK",
        reason: `Unresolved verification task "${blocking.title}" must complete before external reminders.`,
      });
    }
  }

  // 9. Duplicate / Idempotency checks
  if (input.existingIdempotencyMatch || input.recentDuplicateMessage) {
    violations.push({
      ruleCode: "DUPLICATE_SEND",
      reason: "Duplicate reminder prevented by idempotency and recent-message guard.",
    });
  }

  // 10. Quiet hours and Cooldown checks (skipped only when drafting preview, enforced on execution)
  if (!input.bypassTimingChecksForPreview && isFormalChannel) {
    if (
      input.settings.quietHoursEnabled &&
      !isWithinWorkingHoursIST(now, input.settings.workingHoursStart, input.settings.workingHoursEnd)
    ) {
      violations.push({
        ruleCode: "QUIET_HOURS",
        reason: `Outside configured IST business hours (${input.settings.workingHoursStart}–${input.settings.workingHoursEnd}).`,
      });
    }

    if (input.lastContactedAt) {
      const hoursSince = (now.getTime() - input.lastContactedAt.getTime()) / 3600_000;
      if (hoursSince < input.settings.cooldownHours) {
        violations.push({
          ruleCode: "COOLDOWN_ACTIVE",
          reason: `Cooldown active: contacted ${Math.round(hoursSince)}h ago (minimum ${input.settings.cooldownHours}h required).`,
        });
      }
    }
  }

  // 11. Approval & binding hash check
  if (input.settings.requireOwnerApproval && isFormalChannel) {
    if (!input.approval) {
      if (violations.length === 0) {
        return {
          allowed: false,
          decision: "NEEDS_APPROVAL",
          violations: [
            {
              ruleCode: "MISSING_APPROVAL",
              reason: "Owner approval is required before sending external collection communication.",
            },
          ],
          warnings,
          effectiveMaxTone,
        };
      }
      violations.push({
        ruleCode: "MISSING_APPROVAL",
        reason: "Owner approval is required before sending external collection communication.",
      });
    } else {
      const expectedHash = computeApprovalBindingHash({
        retailerId: input.retailerId,
        recipientPhone: input.recipientPhone,
        amountPaise: input.amountPaise,
        proposedContent: input.messageContent,
        ledgerVersion: input.ledgerVersion,
      });

      if (input.approval.status !== "APPROVED") {
        violations.push({
          ruleCode: "MISSING_APPROVAL",
          reason: `Approval status is ${input.approval.status}; must be APPROVED.`,
        });
      } else if (
        input.approval.bindingHash !== expectedHash ||
        input.approval.ledgerVersion !== input.ledgerVersion
      ) {
        violations.push({
          ruleCode: "APPROVAL_INVALIDATED",
          reason: "Material change detected (recipient, amount, message, or ledger version changed). Previous approval is invalidated.",
        });
      } else if (input.approval.expiresAt && input.approval.expiresAt.getTime() < now.getTime()) {
        violations.push({
          ruleCode: "APPROVAL_INVALIDATED",
          reason: "Approval has expired and must be re-approved.",
        });
      }
    }
  }

  return {
    allowed: violations.length === 0,
    decision: violations.length === 0 ? "ALLOW" : "BLOCK",
    violations,
    warnings,
    effectiveMaxTone,
  };
}

/**
 * Relationship Digital Twin heuristic scoring (application-level structured profile).
 * Explicitly separates financial risk/priority from relationship sensitivity.
 * A high priority score NEVER automatically triggers an aggressive tone.
 */
export interface DigitalTwinInput {
  overduePaise: number;
  verifiedRecoverablePaise: number;
  maxDaysPastDue: number;
  avgPaymentDelayDays: number;
  tenureMonths: number;
  monthlyVolumePaise: number;
  brokenPromisesCount: number;
  fulfilledPromisesCount: number;
  cashOrdersWhileOverdue: boolean;
  relationshipType: string;
  formalRemindersBlocked: boolean;
  contactVerificationStatus: string;
  contradictionCount: number;
}

export interface DigitalTwinWeights {
  overdueAmountWeight: number;
  ageingWeight: number;
  brokenPromiseWeight: number;
}

export const DEFAULT_TWIN_WEIGHTS: DigitalTwinWeights = {
  overdueAmountWeight: 0.4,
  ageingWeight: 0.35,
  brokenPromiseWeight: 0.25,
};

export interface DigitalTwinResult {
  collectionPriority: number;
  paymentReliability: number;
  relationshipSensitivity: number;
  contactConfidence: number;
  dataConfidence: number;
  commercialImportance: number;
  recommendedMaxTone: ToneLevel;
  disclaimer: string;
  factorBreakdown: Record<string, string>;
}

export function computeRelationshipTwinScores(
  input: DigitalTwinInput,
  weights: DigitalTwinWeights = DEFAULT_TWIN_WEIGHTS
): DigitalTwinResult {
  // Commercial importance: monthly volume + tenure
  const volumeScore = Math.min(60, Math.round((input.monthlyVolumePaise / 30000000) * 60));
  const tenureScore = Math.min(40, Math.round((input.tenureMonths / 120) * 40));
  const commercialImportance = Math.min(100, Math.max(15, volumeScore + tenureScore));

  // Relationship sensitivity: kept strictly separate from financial risk!
  let relationshipSensitivity = 40;
  if (input.relationshipType === "FAMILY" || input.formalRemindersBlocked) {
    relationshipSensitivity = 96;
  } else if (input.relationshipType === "TOP_BUYER" || commercialImportance >= 80) {
    relationshipSensitivity = 82;
  } else if (input.relationshipType === "CLOSE_FRIEND" || input.tenureMonths >= 84) {
    relationshipSensitivity = 74;
  } else if (input.relationshipType === "NEW_OWNERSHIP") {
    relationshipSensitivity = 65;
  }

  // Payment reliability heuristic
  const totalPromises = input.brokenPromisesCount + input.fulfilledPromisesCount;
  const promiseRate = totalPromises > 0 ? input.fulfilledPromisesCount / totalPromises : 0.7;
  const delayPenalty = Math.min(45, Math.round(input.avgPaymentDelayDays * 0.7));
  let paymentReliability = Math.round(promiseRate * 65 + (45 - delayPenalty) * 0.8);
  if (input.maxDaysPastDue <= 15 && input.brokenPromisesCount === 0) {
    paymentReliability = Math.max(paymentReliability, 88);
  }
  paymentReliability = Math.max(10, Math.min(98, paymentReliability));

  // Contact confidence
  const contactConfidence =
    input.contactVerificationStatus === "VERIFIED"
      ? 95
      : input.contactVerificationStatus === "CHANGED"
      ? 35
      : 10;

  // Data confidence
  const dataConfidence = Math.max(25, 95 - input.contradictionCount * 25);

  // Financial collection priority heuristic (weighted)
  const amtNorm = Math.min(100, Math.round((input.overduePaise / 25000000) * 100));
  const ageNorm = Math.min(100, Math.round((input.maxDaysPastDue / 100) * 100));
  const brokenNorm = Math.min(100, input.brokenPromisesCount * 35);
  const collectionPriority = Math.min(
    100,
    Math.max(
      10,
      Math.round(
        amtNorm * weights.overdueAmountWeight +
          ageNorm * weights.ageingWeight +
          brokenNorm * weights.brokenPromiseWeight
      )
    )
  );

  // Tone ceiling is governed by relationship sensitivity, NOT financial risk!
  let recommendedMaxTone: ToneLevel = "POLITE_FIRM";
  if (input.formalRemindersBlocked || relationshipSensitivity >= 90) {
    recommendedMaxTone = "NONE";
  } else if (relationshipSensitivity >= 78 || paymentReliability >= 85) {
    recommendedMaxTone = "GENTLE";
  }

  return {
    collectionPriority,
    paymentReliability,
    relationshipSensitivity,
    contactConfidence,
    dataConfidence,
    commercialImportance,
    recommendedMaxTone,
    disclaimer:
      "Configurable operational heuristic based on ledger, promise, and relationship records — not a statistical prediction.",
    factorBreakdown: {
      priority: `${formatPaiseINR(input.overduePaise)} overdue (${input.maxDaysPastDue}d late), ${input.brokenPromisesCount} broken promise(s)`,
      reliability: `Avg delay ${input.avgPaymentDelayDays}d; ${input.fulfilledPromisesCount} fulfilled vs ${input.brokenPromisesCount} broken promises`,
      sensitivity: `Type: ${input.relationshipType}, tenure ${input.tenureMonths}m${input.formalRemindersBlocked ? ", formal messages blocked" : ""}`,
      dataConfidence:
        input.contradictionCount > 0
          ? `${input.contradictionCount} open ledger/evidence contradiction(s)`
          : "No unresolved ledger contradictions",
    },
  };
}

/**
 * Collection Strategy Lab: What-if simulator comparing 7 strategies for a customer.
 * All projections are explicitly marked isSimulated = true with transparent assumptions.
 */
export type StrategyKey =
  | "WAIT_MONITOR"
  | "GENTLE_REMINDER"
  | "POLITE_FIRM_REMINDER"
  | "INSTALMENT_NEGOTIATION"
  | "OWNER_CALL"
  | "SALESMAN_VISIT"
  | "DISPUTE_RESOLUTION_FIRST";

export interface SimulatedStrategyOption {
  strategyKey: StrategyKey;
  label: string;
  eligible: boolean;
  ineligibleReason?: string;
  isRecommended: boolean;
  estRecoveryMinPaise: number;
  estRecoveryMaxPaise: number;
  estDaysToRecover: number;
  relationshipRisk: "LOW" | "MEDIUM" | "HIGH";
  collectionEffort: "LOW" | "MEDIUM" | "HIGH";
  evidenceQuality: "LOW" | "MEDIUM" | "HIGH";
  uncertainty: string;
  rationale: string;
  score: number;
  isSimulated: true;
}

export function simulateCollectionStrategies(params: {
  retailerName: string;
  scenarioTag: string | null;
  truth: RetailerTruthSummary;
  twin: DigitalTwinResult;
  formalRemindersBlocked: boolean;
  contactVerified: boolean;
  storeStatus: string;
  cashOrdersWhileOverdue: boolean;
  priorityFocus?: "RELATIONSHIP" | "BALANCED" | "SPEED";
}): SimulatedStrategyOption[] {
  const focus = params.priorityFocus ?? "BALANCED";
  const recoverable = params.truth.verifiedRecoverablePaise;
  const evidenceQuality: "LOW" | "MEDIUM" | "HIGH" =
    params.twin.dataConfidence >= 80 ? "HIGH" : params.twin.dataConfidence >= 55 ? "MEDIUM" : "LOW";

  const hasDispute = params.truth.disputedAmountPaise > 0;
  const hasUnallocated = params.truth.unallocatedPaymentPaise > 0;
  const isStoreUnverified = params.storeStatus === "RENOVATION_UNVERIFIED";

  const defs: Array<{
    key: StrategyKey;
    label: string;
    eligible: boolean;
    ineligibleReason?: string;
    minPct: number;
    maxPct: number;
    days: number;
    relRisk: "LOW" | "MEDIUM" | "HIGH";
    effort: "LOW" | "MEDIUM" | "HIGH";
    uncertainty: string;
    rationale: string;
    baseFit: number;
  }> = [
    {
      key: "WAIT_MONITOR",
      label: "Wait & Monitor",
      eligible: true,
      minPct: params.twin.paymentReliability >= 80 ? 0.85 : 0.1,
      maxPct: params.twin.paymentReliability >= 80 ? 1.0 : 0.25,
      days: params.twin.paymentReliability >= 80 ? 7 : 21,
      relRisk: "LOW",
      effort: "LOW",
      uncertainty: params.twin.paymentReliability >= 80 ? "Low — matches historical 14-day payment cycle" : "High — older overdue balance rarely clears without outreach",
      rationale:
        params.twin.paymentReliability >= 80
          ? "Top monthly buyer usually clears within ~2 weeks; waiting avoids irritating a reliable account."
          : "Passive monitoring risks further ageing on chronic overdue balances.",
      baseFit: params.scenarioTag === "SETHI" ? 94 : 25,
    },
    {
      key: "GENTLE_REMINDER",
      label: "Gentle WhatsApp Reminder",
      eligible: !params.formalRemindersBlocked && params.contactVerified && !isStoreUnverified,
      ineligibleReason: params.formalRemindersBlocked
        ? "Formal reminders prohibited by owner"
        : !params.contactVerified
        ? "Contact phone unverified/invalid"
        : isStoreUnverified
        ? "Store closed — physical verification needed first"
        : undefined,
      minPct: 0.45,
      maxPct: 0.85,
      days: 7,
      relRisk: "LOW",
      effort: "LOW",
      uncertainty: "Moderate — depends on customer liquidity this week",
      rationale: "Polite check-in preserves goodwill while keeping invoice visibility.",
      baseFit: params.scenarioTag === "SETHI" ? 78 : 55,
    },
    {
      key: "POLITE_FIRM_REMINDER",
      label: "Polite-but-Firm Structured Reminder",
      eligible:
        !params.formalRemindersBlocked &&
        params.contactVerified &&
        !isStoreUnverified &&
        !hasDispute &&
        !hasUnallocated,
      ineligibleReason: params.formalRemindersBlocked
        ? "Formal reminders prohibited"
        : !params.contactVerified
        ? "Contact invalid"
        : hasDispute
        ? "Open dispute must be resolved before firm demand"
        : hasUnallocated
        ? "Unallocated UPI must be reconciled before firm demand"
        : isStoreUnverified
        ? "Verify physical store status first"
        : undefined,
      minPct: 0.4,
      maxPct: 0.75,
      days: 6,
      relRisk: params.twin.relationshipSensitivity >= 75 ? "HIGH" : "MEDIUM",
      effort: "LOW",
      uncertainty: "Moderate — chronic delayers often request partial terms",
      rationale: "Sets clear settlement expectation with respectful framing.",
      baseFit: params.scenarioTag === "ARORA" ? 74 : 48,
    },
    {
      key: "INSTALMENT_NEGOTIATION",
      label: "Respectful Instalment Proposal",
      eligible: !params.formalRemindersBlocked && params.contactVerified && !isStoreUnverified && recoverable > 0,
      ineligibleReason: params.formalRemindersBlocked
        ? "Use private owner call instead of formal proposal"
        : !params.contactVerified
        ? "Verify new contact first"
        : isStoreUnverified
        ? "Verify store closure first"
        : undefined,
      minPct: 0.6,
      maxPct: 0.9,
      days: 14,
      relRisk: "LOW",
      effort: "MEDIUM",
      uncertainty: "Moderate — splits large lump sum into achievable tranches while keeping cash orders",
      rationale: params.cashOrdersWhileOverdue
        ? "Customer still buys on cash; structured tranches recover old debt without losing ongoing cash revenue."
        : "Reduces immediate cash pressure and improves commitment reliability.",
      baseFit: params.scenarioTag === "ARORA" ? 95 : 64,
    },
    {
      key: "OWNER_CALL",
      label: "Personal Owner Call (Gurpreet)",
      eligible: params.contactVerified && !isStoreUnverified,
      ineligibleReason: !params.contactVerified
        ? "Phone number invalid — needs Bittu visit"
        : isStoreUnverified
        ? "Store closed — Bittu visit needed first"
        : undefined,
      minPct: 0.65,
      maxPct: 0.95,
      days: 4,
      relRisk: "LOW",
      effort: "HIGH",
      uncertainty: "Low-Moderate — personal rapport drives high commitment, costs Gurpreet's time",
      rationale: params.formalRemindersBlocked
        ? "Respects family restriction; warm personal call maintains relationship."
        : "High-trust personal touch effective for large overdue or sensitive relationships.",
      baseFit: params.scenarioTag === "MALHOTRA" ? 96 : params.scenarioTag === "ARORA" ? 82 : 68,
    },
    {
      key: "SALESMAN_VISIT",
      label: "Bittu Physical Visit & Verification",
      eligible: true,
      minPct: !params.contactVerified || isStoreUnverified ? 0.2 : 0.5,
      maxPct: !params.contactVerified || isStoreUnverified ? 0.55 : 0.8,
      days: 3,
      relRisk: "LOW",
      effort: "HIGH",
      uncertainty:
        !params.contactVerified || isStoreUnverified
          ? "High financial uncertainty until contact/store reality is verified in person"
          : "Moderate — combines order-taking with polite collection",
      rationale: !params.contactVerified
        ? "Only viable path when phone number is dead and ownership changed."
        : isStoreUnverified
        ? "Necessary to confirm whether store is genuinely renovating or permanently shut."
        : "In-person check-in during routine delivery/order round.",
      baseFit: params.scenarioTag === "NEW_BHARAT" || params.scenarioTag === "ROYAL" ? 97 : 60,
    },
    {
      key: "DISPUTE_RESOLUTION_FIRST",
      label: "Reconcile / Resolve Dispute First",
      eligible: hasDispute || hasUnallocated,
      ineligibleReason: "No open dispute or unallocated payment contradiction",
      minPct: 0.7,
      maxPct: 1.0,
      days: 5,
      relRisk: "LOW",
      effort: "MEDIUM",
      uncertainty: "Depends on verification of damaged stock receipt or UPI bank credit",
      rationale: hasDispute
        ? "Never demand disputed ₹12,000; collect undisputed balance or settle return evidence first."
        : "Verify whether ₹25,000 UPI is already reflected before quoting remaining balance.",
      baseFit: params.scenarioTag === "KAPOOR" || params.scenarioTag === "JAIN" ? 98 : 20,
    },
  ];

  const options: SimulatedStrategyOption[] = defs.map((d) => {
    let score = d.eligible ? d.baseFit : -1;
    if (d.eligible) {
      if (focus === "RELATIONSHIP" && d.relRisk === "LOW") score += 10;
      if (focus === "SPEED" && d.days <= 5) score += 10;
      if (focus === "RELATIONSHIP" && d.relRisk === "HIGH") score -= 25;
    }

    return {
      strategyKey: d.key,
      label: d.label,
      eligible: d.eligible,
      ineligibleReason: d.ineligibleReason,
      isRecommended: false,
      estRecoveryMinPaise: d.eligible ? Math.round(recoverable * d.minPct) : 0,
      estRecoveryMaxPaise: d.eligible ? Math.round(recoverable * d.maxPct) : 0,
      estDaysToRecover: d.days,
      relationshipRisk: d.relRisk,
      collectionEffort: d.effort,
      evidenceQuality,
      uncertainty: d.uncertainty,
      rationale: d.rationale,
      score,
      isSimulated: true,
    };
  });

  // Mark highest scoring eligible strategy as recommended
  let bestIdx = -1;
  let bestScore = -1;
  options.forEach((o, idx) => {
    if (o.eligible && o.score > bestScore) {
      bestScore = o.score;
      bestIdx = idx;
    }
  });
  if (bestIdx >= 0) {
    options[bestIdx].isRecommended = true;
  }

  return options.sort((a, b) => b.score - a.score);
}

/**
 * Reverse Collection Planner (CashFlow Mission).
 * Transparent weighted optimization: excludes disputed/uncertain/prohibited amounts from guaranteed targets.
 */
export interface MissionCandidate {
  retailerId: string;
  retailerName: string;
  scenarioTag: string | null;
  truth: RetailerTruthSummary;
  twin: DigitalTwinResult;
  formalRemindersBlocked: boolean;
  contactVerified: boolean;
  storeStatus: string;
  confirmedPromisePaise: number;
  confirmedPromiseWithinDeadlinePaise: number;
}

export interface MissionPlanAction {
  retailerId: string;
  retailerName: string;
  actionType: "CUSTOMER_MESSAGE" | "INSTALMENT_PROPOSAL" | "SALESMAN_VISIT" | "DISPUTE_RESOLUTION" | "OWNER_CALL";
  channel: string;
  tone: ToneLevel;
  eligibleBalancePaise: number;
  conservativePaise: number;
  expectedPaise: number;
  optimisticPaise: number;
  effort: "LOW" | "MEDIUM" | "HIGH";
  rationale: string;
  requiresApproval: boolean;
}

export interface MissionExclusion {
  retailerId: string;
  retailerName: string;
  excludedPaise: number;
  reason: string;
}

export interface CashFlowMissionPlan {
  targetAmountPaise: number;
  conservativePaise: number;
  expectedPaise: number;
  optimisticPaise: number;
  shortfallExpectedPaise: number;
  shortfallConservativePaise: number;
  shortfallExplanation: string;
  rankedActions: MissionPlanAction[];
  exclusions: MissionExclusion[];
  methodologyNote: string;
}

export function planCashFlowMission(params: {
  targetAmountPaise: number;
  maxEffort: "LOW" | "MEDIUM" | "HIGH";
  relationshipProtection: "STANDARD" | "HIGH" | "STRICT";
  candidates: MissionCandidate[];
}): CashFlowMissionPlan {
  const rankedActions: MissionPlanAction[] = [];
  const exclusions: MissionExclusion[] = [];

  for (const c of params.candidates) {
    // Track excluded disputed / uncertain amounts explicitly
    if (c.truth.disputedAmountPaise > 0) {
      exclusions.push({
        retailerId: c.retailerId,
        retailerName: c.retailerName,
        excludedPaise: c.truth.disputedAmountPaise,
        reason: "Disputed amount excluded from guaranteed recovery until return/credit note is resolved.",
      });
    }
    if (c.truth.unknownUncertainPaise > 0) {
      exclusions.push({
        retailerId: c.retailerId,
        retailerName: c.retailerName,
        excludedPaise: c.truth.unknownUncertainPaise,
        reason:
          c.storeStatus === "RENOVATION_UNVERIFIED"
            ? "Store closed (unverified renovation) — physical check required before counting balance."
            : "Unverified / unallocated payment reflection uncertain — reconcile before counting.",
      });
    }

    const eligible = c.truth.verifiedRecoverablePaise;
    if (eligible <= 0 && c.confirmedPromiseWithinDeadlinePaise <= 0) {
      continue;
    }

    // Determine permitted action under relationship protection & contact verification
    if (!c.contactVerified) {
      const canVisit = params.maxEffort !== "LOW";
      if (canVisit) {
        rankedActions.push({
          retailerId: c.retailerId,
          retailerName: c.retailerName,
          actionType: "SALESMAN_VISIT",
          channel: "VISIT",
          tone: "GENTLE",
          eligibleBalancePaise: eligible,
          conservativePaise: Math.round(eligible * 0.1),
          expectedPaise: Math.round(eligible * 0.25),
          optimisticPaise: Math.round(eligible * 0.45),
          effort: "HIGH",
          rationale: "Phone invalid & ownership changed — Bittu physical visit required to verify contact and collect initial tranche.",
          requiresApproval: true,
        });
      } else {
        exclusions.push({
          retailerId: c.retailerId,
          retailerName: c.retailerName,
          excludedPaise: eligible,
          reason: "Contact invalid and maxEffort=LOW excludes physical salesman visit.",
        });
      }
      continue;
    }

    if (c.formalRemindersBlocked) {
      if (params.relationshipProtection === "STRICT" || params.maxEffort === "LOW") {
        exclusions.push({
          retailerId: c.retailerId,
          retailerName: c.retailerName,
          excludedPaise: eligible,
          reason: "Formal messages prohibited (family account); excluded under low-effort/strict filter.",
        });
      } else {
        rankedActions.push({
          retailerId: c.retailerId,
          retailerName: c.retailerName,
          actionType: "OWNER_CALL",
          channel: "OWNER_PRIVATE",
          tone: "NONE",
          eligibleBalancePaise: eligible,
          conservativePaise: Math.round(eligible * 0.4),
          expectedPaise: Math.round(eligible * 0.75),
          optimisticPaise: eligible,
          effort: "MEDIUM",
          rationale: "Family restriction respected: optional private call by Gurpreet, zero formal reminder.",
          requiresApproval: true,
        });
      }
      continue;
    }

    if (c.storeStatus === "RENOVATION_UNVERIFIED") {
      continue; // Already excluded above under unknownUncertainPaise
    }

    // Confirmed promises within deadline get high weighting
    const promiseBoost = c.confirmedPromiseWithinDeadlinePaise;
    const isReliable = c.twin.paymentReliability >= 80;
    const isChronic = c.truth.maxDaysPastDue >= 60;

    let actionType: MissionPlanAction["actionType"] = "CUSTOMER_MESSAGE";
    let tone: ToneLevel = isReliable ? "GENTLE" : "POLITE_FIRM";
    let conservativePct = isReliable ? 0.7 : 0.25;
    let expectedPct = isReliable ? 0.9 : 0.45;
    let optimisticPct = isReliable ? 1.0 : 0.65;

    if (isChronic && eligible >= 10000000) {
      actionType = "INSTALMENT_PROPOSAL";
      tone = "POLITE_FIRM";
      conservativePct = 0.22; // ~₹40k-50k immediate tranche on ₹1.85L
      expectedPct = 0.35;
      optimisticPct = 0.55;
    } else if (c.truth.contradictions.length > 0) {
      actionType = "DISPUTE_RESOLUTION";
      tone = "GENTLE";
      conservativePct = 0.35;
      expectedPct = 0.65;
      optimisticPct = 0.9;
    }

    const cons = Math.max(promiseBoost, Math.round(eligible * conservativePct));
    const exp = Math.min(eligible, Math.max(cons, Math.round(eligible * expectedPct) + Math.round(promiseBoost * 0.2)));
    const opt = Math.min(eligible, Math.max(exp, Math.round(eligible * optimisticPct)));

    rankedActions.push({
      retailerId: c.retailerId,
      retailerName: c.retailerName,
      actionType,
      channel: "WHATSAPP_SIMULATED",
      tone,
      eligibleBalancePaise: eligible,
      conservativePaise: Math.min(eligible, cons),
      expectedPaise: exp,
      optimisticPaise: opt,
      effort: actionType === "INSTALMENT_PROPOSAL" ? "MEDIUM" : "LOW",
      rationale:
        actionType === "INSTALMENT_PROPOSAL"
          ? `Propose immediate initial tranche from ${formatPaiseINR(eligible)} overdue while preserving cash-order relationship.`
          : actionType === "DISPUTE_RESOLUTION"
          ? `Collect undisputed ${formatPaiseINR(eligible)} separately while resolving open claim/unallocated check.`
          : isReliable
          ? `Gentle nudge on reliable buyer (${c.twin.paymentReliability}/100 reliability) respecting relationship.`
          : `Polite reminder on verified balance of ${formatPaiseINR(eligible)}.`,
      requiresApproval: true,
    });
  }

  // Rank by expectedPaise weighted by inverse effort
  rankedActions.sort((a, b) => {
    const effortMult = (e: string) => (e === "LOW" ? 1.15 : e === "MEDIUM" ? 1.0 : 0.85);
    return b.expectedPaise * effortMult(b.effort) - a.expectedPaise * effortMult(a.effort);
  });

  // Accumulate up to target (or all feasible actions so owner sees full capacity)
  const conservativePaise = rankedActions.reduce((s, a) => s + a.conservativePaise, 0);
  const expectedPaise = rankedActions.reduce((s, a) => s + a.expectedPaise, 0);
  const optimisticPaise = rankedActions.reduce((s, a) => s + a.optimisticPaise, 0);

  const shortfallExpectedPaise = Math.max(0, params.targetAmountPaise - expectedPaise);
  const shortfallConservativePaise = Math.max(0, params.targetAmountPaise - conservativePaise);

  const shortfallExplanation =
    shortfallExpectedPaise === 0
      ? `Expected recovery (${formatPaiseINR(expectedPaise)}) meets the ${formatPaiseINR(params.targetAmountPaise)} target without violating relationship or verification guardrails.`
      : `Expected recovery from the 7 tracked core accounts under relationship & verification guardrails is ${formatPaiseINR(expectedPaise)}, leaving an expected shortfall of ${formatPaiseINR(shortfallExpectedPaise)} vs ${formatPaiseINR(params.targetAmountPaise)}. Disputed/unverified/blocked balances were excluded; consider expanding outreach to the remaining 33 overdue accounts in the ₹18L Ludhiana portfolio or offering short-term partial settlement incentives.`;

  return {
    targetAmountPaise: params.targetAmountPaise,
    conservativePaise,
    expectedPaise,
    optimisticPaise,
    shortfallExpectedPaise,
    shortfallConservativePaise,
    shortfallExplanation,
    rankedActions,
    exclusions,
    methodologyNote:
      "Deterministic weighted planner using verified recoverable integer-paise balances. Disputed, unverified, and formal-blocked amounts are excluded from guaranteed inflows.",
  };
}
