import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import {
  computeApprovalBindingHash,
  formatIST,
  formatPaiseINR,
  parsePromiseExpression,
  type ApprovalActionType,
  type SupportedLanguage,
  type ToneLevel,
} from "@collectwise/shared";
import {
  buildFourWeekForecast,
  calculateRetailerTruth,
  computeFifoAllocation,
  type RetailerTruthSummary,
} from "@collectwise/financial-engine";
import {
  computeRelationshipTwinScores,
  evaluateCommunicationFirewall,
  planCashFlowMission,
  simulateCollectionStrategies,
  type DigitalTwinWeights,
} from "@collectwise/policy-engine";

export const DEFAULT_ORG_ID = "org-singh-fmcg";

let sharedPrisma: PrismaClient | null = null;
export function getPrisma(): PrismaClient {
  if (!sharedPrisma) {
    sharedPrisma = new PrismaClient();
  }
  return sharedPrisma;
}

export async function recordAuditLog(
  prisma: PrismaClient,
  params: {
    organisationId: string;
    actorId: string;
    actorRole: string;
    action: string;
    entityType: string;
    entityId: string;
    reason: string;
    result: "SUCCESS" | "BLOCKED" | "ERROR" | "INVALIDATED";
    metadata?: Record<string, unknown>;
  }
) {
  return prisma.auditLog.create({
    data: {
      organisationId: params.organisationId,
      actorId: params.actorId,
      actorRole: params.actorRole,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      reason: params.reason,
      result: params.result,
      metadataJson: JSON.stringify(params.metadata ?? {}),
    },
  });
}

async function loadRetailerFullData(
  prisma: PrismaClient,
  organisationId: string,
  retailerIdOrQuery?: string
) {
  const retailers = await prisma.retailer.findMany({
    where: {
      organisationId,
      ...(retailerIdOrQuery
        ? {
            OR: [
              { id: retailerIdOrQuery },
              { code: retailerIdOrQuery },
              { scenarioTag: retailerIdOrQuery.toUpperCase() },
              { name: { contains: retailerIdOrQuery } },
            ],
          }
        : {}),
    },
    include: {
      contacts: true,
      relationshipProfile: true,
      invoices: { orderBy: { dueDate: "asc" } },
      payments: { orderBy: { receivedAt: "desc" } },
      disputes: { orderBy: { createdAt: "desc" } },
      creditNotes: { orderBy: { createdAt: "desc" } },
      evidences: { orderBy: { createdAt: "desc" } },
      salesmanNotes: { orderBy: { recordedAt: "desc" } },
      promises: { orderBy: { createdAt: "desc" } },
      instalmentPlans: { orderBy: { createdAt: "desc" } },
      approvals: { orderBy: { createdAt: "desc" } },
      salesmanTasks: { orderBy: { visitOrder: "asc" } },
    },
    orderBy: { code: "asc" },
  });
  return retailers;
}

export function buildRetailerSnapshot(
  r: Awaited<ReturnType<typeof loadRetailerFullData>>[number],
  weights?: DigitalTwinWeights
) {
  const primaryContact = r.contacts.find((c) => c.isPrimary) ?? r.contacts[0] ?? null;
  const truth = calculateRetailerTruth({
    retailerId: r.id,
    storeStatus: r.status,
    invoices: r.invoices,
    payments: r.payments,
    disputes: r.disputes,
    creditNotes: r.creditNotes,
    evidences: r.evidences,
    salesmanNotes: r.salesmanNotes,
    hasInvalidContact: primaryContact ? primaryContact.verificationStatus === "INVALID" : true,
  });

  const twin = computeRelationshipTwinScores(
    {
      overduePaise: truth.overdueBalancePaise,
      verifiedRecoverablePaise: truth.verifiedRecoverablePaise,
      maxDaysPastDue: truth.maxDaysPastDue,
      avgPaymentDelayDays: r.avgPaymentDelayDays,
      tenureMonths: r.tenureMonths,
      monthlyVolumePaise: r.monthlyVolumePaise,
      brokenPromisesCount: r.relationshipProfile?.brokenPromisesCount ?? 0,
      fulfilledPromisesCount: r.relationshipProfile?.fulfilledPromisesCount ?? 0,
      cashOrdersWhileOverdue: r.relationshipProfile?.cashOrdersWhileOverdue ?? false,
      relationshipType: r.relationshipProfile?.relationshipType ?? "LONG_TERM_CUSTOMER",
      formalRemindersBlocked: r.formalRemindersBlocked,
      contactVerificationStatus: primaryContact?.verificationStatus ?? "UNVERIFIED",
      contradictionCount: truth.contradictions.length,
    },
    weights
  );

  return {
    retailer: r,
    primaryContact,
    truth,
    twin,
  };
}

// 1. getRetailers
export async function toolGetRetailers(
  prisma: PrismaClient,
  organisationId = DEFAULT_ORG_ID,
  filters?: { search?: string; scenarioTag?: string }
) {
  const rows = await loadRetailerFullData(prisma, organisationId, filters?.scenarioTag || filters?.search);
  return rows.map((r) => {
    const { primaryContact, truth, twin } = buildRetailerSnapshot(r);
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      ownerName: r.ownerName,
      area: r.area,
      scenarioTag: r.scenarioTag,
      status: r.status,
      preferredLanguage: r.preferredLanguage,
      formalRemindersBlocked: r.formalRemindersBlocked,
      optOut: r.optOut,
      maxPermittedTone: r.maxPermittedTone,
      allowedChannels: JSON.parse(r.allowedChannels) as string[],
      restrictions: JSON.parse(r.restrictions) as string[],
      contactStatus: primaryContact?.verificationStatus ?? "UNVERIFIED",
      primaryPhone: primaryContact?.phone ?? null,
      truth,
      twin,
      latestSalesmanNote: r.salesmanNotes[0]?.rawText ?? null,
    };
  });
}

// 2. getRetailerProfile
export async function toolGetRetailerProfile(
  prisma: PrismaClient,
  organisationId: string,
  retailerIdOrQuery: string
) {
  const rows = await loadRetailerFullData(prisma, organisationId, retailerIdOrQuery);
  const r = rows[0];
  if (!r) return null;
  const snap = buildRetailerSnapshot(r);
  const strategies = simulateCollectionStrategies({
    retailerName: r.name,
    scenarioTag: r.scenarioTag,
    truth: snap.truth,
    twin: snap.twin,
    formalRemindersBlocked: r.formalRemindersBlocked,
    contactVerified: snap.primaryContact?.verificationStatus === "VERIFIED",
    storeStatus: r.status,
    cashOrdersWhileOverdue: r.relationshipProfile?.cashOrdersWhileOverdue ?? false,
  });
  return {
    ...snap,
    allowedChannels: JSON.parse(r.allowedChannels) as string[],
    restrictions: JSON.parse(r.restrictions) as string[],
    strategies,
  };
}

// 3. getOverdueAccounts
export async function toolGetOverdueAccounts(
  prisma: PrismaClient,
  organisationId = DEFAULT_ORG_ID,
  minDaysPastDue = 0
) {
  const all = await toolGetRetailers(prisma, organisationId);
  return all
    .filter((item) => item.truth.overdueBalancePaise > 0 && item.truth.maxDaysPastDue >= minDaysPastDue)
    .sort((a, b) => b.twin.collectionPriority - a.twin.collectionPriority);
}

// 4. getInvoiceDetails
export async function toolGetInvoiceDetails(
  prisma: PrismaClient,
  organisationId: string,
  params: { retailerId?: string; invoiceNumber?: string }
) {
  return prisma.invoice.findMany({
    where: {
      organisationId,
      ...(params.retailerId ? { retailerId: params.retailerId } : {}),
      ...(params.invoiceNumber ? { invoiceNumber: params.invoiceNumber } : {}),
    },
    include: {
      retailer: { select: { id: true, name: true, code: true } },
      disputes: true,
      allocations: true,
    },
    orderBy: { dueDate: "asc" },
  });
}

// 5. getPaymentHistory
export async function toolGetPaymentHistory(
  prisma: PrismaClient,
  organisationId: string,
  retailerId?: string
) {
  return prisma.payment.findMany({
    where: {
      organisationId,
      ...(retailerId ? { retailerId } : {}),
    },
    include: {
      retailer: { select: { id: true, name: true } },
      allocations: { include: { invoice: { select: { invoiceNumber: true } } } },
    },
    orderBy: { receivedAt: "desc" },
  });
}

// 6. calculateVerifiedBalance
export async function toolCalculateVerifiedBalance(
  prisma: PrismaClient,
  organisationId: string,
  retailerIdOrQuery: string
): Promise<{ retailerName: string; truth: RetailerTruthSummary } | null> {
  const rows = await loadRetailerFullData(prisma, organisationId, retailerIdOrQuery);
  const r = rows[0];
  if (!r) return null;
  const { truth } = buildRetailerSnapshot(r);
  return { retailerName: r.name, truth };
}

// 7. detectLedgerConflicts
export async function toolDetectLedgerConflicts(
  prisma: PrismaClient,
  organisationId: string,
  retailerId?: string
) {
  const rows = await loadRetailerFullData(prisma, organisationId, retailerId);
  const conflicts: Array<{
    retailerId: string;
    retailerName: string;
    recordedLedgerBalancePaise: number;
    verifiedRecoverablePaise: number;
    disputedAmountPaise: number;
    unallocatedPaymentPaise: number;
    unknownUncertainPaise: number;
    contradictions: RetailerTruthSummary["contradictions"];
  }> = [];

  for (const r of rows) {
    const { truth } = buildRetailerSnapshot(r);
    if (truth.contradictions.length > 0) {
      conflicts.push({
        retailerId: r.id,
        retailerName: r.name,
        recordedLedgerBalancePaise: truth.recordedLedgerBalancePaise,
        verifiedRecoverablePaise: truth.verifiedRecoverablePaise,
        disputedAmountPaise: truth.disputedAmountPaise,
        unallocatedPaymentPaise: truth.unallocatedPaymentPaise,
        unknownUncertainPaise: truth.unknownUncertainPaise,
        contradictions: truth.contradictions,
      });
    }
  }
  return conflicts;
}

// 8. getRelationshipProfile
export async function toolGetRelationshipProfile(
  prisma: PrismaClient,
  organisationId: string,
  retailerIdOrQuery: string
) {
  const profile = await toolGetRetailerProfile(prisma, organisationId, retailerIdOrQuery);
  if (!profile) return null;
  return {
    retailerId: profile.retailer.id,
    retailerName: profile.retailer.name,
    relationshipProfile: profile.retailer.relationshipProfile,
    twin: profile.twin,
    formalRemindersBlocked: profile.retailer.formalRemindersBlocked,
    optOut: profile.retailer.optOut,
    maxPermittedTone: profile.retailer.maxPermittedTone,
    allowedChannels: profile.allowedChannels,
    restrictions: profile.restrictions,
    preferredLanguage: profile.retailer.preferredLanguage,
    preferredContactTime: profile.retailer.preferredContactTime,
  };
}

// 9. calculateCollectionPriority
export async function toolCalculateCollectionPriority(
  prisma: PrismaClient,
  organisationId: string,
  weights?: DigitalTwinWeights
) {
  const rows = await loadRetailerFullData(prisma, organisationId);
  return rows
    .map((r) => {
      const snap = buildRetailerSnapshot(r, weights);
      return {
        retailerId: r.id,
        retailerName: r.name,
        scenarioTag: r.scenarioTag,
        recordedLedgerBalancePaise: snap.truth.recordedLedgerBalancePaise,
        verifiedRecoverablePaise: snap.truth.verifiedRecoverablePaise,
        maxDaysPastDue: snap.truth.maxDaysPastDue,
        ...snap.twin,
      };
    })
    .sort((a, b) => b.collectionPriority - a.collectionPriority);
}

// 10. compareCollectionStrategies
export async function toolCompareCollectionStrategies(
  prisma: PrismaClient,
  organisationId: string,
  retailerIdOrQuery: string,
  priorityFocus: "RELATIONSHIP" | "BALANCED" | "SPEED" = "BALANCED"
) {
  const rows = await loadRetailerFullData(prisma, organisationId, retailerIdOrQuery);
  const r = rows[0];
  if (!r) return null;
  const snap = buildRetailerSnapshot(r);
  const strategies = simulateCollectionStrategies({
    retailerName: r.name,
    scenarioTag: r.scenarioTag,
    truth: snap.truth,
    twin: snap.twin,
    formalRemindersBlocked: r.formalRemindersBlocked,
    contactVerified: snap.primaryContact?.verificationStatus === "VERIFIED",
    storeStatus: r.status,
    cashOrdersWhileOverdue: r.relationshipProfile?.cashOrdersWhileOverdue ?? false,
    priorityFocus,
  });
  return {
    retailerId: r.id,
    retailerName: r.name,
    truth: snap.truth,
    twin: snap.twin,
    strategies,
  };
}

// 11. generateCashFlowPlan
export async function toolGenerateCashFlowPlan(
  prisma: PrismaClient,
  organisationId: string,
  params: {
    title?: string;
    targetAmountPaise: number;
    targetDeadline?: Date;
    maxEffort?: "LOW" | "MEDIUM" | "HIGH";
    relationshipProtection?: "STANDARD" | "HIGH" | "STRICT";
    persist?: boolean;
  }
) {
  const rows = await loadRetailerFullData(prisma, organisationId);
  const deadline = params.targetDeadline ?? new Date(Date.now() + 5 * 86400_000);

  const candidates = rows.map((r) => {
    const snap = buildRetailerSnapshot(r);
    const confirmedPromisePaise = r.promises
      .filter((p) => p.status === "PENDING" && !p.isAmbiguous)
      .reduce((s, p) => s + p.amountPaise, 0);
    const confirmedPromiseWithinDeadlinePaise = r.promises
      .filter(
        (p) =>
          p.status === "PENDING" &&
          !p.isAmbiguous &&
          p.promisedDate &&
          p.promisedDate.getTime() <= deadline.getTime()
      )
      .reduce((s, p) => s + p.amountPaise, 0);

    return {
      retailerId: r.id,
      retailerName: r.name,
      scenarioTag: r.scenarioTag,
      truth: snap.truth,
      twin: snap.twin,
      formalRemindersBlocked: r.formalRemindersBlocked,
      contactVerified: snap.primaryContact?.verificationStatus === "VERIFIED",
      storeStatus: r.status,
      confirmedPromisePaise,
      confirmedPromiseWithinDeadlinePaise,
    };
  });

  const plan = planCashFlowMission({
    targetAmountPaise: params.targetAmountPaise,
    maxEffort: params.maxEffort ?? "MEDIUM",
    relationshipProtection: params.relationshipProtection ?? "HIGH",
    candidates,
  });

  if (params.persist) {
    await prisma.collectionMission.create({
      data: {
        organisationId,
        title: params.title ?? `CashFlow Mission: ${formatPaiseINR(params.targetAmountPaise)}`,
        targetAmountPaise: params.targetAmountPaise,
        targetDeadline: deadline,
        maxEffort: params.maxEffort ?? "MEDIUM",
        relationshipProtection: params.relationshipProtection ?? "HIGH",
        conservativePaise: plan.conservativePaise,
        expectedPaise: plan.expectedPaise,
        optimisticPaise: plan.optimisticPaise,
        shortfallPaise: plan.shortfallExpectedPaise,
        planJson: JSON.stringify(plan),
        status: "ACTIVE",
      },
    });
  }

  return plan;
}

// 12. createReminderDraft
export function toolCreateReminderDraft(params: {
  retailerName: string;
  ownerName: string;
  amountPaise: number;
  language: SupportedLanguage;
  tone: ToneLevel;
  scenarioTag?: string | null;
  disputedPaise?: number;
}) {
  const amt = formatPaiseINR(params.amountPaise);
  if (params.scenarioTag === "MALHOTRA" || params.tone === "NONE") {
    return {
      blocked: true,
      reason: "Formal reminder not generated: Malhotra Stores is marked as family (private owner follow-up only).",
      draft: null,
      suggestedPrivateScript: `Sat Sri Akal Rakesh ji, Gurpreet bol raha haan. Ghar par sab theek? Bas hisaab close kar rahe si — ${amt} ka pichhla bill jab free ho dekh lena ji.`,
    };
  }

  if (params.language === "pa") {
    if (params.tone === "GENTLE") {
      return {
        blocked: false,
        draft: `Sat Sri Akal ${params.ownerName} ji, Singh FMCG Ludhiana ton. Tuhade pichhle bill de ${amt} baaki han. Jadon suvidha hove payment update kar dena ji. Bahut dhanwaad!`,
      };
    }
    return {
      blocked: false,
      draft: `Sat Sri Akal ${params.ownerName} ji, Singh FMCG ton. Tuhada naya cash order lagatar chal reha hai, shukriya. Purane ${amt} balance nu settle karan layi kripya iss hafte kist ya schedule confirm kar do ji.`,
    };
  }

  if (params.language === "hi" || params.language === "hinglish") {
    if (params.disputedPaise && params.disputedPaise > 0) {
      return {
        blocked: false,
        draft: `Namaste ${params.ownerName} ji, Singh FMCG Ludhiana se. Damaged stock claim (${formatPaiseINR(params.disputedPaise)}) ko hum alag se verify kar rahe hain — kripya return slip share karein. Tab tak undisputed ${amt} balance ka payment plan confirm kar dein.`,
      };
    }
    if (params.tone === "GENTLE") {
      return {
        blocked: false,
        draft: `Namaste ${params.ownerName} ji, Singh FMCG se gentle check-in. Aapke account mein ${amt} due show ho raha hai. Suvidha anusar update kar dein. Dhanyavaad!`,
      };
    }
    return {
      blocked: false,
      draft: `Namaste ${params.ownerName} ji, Singh FMCG Ludhiana se. Aapke purane ${amt} overdue balance ko aaram se settle karne ke liye hum 3-4 easy weekly instalments rakh sakte hain. Kripya batayein kaunsi date convenient rahegi.`,
    };
  }

  // English
  if (params.tone === "GENTLE") {
    return {
      blocked: false,
      draft: `Hello ${params.ownerName}, warm regards from Singh FMCG Ludhiana. This is a gentle reminder regarding your ${amt} balance. Please let us know whenever convenient or if you need a statement copy.`,
    };
  }
  return {
    blocked: false,
    draft: `Hello ${params.ownerName}, greetings from Singh FMCG Ludhiana. We appreciate your continued business with us. For the pending overdue balance of ${amt}, could we agree on a comfortable instalment schedule starting this week?`,
  };
}

// 13. validateReminder (calls deterministic Relationship Protection Firewall)
export async function toolValidateReminder(
  prisma: PrismaClient,
  organisationId: string,
  params: {
    retailerId: string;
    channel: string;
    tone: ToneLevel;
    amountPaise: number;
    content: string;
    approvalId?: string | null;
    idempotencyKey?: string;
    bypassTimingChecksForPreview?: boolean;
  }
) {
  const rows = await loadRetailerFullData(prisma, organisationId, params.retailerId);
  const r = rows[0];
  if (!r) throw new Error("Retailer not found");
  const settings = await prisma.organisationSettings.findUnique({ where: { organisationId } });
  if (!settings) throw new Error("Organisation settings not found");

  const snap = buildRetailerSnapshot(r);
  const approval = params.approvalId
    ? await prisma.approval.findUnique({ where: { id: params.approvalId } })
    : null;
  const existingReminder = params.idempotencyKey
    ? await prisma.reminder.findUnique({ where: { idempotencyKey: params.idempotencyKey } })
    : null;
  const openTasks = r.salesmanTasks.filter((t) => t.status === "OPEN" || t.status === "IN_PROGRESS");

  const result = evaluateCommunicationFirewall({
    retailerId: r.id,
    retailerName: r.name,
    channel: params.channel,
    tone: params.tone,
    maxPermittedTone: r.maxPermittedTone as ToneLevel,
    orgMaxAllowedTone: settings.maxAllowedTone as ToneLevel,
    allowedChannels: JSON.parse(r.allowedChannels),
    formalRemindersBlocked: r.formalRemindersBlocked,
    optOut: r.optOut,
    storeStatus: r.status,
    contactVerificationStatus: snap.primaryContact?.verificationStatus ?? "UNVERIFIED",
    recipientPhone: snap.primaryContact?.phone ?? null,
    amountPaise: params.amountPaise,
    messageContent: params.content,
    ledgerVersion: r.ledgerVersion,
    lastContactedAt: r.lastContactedAt,
    truth: snap.truth,
    settings,
    approval,
    existingIdempotencyMatch: Boolean(existingReminder && existingReminder.status === "SENT"),
    unresolvedBlockingTasks: openTasks.map((t) => ({ taskType: t.taskType, title: t.title })),
    bypassTimingChecksForPreview: params.bypassTimingChecksForPreview,
  });

  if (result.decision === "BLOCK") {
    for (const v of result.violations) {
      await prisma.policyViolation.create({
        data: {
          organisationId,
          retailerId: r.id,
          ruleCode: v.ruleCode,
          severity: "BLOCK",
          attemptedAction: `${params.channel} (${params.tone}) ${formatPaiseINR(params.amountPaise)}`,
          reason: v.reason,
          actor: "POLICY_FIREWALL",
        },
      });
    }
  }

  return result;
}

// 14. requestApproval
export async function toolRequestApproval(
  prisma: PrismaClient,
  organisationId: string,
  params: {
    retailerId: string;
    actionType: ApprovalActionType;
    tone: ToneLevel;
    language: SupportedLanguage;
    amountPaise: number;
    proposedContent: string;
    rationale: string;
    actorId?: string;
  }
) {
  const rows = await loadRetailerFullData(prisma, organisationId, params.retailerId);
  const r = rows[0];
  if (!r) throw new Error("Retailer not found");
  const primaryContact = r.contacts.find((c) => c.isPrimary) ?? r.contacts[0] ?? null;

  // Enforce Firewall pre-check before even queuing a formal message approval
  if (params.actionType === "CUSTOMER_MESSAGE") {
    const fw = await toolValidateReminder(prisma, organisationId, {
      retailerId: r.id,
      channel: "WHATSAPP_SIMULATED",
      tone: params.tone,
      amountPaise: params.amountPaise,
      content: params.proposedContent,
      bypassTimingChecksForPreview: true,
    });
    const hardBlocks = fw.violations.filter((v) => v.ruleCode !== "MISSING_APPROVAL");
    if (hardBlocks.length > 0) {
      await recordAuditLog(prisma, {
        organisationId,
        actorId: params.actorId ?? "AGENT",
        actorRole: "AGENT",
        action: "APPROVAL_REQUEST_BLOCKED",
        entityType: "Retailer",
        entityId: r.id,
        reason: hardBlocks.map((b) => b.reason).join(" | "),
        result: "BLOCKED",
      });
      return { created: false, blocked: true, violations: hardBlocks, approval: null };
    }
  }

  const bindingHash = computeApprovalBindingHash({
    retailerId: r.id,
    recipientPhone: primaryContact?.phone ?? null,
    amountPaise: params.amountPaise,
    proposedContent: params.proposedContent,
    ledgerVersion: r.ledgerVersion,
  });

  const approval = await prisma.approval.create({
    data: {
      organisationId,
      retailerId: r.id,
      actionType: params.actionType,
      recipientPhone: primaryContact?.phone ?? null,
      recipientName: `${r.ownerName} (${r.name})`,
      amountPaise: params.amountPaise,
      tone: params.tone,
      language: params.language,
      proposedContent: params.proposedContent,
      rationale: params.rationale,
      ledgerVersion: r.ledgerVersion,
      bindingHash,
      status: "PENDING",
      expiresAt: new Date(Date.now() + 3 * 86400_000),
    },
  });

  await recordAuditLog(prisma, {
    organisationId,
    actorId: params.actorId ?? "AGENT",
    actorRole: "AGENT",
    action: "APPROVAL_REQUESTED",
    entityType: "Approval",
    entityId: approval.id,
    reason: `Queued ${params.actionType} for ${r.name} (${formatPaiseINR(params.amountPaise)})`,
    result: "SUCCESS",
  });

  return { created: true, blocked: false, violations: [], approval };
}

// 15. executeApprovedAction (Revalidates Firewall + binding hash immediately before sending!)
export async function toolExecuteApprovedAction(
  prisma: PrismaClient,
  organisationId: string,
  params: {
    approvalId: string;
    actorId: string;
    actorRole: string;
    ignoreWorkingHoursForDemo?: boolean;
  }
) {
  const approval = await prisma.approval.findFirst({
    where: { id: params.approvalId, organisationId },
    include: { retailer: true },
  });
  if (!approval) throw new Error("Approval not found");

  if (approval.status !== "APPROVED") {
    return {
      executed: false,
      reason: `Approval status is ${approval.status} (must be APPROVED).`,
    };
  }

  // Re-validate deterministically right before execution
  if (
    approval.actionType === "CUSTOMER_MESSAGE" ||
    approval.actionType === "INSTALMENT_PROPOSAL" ||
    approval.actionType === "DISPUTE_RESOLUTION"
  ) {
    const fw = await toolValidateReminder(prisma, organisationId, {
      retailerId: approval.retailerId,
      channel: "WHATSAPP_SIMULATED",
      tone: approval.tone as ToneLevel,
      amountPaise: approval.amountPaise,
      content: approval.proposedContent,
      approvalId: approval.id,
      bypassTimingChecksForPreview: params.ignoreWorkingHoursForDemo ?? true,
    });

    if (!fw.allowed) {
      await prisma.approval.update({
        where: { id: approval.id },
        data: {
          status: fw.violations.some((v) => v.ruleCode === "APPROVAL_INVALIDATED")
            ? "INVALIDATED"
            : approval.status,
          invalidationReason: fw.violations.map((v) => v.reason).join("; "),
        },
      });
      await recordAuditLog(prisma, {
        organisationId,
        actorId: params.actorId,
        actorRole: params.actorRole,
        action: "EXECUTE_APPROVAL_BLOCKED",
        entityType: "Approval",
        entityId: approval.id,
        reason: fw.violations.map((v) => v.reason).join("; "),
        result: "BLOCKED",
      });
      return { executed: false, reason: fw.violations.map((v) => v.reason).join("; "), violations: fw.violations };
    }

    const idempotencyKey = `exec-${approval.id}-v${approval.ledgerVersion}`;
    const existingReminder = await prisma.reminder.findUnique({ where: { idempotencyKey } });
    if (existingReminder) {
      return { executed: false, reason: "Idempotency guard: reminder already dispatched for this approval." };
    }

    // Create reminder & append to WhatsApp simulator conversation inside transaction
    const res = await prisma.$transaction(async (tx) => {
      const reminder = await tx.reminder.create({
        data: {
          organisationId,
          retailerId: approval.retailerId,
          channel: "WHATSAPP_SIMULATED",
          language: approval.language,
          tone: approval.tone,
          amountPaise: approval.amountPaise,
          content: approval.proposedContent,
          idempotencyKey,
          status: "SENT",
          ledgerVersion: approval.ledgerVersion,
          approvalId: approval.id,
          sentAt: new Date(),
          isSimulated: true,
        },
      });

      let conv = await tx.conversation.findFirst({
        where: { organisationId, retailerId: approval.retailerId, channel: "WHATSAPP_SIMULATOR" },
      });
      if (!conv) {
        conv = await tx.conversation.create({
          data: {
            organisationId,
            retailerId: approval.retailerId,
            channel: "WHATSAPP_SIMULATOR",
            title: `${approval.retailer.name} (Simulated WhatsApp)`,
            isSimulated: true,
          },
        });
      }

      await tx.message.create({
        data: {
          conversationId: conv.id,
          senderType: "AGENT",
          senderName: "CollectWise AI (Approved)",
          language: approval.language,
          content: approval.proposedContent,
          isSimulated: true,
          metadataJson: JSON.stringify({ approvalId: approval.id, reminderId: reminder.id }),
        },
      });

      await tx.retailer.update({
        where: { id: approval.retailerId },
        data: { lastContactedAt: new Date() },
      });

      const updatedApproval = await tx.approval.update({
        where: { id: approval.id },
        data: { status: "EXECUTED" },
      });

      return { reminder, approval: updatedApproval };
    });

    await recordAuditLog(prisma, {
      organisationId,
      actorId: params.actorId,
      actorRole: params.actorRole,
      action: "EXECUTED_APPROVED_COMMUNICATION",
      entityType: "Approval",
      entityId: approval.id,
      reason: `Dispatched simulated WhatsApp message for ${approval.retailer.name} (${formatPaiseINR(approval.amountPaise)})`,
      result: "SUCCESS",
    });

    return { executed: true, ...res };
  }

  // Handle PAYMENT_ALLOCATION approval execution
  if (approval.actionType === "PAYMENT_ALLOCATION") {
    const unallocPayment = await prisma.payment.findFirst({
      where: {
        organisationId,
        retailerId: approval.retailerId,
        verificationStatus: "UNALLOCATED_PENDING_CHECK",
      },
    });
    if (unallocPayment) {
      const invoices = await prisma.invoice.findMany({
        where: { organisationId, retailerId: approval.retailerId, status: { not: "PAID" } },
        orderBy: { dueDate: "asc" },
      });
      const plan = computeFifoAllocation(unallocPayment.amountPaise, invoices);
      await prisma.$transaction(async (tx) => {
        for (const item of plan) {
          await tx.paymentAllocation.create({
            data: {
              paymentId: unallocPayment.id,
              invoiceId: item.invoiceId,
              amountPaise: item.allocatePaise,
              status: "CONFIRMED",
              proposedBy: "AGENT",
              approvedBy: params.actorId,
            },
          });
          const inv = invoices.find((i) => i.id === item.invoiceId)!;
          const newPaid = inv.paidAmountPaise + item.allocatePaise;
          const newStatus = newPaid + inv.creditedPaise >= inv.totalAmountPaise ? "PAID" : "PARTIAL";
          await tx.invoice.update({
            where: { id: inv.id },
            data: { paidAmountPaise: newPaid, status: newStatus },
          });
        }
        await tx.payment.update({
          where: { id: unallocPayment.id },
          data: {
            unallocatedPaise: 0,
            verificationStatus: "VERIFIED",
            isAlreadyReflected: true,
          },
        });
        await tx.retailer.update({
          where: { id: approval.retailerId },
          data: { ledgerVersion: { increment: 1 } },
        });
        await tx.approval.update({
          where: { id: approval.id },
          data: { status: "EXECUTED" },
        });
      });

      await invalidateStaleApprovals(prisma, organisationId, approval.retailerId, "Ledger updated after payment allocation");
    } else {
      await prisma.approval.update({ where: { id: approval.id }, data: { status: "EXECUTED" } });
    }
    return { executed: true, approval };
  }

  await prisma.approval.update({ where: { id: approval.id }, data: { status: "EXECUTED" } });
  return { executed: true, approval };
}

/**
 * Whenever ledger balance or contact changes, invalidate any PENDING or APPROVED un-executed approvals
 * tied to the old ledgerVersion!
 */
export async function invalidateStaleApprovals(
  prisma: PrismaClient,
  organisationId: string,
  retailerId: string,
  reason: string
) {
  const retailer = await prisma.retailer.findUnique({ where: { id: retailerId } });
  if (!retailer) return 0;

  const candidates = await prisma.approval.findMany({
    where: {
      organisationId,
      retailerId,
      status: { in: ["PENDING", "APPROVED"] },
      ledgerVersion: { lt: retailer.ledgerVersion },
    },
  });

  for (const apr of candidates) {
    await prisma.approval.update({
      where: { id: apr.id },
      data: {
        status: "INVALIDATED",
        invalidationReason: reason,
      },
    });
    await recordAuditLog(prisma, {
      organisationId,
      actorId: "SYSTEM",
      actorRole: "SYSTEM",
      action: "APPROVAL_AUTO_INVALIDATED",
      entityType: "Approval",
      entityId: apr.id,
      reason,
      result: "INVALIDATED",
    });
  }
  return candidates.length;
}

// 16. recordPaymentPromise
export async function toolRecordPaymentPromise(
  prisma: PrismaClient,
  organisationId: string,
  params: {
    retailerId: string;
    rawExpression: string;
    referenceTimestamp?: Date;
    sourceChannel?: string;
    fallbackAmountPaise?: number;
  }
) {
  const parsed = parsePromiseExpression(params.rawExpression, params.referenceTimestamp ?? new Date());
  const amountPaise = parsed.amountPaise ?? params.fallbackAmountPaise ?? 0;

  const promise = await prisma.paymentPromise.create({
    data: {
      organisationId,
      retailerId: params.retailerId,
      amountPaise,
      promisedDate: parsed.promisedDate,
      rawExpression: params.rawExpression,
      isAmbiguous: parsed.isAmbiguous,
      clarificationNote: parsed.clarificationNote,
      sourceChannel: params.sourceChannel ?? "WHATSAPP_SIMULATOR",
      status: parsed.isAmbiguous ? "CLARIFICATION_NEEDED" : "PENDING",
    },
  });

  await recordAuditLog(prisma, {
    organisationId,
    actorId: "AGENT",
    actorRole: "AGENT",
    action: "PROMISE_RECORDED",
    entityType: "PaymentPromise",
    entityId: promise.id,
    reason: parsed.isAmbiguous
      ? `Recorded ambiguous promise "${params.rawExpression}" — flagged for exact date clarification.`
      : `Recorded promise of ${formatPaiseINR(amountPaise)} for ${parsed.promisedDate ? formatIST(parsed.promisedDate, false) : "TBD"}.`,
    result: "SUCCESS",
  });

  return { promise, parsed };
}

// 17. createDispute
export async function toolCreateDispute(
  prisma: PrismaClient,
  organisationId: string,
  params: {
    retailerId: string;
    invoiceId?: string | null;
    type: string;
    amountPaise: number;
    description: string;
    raisedBy: string;
  }
) {
  const dispute = await prisma.$transaction(async (tx) => {
    const created = await tx.dispute.create({
      data: {
        organisationId,
        retailerId: params.retailerId,
        invoiceId: params.invoiceId ?? null,
        type: params.type,
        amountPaise: Math.round(params.amountPaise),
        description: params.description,
        status: "OPEN",
        raisedBy: params.raisedBy,
      },
    });
    if (params.invoiceId) {
      await tx.invoice.update({
        where: { id: params.invoiceId },
        data: {
          disputedPaise: { increment: Math.round(params.amountPaise) },
          status: "DISPUTED",
        },
      });
    }
    await tx.retailer.update({
      where: { id: params.retailerId },
      data: { ledgerVersion: { increment: 1 } },
    });
    return created;
  });

  await invalidateStaleApprovals(
    prisma,
    organisationId,
    params.retailerId,
    `New dispute opened (${formatPaiseINR(params.amountPaise)}) — previous drafts invalidated.`
  );

  await recordAuditLog(prisma, {
    organisationId,
    actorId: params.raisedBy,
    actorRole: "SYSTEM",
    action: "DISPUTE_CREATED",
    entityType: "Dispute",
    entityId: dispute.id,
    reason: params.description,
    result: "SUCCESS",
  });

  return dispute;
}

// 18. proposePaymentAllocation
export async function toolProposePaymentAllocation(
  prisma: PrismaClient,
  organisationId: string,
  params: { retailerId: string; paymentId: string; alreadyReflectedInLedger?: boolean }
) {
  const payment = await prisma.payment.findFirst({
    where: { id: params.paymentId, organisationId, retailerId: params.retailerId },
  });
  if (!payment) throw new Error("Payment not found");

  const invoices = await prisma.invoice.findMany({
    where: { organisationId, retailerId: params.retailerId, status: { not: "PAID" } },
    orderBy: { dueDate: "asc" },
  });
  const plan = computeFifoAllocation(payment.unallocatedPaise || payment.amountPaise, invoices);

  const summary = params.alreadyReflectedInLedger
    ? `Mark ${formatPaiseINR(payment.amountPaise)} (${payment.method} ${payment.referenceNumber ?? ""}) as ALREADY REFLECTED in ledger balance — prevents double subtraction.`
    : `Allocate ${formatPaiseINR(payment.amountPaise)} FIFO to: ${plan.map((p) => `${p.invoiceNumber} (${formatPaiseINR(p.allocatePaise)})`).join(", ")}.`;

  const approval = await toolRequestApproval(prisma, organisationId, {
    retailerId: params.retailerId,
    actionType: "PAYMENT_ALLOCATION",
    tone: "GENTLE",
    language: "en",
    amountPaise: payment.amountPaise,
    proposedContent: summary,
    rationale: "Reconciliation requires owner/accountant confirmation so payment is never subtracted twice.",
    actorId: "FINANCIAL_TRUTH_AGENT",
  });

  return { payment, fifoPlan: plan, approval };
}

// 19. createSalesmanTask
export async function toolCreateSalesmanTask(
  prisma: PrismaClient,
  organisationId: string,
  params: {
    retailerId: string;
    taskType: string;
    priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
    title: string;
    talkingPoints: string[];
    dueDate?: Date;
  }
) {
  const task = await prisma.salesmanTask.create({
    data: {
      organisationId,
      retailerId: params.retailerId,
      assignedTo: "Bittu",
      taskType: params.taskType,
      priority: params.priority,
      title: params.title,
      talkingPoints: JSON.stringify(params.talkingPoints),
      dueDate: params.dueDate ?? new Date(Date.now() + 86400_000),
      status: "OPEN",
    },
  });

  await recordAuditLog(prisma, {
    organisationId,
    actorId: "AGENT",
    actorRole: "AGENT",
    action: "SALESMAN_TASK_CREATED",
    entityType: "SalesmanTask",
    entityId: task.id,
    reason: params.title,
    result: "SUCCESS",
  });

  return task;
}

// 20. scheduleFollowUp
export async function toolScheduleFollowUp(
  prisma: PrismaClient,
  organisationId: string,
  params: {
    retailerId: string;
    title: string;
    dueDate: Date;
    priority?: "LOW" | "MEDIUM" | "HIGH";
  }
) {
  return toolCreateSalesmanTask(prisma, organisationId, {
    retailerId: params.retailerId,
    taskType: "FOLLOW_UP",
    priority: params.priority ?? "MEDIUM",
    title: params.title,
    talkingPoints: ["Confirm promised settlement status politely", "Collect UTR/reference if paid"],
    dueDate: params.dueDate,
  });
}

// 21. generateDailyBriefing
export async function toolGenerateDailyBriefing(
  prisma: PrismaClient,
  organisationId = DEFAULT_ORG_ID
) {
  const retailers = await toolGetRetailers(prisma, organisationId);
  const pendingApprovals = await prisma.approval.count({
    where: { organisationId, status: "PENDING" },
  });
  const brokenPromises = await prisma.paymentPromise.findMany({
    where: { organisationId, status: "BROKEN" },
    include: { retailer: { select: { name: true } } },
  });
  const openTasks = await prisma.salesmanTask.count({
    where: { organisationId, status: "OPEN" },
  });

  const totalRecordedPaise = retailers.reduce((s, r) => s + r.truth.recordedLedgerBalancePaise, 0);
  const totalVerifiedPaise = retailers.reduce((s, r) => s + r.truth.verifiedRecoverablePaise, 0);
  const totalDisputedPaise = retailers.reduce((s, r) => s + r.truth.disputedAmountPaise, 0);
  const totalUnallocatedPaise = retailers.reduce((s, r) => s + r.truth.unallocatedPaymentPaise, 0);

  const actions = [...retailers]
    .sort((a, b) => b.twin.collectionPriority - a.twin.collectionPriority)
    .map((retailer, index) => {
      const amountPaise = retailer.truth.verifiedRecoverablePaise;
      let action = "Prepare a polite balance review for owner approval";
      let why = `${retailer.truth.maxDaysPastDue} days past due; priority ${retailer.twin.collectionPriority}/100 and reliability ${retailer.twin.paymentReliability}/100.`;

      if (retailer.formalRemindersBlocked || retailer.optOut) {
        action = "Keep formal outreach blocked; use an allowed private channel only";
        why = retailer.formalRemindersBlocked
          ? "The retailer's relationship policy blocks formal reminders."
          : "The retailer has opted out of automated contact.";
      } else if (retailer.contactStatus !== "VERIFIED") {
        action = "Verify the primary contact before sending a reminder";
        why = `Primary contact status is ${retailer.contactStatus.toLowerCase()}.`;
      } else if (retailer.status === "RENOVATION_UNVERIFIED") {
        action = "Schedule a field visit to verify the store status";
        why = "Store status is marked for verification; confirm it before formal outreach.";
      } else if (retailer.truth.unallocatedPaymentPaise > 0) {
        action = "Reconcile the unallocated payment before quoting a balance";
        why = `${formatPaiseINR(retailer.truth.unallocatedPaymentPaise)} remains unallocated.`;
      } else if (retailer.truth.disputedAmountPaise > 0) {
        action = "Review the dispute evidence and pursue only verified recoverable balance";
        why = `${formatPaiseINR(retailer.truth.disputedAmountPaise)} is disputed and excluded from the verified amount.`;
      } else if (
        retailer.twin.paymentReliability >= 80 &&
        retailer.truth.maxDaysPastDue < 15
      ) {
        action = "Wait and monitor the account's normal payment cycle";
        why = `Reliability is ${retailer.twin.paymentReliability}/100 and the account is ${retailer.truth.maxDaysPastDue} days past due.`;
      } else if (
        retailer.twin.collectionPriority >= 70 ||
        retailer.truth.maxDaysPastDue >= 60
      ) {
        action = "Review a respectful instalment proposal or field follow-up";
        why = `Priority ${retailer.twin.collectionPriority}/100, ${retailer.truth.maxDaysPastDue} days past due, and ${formatPaiseINR(amountPaise)} verified recoverable.`;
      }

      return {
        priority: index + 1,
        retailerId: retailer.id,
        retailerName: retailer.name,
        amountPaise,
        action,
        why,
      };
    });

  return {
    generatedAtIST: formatIST(new Date()),
    portfolioContextNote: `${retailers.length} tracked account(s) contain ${formatPaiseINR(totalRecordedPaise)} in recorded balances. The broader portfolio scenario figures are separate from these account-level records.`,
    metrics: {
      totalRecordedPaise,
      totalVerifiedPaise,
      totalDisputedPaise,
      totalUnallocatedPaise,
      pendingApprovals,
      brokenPromisesCount: brokenPromises.length,
      openTasks,
    },
    prioritisedActions: actions,
  };
}

// 22. generateWeeklyReport
export async function toolGenerateWeeklyReport(
  prisma: PrismaClient,
  organisationId = DEFAULT_ORG_ID
) {
  const briefing = await toolGenerateDailyBriefing(prisma, organisationId);
  const retailers = await loadRetailerFullData(prisma, organisationId);
  const truths = retailers.map((r) => buildRetailerSnapshot(r).truth);
  const promises = await prisma.paymentPromise.findMany({ where: { organisationId } });
  const forecast = buildFourWeekForecast({
    referenceDate: new Date(),
    truths,
    promises,
  });

  return {
    generatedAtIST: formatIST(new Date()),
    briefing,
    fourWeekForecast: forecast,
    recommendationSummary: briefing.prioritisedActions
      .slice(0, 4)
      .map((action) => `${action.retailerName}: ${action.action}`)
      .join("; "),
  };
}

// 23. getAuditHistory
export async function toolGetAuditHistory(
  prisma: PrismaClient,
  organisationId = DEFAULT_ORG_ID,
  limit = 50
) {
  const [auditLogs, policyViolations, agentRuns] = await Promise.all([
    prisma.auditLog.findMany({
      where: { organisationId },
      orderBy: { createdAt: "desc" },
      take: limit,
    }),
    prisma.policyViolation.findMany({
      where: { organisationId },
      orderBy: { createdAt: "desc" },
      take: limit,
    }),
    prisma.agentRun.findMany({
      where: { organisationId },
      orderBy: { createdAt: "desc" },
      take: limit,
    }),
  ]);
  return { auditLogs, policyViolations, agentRuns };
}

/**
 * Record a verified payment with idempotency, transaction safety, and automatic invalidation
 * of stale pending/approved reminders tied to the older ledgerVersion.
 */
export async function recordVerifiedPayment(
  prisma: PrismaClient,
  organisationId: string,
  params: {
    retailerId: string;
    amountPaise: number;
    method: string;
    referenceNumber?: string;
    idempotencyKey?: string;
    actorId: string;
    actorRole: string;
    notes?: string;
  }
) {
  const key = params.idempotencyKey ?? `pay-${crypto.randomUUID()}`;
  const existing = await prisma.payment.findUnique({ where: { idempotencyKey: key } });
  if (existing) {
    return { duplicate: true, payment: existing, invalidatedApprovals: 0 };
  }

  const invoices = await prisma.invoice.findMany({
    where: { organisationId, retailerId: params.retailerId, status: { not: "PAID" } },
    orderBy: { dueDate: "asc" },
  });
  const plan = computeFifoAllocation(params.amountPaise, invoices);
  const allocatedTotal = plan.reduce((s, p) => s + p.allocatePaise, 0);
  const unallocatedPaise = Math.max(0, Math.round(params.amountPaise) - allocatedTotal);

  const payment = await prisma.$transaction(async (tx) => {
    const created = await tx.payment.create({
      data: {
        organisationId,
        retailerId: params.retailerId,
        amountPaise: Math.round(params.amountPaise),
        unallocatedPaise,
        method: params.method,
        referenceNumber: params.referenceNumber ?? null,
        idempotencyKey: key,
        verificationStatus: "VERIFIED",
        isAlreadyReflected: true,
        bankMatched: true,
        notes: params.notes ?? "Verified payment recorded",
      },
    });

    for (const item of plan) {
      await tx.paymentAllocation.create({
        data: {
          paymentId: created.id,
          invoiceId: item.invoiceId,
          amountPaise: item.allocatePaise,
          status: "CONFIRMED",
          proposedBy: params.actorId,
          approvedBy: params.actorId,
        },
      });
      const inv = invoices.find((i) => i.id === item.invoiceId)!;
      const newPaid = inv.paidAmountPaise + item.allocatePaise;
      const newStatus = newPaid + inv.creditedPaise >= inv.totalAmountPaise ? "PAID" : "PARTIAL";
      await tx.invoice.update({
        where: { id: inv.id },
        data: { paidAmountPaise: newPaid, status: newStatus },
      });
    }

    // Fulfill matching pending promises
    const openPromises = await tx.paymentPromise.findMany({
      where: { organisationId, retailerId: params.retailerId, status: { in: ["PENDING", "BROKEN", "RESCHEDULED"] } },
      orderBy: { createdAt: "asc" },
    });
    let rem = Math.round(params.amountPaise);
    for (const pr of openPromises) {
      if (rem <= 0) break;
      const apply = Math.min(rem, Math.max(0, pr.amountPaise - pr.fulfilledPaise));
      const newFulfilled = pr.fulfilledPaise + apply;
      await tx.paymentPromise.update({
        where: { id: pr.id },
        data: {
          fulfilledPaise: newFulfilled,
          status: newFulfilled >= pr.amountPaise ? "FULFILLED" : "PARTIAL",
        },
      });
      rem -= apply;
    }

    await tx.retailer.update({
      where: { id: params.retailerId },
      data: { ledgerVersion: { increment: 1 } },
    });

    return created;
  });

  const invalidatedApprovals = await invalidateStaleApprovals(
    prisma,
    organisationId,
    params.retailerId,
    `Verified payment of ${formatPaiseINR(params.amountPaise)} updated ledger balance — prior approval invalidated.`
  );

  await recordAuditLog(prisma, {
    organisationId,
    actorId: params.actorId,
    actorRole: params.actorRole,
    action: "VERIFIED_PAYMENT_RECORDED",
    entityType: "Payment",
    entityId: payment.id,
    reason: `Recorded ${formatPaiseINR(params.amountPaise)} via ${params.method}; invalidated ${invalidatedApprovals} stale approval(s).`,
    result: "SUCCESS",
  });

  return { duplicate: false, payment, invalidatedApprovals };
}
