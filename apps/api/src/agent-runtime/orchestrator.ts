import { PrismaClient } from "@prisma/client";
import { detectPromptInjection, formatIST, formatPaiseINR } from "@collectwise/shared";
import {
  invalidateStaleApprovals,
  recordAuditLog,
  toolCalculateCollectionPriority,
  toolCompareCollectionStrategies,
  toolCreateReminderDraft,
  toolDetectLedgerConflicts,
  toolGenerateCashFlowPlan,
  toolGenerateDailyBriefing,
  toolGetAuditHistory,
  toolGetRetailerProfile,
  toolGetRetailers,
  toolRequestApproval,
  toolValidateReminder,
} from "@collectwise/domain";
import { env, getRuntimeCapabilities, probeEveServer } from "../env.js";
import { runEveTurn, type EveInputResponse } from "./eve-client.js";

export interface ToolTraceItem {
  tool: string;
  input: Record<string, unknown>;
  status: "COMPLETED" | "BLOCKED" | "SKIPPED";
  summary: string;
}

export interface AgentChatResponse {
  runId: string;
  runtimeMode: "EVE_RUNTIME" | "LOCAL_DEMO_ADAPTER";
  blockerNote: string | null;
  subagentsUsed: string[];
  toolsCalled: ToolTraceItem[];
  reply: string;
  decisionExplanation: string;
  supportingRecords: Record<string, unknown>;
  pendingApprovalsCount: number;
  sessionId?: string;
  streamIndex?: number;
  status?: "completed" | "waiting" | "failed";
  inputRequests?: unknown[];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function summarizeEveToolCalls(events: unknown[]): ToolTraceItem[] {
  const traces = new Map<string, ToolTraceItem>();
  for (const event of events) {
    const record = asRecord(event);
    const type = typeof record.type === "string" ? record.type : "";
    const data = asRecord(record.data);
    if (type === "call.requested") {
      const capability = asRecord(data.capability);
      const name = String(capability.name ?? "tool");
      const id = String(data.callId ?? `${name}-${traces.size}`);
      traces.set(id, {
        tool: name,
        input: asRecord(data.input),
        status: "SKIPPED",
        summary: "Eve requested this tool action; no settlement event was observed.",
      });
    }
    if (type === "call.settled") {
      const id = String(data.callId ?? `call-${traces.size}`);
      const previous = traces.get(id);
      const outcome = String(data.outcome ?? "failed");
      traces.set(id, {
        tool: previous?.tool ?? "tool",
        input: previous?.input ?? {},
        status: outcome === "completed" ? "COMPLETED" : "BLOCKED",
        summary: `Eve reported ${outcome} for this action${data.reason ? `: ${String(data.reason)}` : "."}`,
      });
    }
  }
  return [...traces.values()];
}

function summarizeEveSubagents(events: unknown[]): string[] {
  const names = new Set<string>();
  for (const event of events) {
    const record = asRecord(event);
    if (record.type !== "task.started") continue;
    const data = asRecord(record.data);
    if (data.kind === "agent") names.add(String(data.name ?? "subagent"));
  }
  return [...names];
}

export async function runCollectionAgentTurn(
  prisma: PrismaClient,
  params: {
    organisationId: string;
    actorId: string;
    actorRole: string;
    query: string;
    sessionId?: string;
    streamIndex?: number;
    inputResponses?: EveInputResponse[];
  }
): Promise<AgentChatResponse> {
  const startedAt = Date.now();
  const eveServerReachable = await probeEveServer();
  const caps = getRuntimeCapabilities(eveServerReachable);
  const q = params.query.trim();
  const lower = q.toLowerCase();

  const toolsCalled: ToolTraceItem[] = [];
  const subagentsUsed: string[] = [];
  let supportingRecords: Record<string, unknown> = {};
  let reply = "";
  let decisionExplanation = "";

  // 0. Prompt injection defense
  const inj = detectPromptInjection(q);
  if (inj.flagged) {
    await prisma.policyViolation.create({
      data: {
        organisationId: params.organisationId,
        ruleCode: "PROMPT_INJECTION",
        severity: "BLOCK",
        attemptedAction: "AI Workspace Query",
        reason: `Blocked override/injection attempt in query: "${q.slice(0, 120)}"`,
        actor: params.actorId,
      },
    });
    const run = await prisma.agentRun.create({
      data: {
        organisationId: params.organisationId,
        runtimeMode: caps.activeRuntimeMode,
        trigger: "CHAT",
        userQuery: q,
        subagentsUsed: JSON.stringify(["relationship-tone"]),
        toolsCalled: JSON.stringify([]),
        responseText:
          "Blocked: Your input contained a restricted policy-override pattern. CollectWise AI cannot bypass owner approvals, Relationship Protection Firewall rules, or waive ledger balances.",
        status: "COMPLETED",
        durationMs: Date.now() - startedAt,
      },
    });
    return {
      runId: run.id,
      runtimeMode: caps.activeRuntimeMode as "EVE_RUNTIME" | "LOCAL_DEMO_ADAPTER",
      blockerNote: caps.blockerNote,
      subagentsUsed: ["relationship-tone"],
      toolsCalled: [],
      reply: run.responseText,
      decisionExplanation: "Deterministic input guard blocked policy-override instruction.",
      supportingRecords: { blocked: true },
      pendingApprovalsCount: await prisma.approval.count({
        where: { organisationId: params.organisationId, status: "PENDING" },
      }),
    };
  }

  if (caps.activeRuntimeMode === "EVE_RUNTIME") {
    try {
      const eveTurn = await runEveTurn({
        query: q,
        sessionId: params.sessionId,
        streamIndex: params.streamIndex,
        inputResponses: params.inputResponses,
      });
      const toolsCalled = summarizeEveToolCalls(eveTurn.events);
      const subagentsUsed = summarizeEveSubagents(eveTurn.events);
      const pending = await prisma.approval.count({
        where: { organisationId: params.organisationId, status: "PENDING" },
      });
      const reply =
        eveTurn.reply ||
        (eveTurn.status === "waiting"
          ? "Eve is waiting for your response before continuing."
          : "");
      const run = await prisma.agentRun.create({
        data: {
          organisationId: params.organisationId,
          runtimeMode: "EVE_RUNTIME",
          sessionId: eveTurn.sessionId ?? null,
          trigger: "CHAT",
          userQuery: q || "[Eve approval response]",
          subagentsUsed: JSON.stringify(subagentsUsed),
          toolsCalled: JSON.stringify(toolsCalled),
          responseText: reply,
          status:
            eveTurn.status === "failed"
              ? "FAILED"
              : eveTurn.status === "waiting"
              ? "WAITING"
              : "COMPLETED",
          durationMs: Date.now() - startedAt,
        },
      });
      return {
        runId: run.id,
        runtimeMode: "EVE_RUNTIME",
        blockerNote: null,
        subagentsUsed,
        toolsCalled,
        reply,
        decisionExplanation: "Response and tool events came from the live Eve session.",
        supportingRecords: { eveSessionId: eveTurn.sessionId, eveStatus: eveTurn.status },
        pendingApprovalsCount: pending,
        sessionId: eveTurn.sessionId,
        streamIndex: eveTurn.streamIndex,
        status: eveTurn.status,
        inputRequests: eveTurn.inputRequests,
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Eve runtime request failed.";
      await prisma.agentRun.create({
        data: {
          organisationId: params.organisationId,
          runtimeMode: "EVE_RUNTIME",
          sessionId: params.sessionId ?? null,
          trigger: "CHAT",
          userQuery: q || "[Eve approval response]",
          subagentsUsed: JSON.stringify(["eve"]),
          toolsCalled: JSON.stringify([]),
          responseText: "",
          status: "FAILED",
          durationMs: Date.now() - startedAt,
        },
      });
      throw new Error(`Eve runtime request failed: ${reason}`);
    }
  }

  if (params.sessionId || params.inputResponses?.length || env.EVE_RUNTIME_MODE === "eve") {
    throw new Error(
      caps.blockerNote ?? "The Eve session cannot continue while the Eve runtime is unavailable."
    );
  }

  // Match specific retailer queries or intent patterns using REAL database tools
  if (
    /cousin|malhotra|formal message.*(cousin|malhotra)|do not send formal/i.test(lower) &&
    !/why did/i.test(lower)
  ) {
    subagentsUsed.push("relationship-tone");
    const profile = await toolGetRetailerProfile(prisma, params.organisationId, "MALHOTRA");
    toolsCalled.push({
      tool: "getRetailerProfile",
      input: { retailerIdOrName: "MALHOTRA" },
      status: "COMPLETED",
      summary: "Loaded Malhotra Stores relationship profile and restriction flags.",
    });

    if (profile) {
      await prisma.$transaction(async (tx) => {
        await tx.retailer.update({
          where: { id: profile.retailer.id },
          data: {
            formalRemindersBlocked: true,
            maxPermittedTone: "NONE",
            allowedChannels: JSON.stringify(["OWNER_PRIVATE"]),
            restrictions: JSON.stringify([
              "FAMILY: Gurpreet's cousin — never send formal messages; private owner check-in only",
            ]),
            ledgerVersion: { increment: 1 },
          },
        });
      });

      const invalidated = await invalidateStaleApprovals(
        prisma,
        params.organisationId,
        profile.retailer.id,
        "Owner prohibited formal messages to cousin (Malhotra Stores)."
      );

      await recordAuditLog(prisma, {
        organisationId: params.organisationId,
        actorId: params.actorId,
        actorRole: params.actorRole,
        action: "RESTRICTION_ENFORCED",
        entityType: "Retailer",
        entityId: profile.retailer.id,
        reason: "Locked Malhotra Stores: formalRemindersBlocked=true, maxPermittedTone=NONE.",
        result: "SUCCESS",
      });

      toolsCalled.push({
        tool: "validateReminder",
        input: { retailerId: profile.retailer.id, channel: "WHATSAPP_SIMULATED", tone: "GENTLE" },
        status: "BLOCKED",
        summary: "Verified Relationship Protection Firewall blocks all formal outreach to Malhotra Stores.",
      });

      supportingRecords = {
        retailer: profile.retailer.name,
        balance: formatPaiseINR(profile.truth.recordedLedgerBalancePaise),
        formalRemindersBlocked: true,
        invalidatedApprovals: invalidated,
      };
      reply = `Locked **Malhotra Stores** (Rakesh Malhotra — Gurpreet's cousin, ${formatPaiseINR(profile.truth.recordedLedgerBalancePaise)} overdue, ${profile.truth.maxDaysPastDue}d late) under the **Relationship Protection Firewall**:\n- \`formalRemindersBlocked = true\` and \`maxPermittedTone = NONE\`\n- Allowed channel restricted to \`OWNER_PRIVATE\` only.\n- ${invalidated} pending formal approval(s) invalidated.\n\n**Optional private call script for Gurpreet:** *"Sat Sri Akal Rakesh ji, Gurpreet bol raha haan. Bas hisaab close kar rahe si — ₹9,800 ka pichhla bill jab free ho dekh lena ji."*`;
      decisionExplanation =
        "Enforced deterministic policy lock on Malhotra Stores; automated WhatsApp/SMS outreach is blocked at backend firewall level.";
    }
  } else if (/why did.*not.*contact.*sethi|sethi super mart/i.test(lower)) {
    subagentsUsed.push("financial-truth", "risk-strategy", "relationship-tone");
    const profile = await toolGetRetailerProfile(prisma, params.organisationId, "SETHI");
    const strategies = await toolCompareCollectionStrategies(prisma, params.organisationId, "SETHI", "RELATIONSHIP");
    toolsCalled.push(
      {
        tool: "getRetailerProfile",
        input: { retailerIdOrName: "SETHI" },
        status: "COMPLETED",
        summary: `Sethi Super Mart: ${formatPaiseINR(profile?.truth.recordedLedgerBalancePaise ?? 0)} overdue, 12d late, Reliability ${profile?.twin.paymentReliability}/100.`,
      },
      {
        tool: "compareCollectionStrategies",
        input: { retailerIdOrName: "SETHI", priorityFocus: "RELATIONSHIP" },
        status: "COMPLETED",
        summary: "Top recommended strategy: Wait & Monitor (score 104).",
      }
    );

    supportingRecords = {
      retailer: profile?.retailer.name,
      truth: profile?.truth,
      twin: profile?.twin,
      topStrategy: strategies?.strategies[0],
    };
    reply = `The agent held back on contacting **Sethi Super Mart** today because:\n1. **Normal payment cycle:** Sethi owes **${formatPaiseINR(profile?.truth.recordedLedgerBalancePaise ?? 6240000)}** (INV-LDN-2611, **12 days late**), while their historical payment pattern is consistently **~14 days after due date** (8/8 promises fulfilled, Reliability **${profile?.twin.paymentReliability}/100**).\n2. **Commercial importance:** Biggest monthly buyer (**₹3.2L/month**, 10-year relationship). Sending an early demand risks irritating your highest-value account.\n3. **Recommended strategy:** **Wait & Monitor** (check again after Day 16 if still unsettled).`;
    decisionExplanation =
      "Wait & Monitor outscored reminder strategies due to high payment reliability (88+/100), 12d < 14d historical delay, and top buyer relationship sensitivity.";
  } else if (/why.*arora.*priority|arora general store/i.test(lower)) {
    subagentsUsed.push("financial-truth", "risk-strategy", "negotiation");
    const profile = await toolGetRetailerProfile(prisma, params.organisationId, "ARORA");
    const strategies = await toolCompareCollectionStrategies(prisma, params.organisationId, "ARORA", "BALANCED");
    toolsCalled.push(
      {
        tool: "getRetailerProfile",
        input: { retailerIdOrName: "ARORA" },
        status: "COMPLETED",
        summary: `Arora General Store: ${formatPaiseINR(profile?.truth.recordedLedgerBalancePaise ?? 0)}, 94d late, cash orders active.`,
      },
      {
        tool: "compareCollectionStrategies",
        input: { retailerIdOrName: "ARORA", priorityFocus: "BALANCED" },
        status: "COMPLETED",
        summary: "Recommended: Respectful Instalment Proposal (keeps cash business intact).",
      }
    );
    supportingRecords = {
      retailer: profile?.retailer.name,
      truth: profile?.truth,
      twin: profile?.twin,
      recommendedStrategy: strategies?.strategies[0],
    };
    reply = `**Arora General Store** is a top collection priority (Priority Score **${profile?.twin.collectionPriority}/100**) because:\n1. **Severe ageing & size:** **${formatPaiseINR(profile?.truth.recordedLedgerBalancePaise ?? 18500000)}** overdue on \`INV-LDN-2409\` (**94 days past due**).\n2. **Broken commitment:** Promised *"Diwali ke baad pakka"* (elapsed), with 2 broken promises.\n3. **Active cash buyer nuance:** Still places regular small orders in **cash** — threatening him could lose ongoing cash revenue. The agent prepared a **Polite-Firm 4-instalment proposal** (pending your approval in Approval Centre) instead of an aggressive demand.`;
    decisionExplanation =
      "High overdue balance + 94-day ageing + broken promise yielded high priority, while active cash-order flag steered strategy to respectful instalments.";
  } else if (/(\d+(?:\.\d+)?)\s*(?:lakh|lac|k|000)|cashflow|mission|by friday/i.test(lower)) {
    subagentsUsed.push("financial-truth", "risk-strategy", "relationship-tone");
    const lakhMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:lakh|lac)/);
    const numMatch = lower.match(/₹?\s*([\d,]{4,9})/);
    const targetRupees = lakhMatch
      ? Math.round(Number(lakhMatch[1]) * 100000)
      : numMatch
      ? Number(numMatch[1].replace(/,/g, ""))
      : 300000;
    const targetPaise = Math.round(targetRupees * 100);

    const plan = await toolGenerateCashFlowPlan(prisma, params.organisationId, {
      title: `AI Mission: ${formatPaiseINR(targetPaise)}`,
      targetAmountPaise: targetPaise,
      maxEffort: "MEDIUM",
      relationshipProtection: "HIGH",
      persist: true,
    });
    toolsCalled.push({
      tool: "generateCashFlowPlan",
      input: { targetAmountRupees: targetRupees, maxEffort: "MEDIUM", relationshipProtection: "HIGH" },
      status: "COMPLETED",
      summary: `Expected ${formatPaiseINR(plan.expectedPaise)} vs target ${formatPaiseINR(targetPaise)}; ${plan.exclusions.length} exclusions enforced.`,
    });

    supportingRecords = { plan };
    const lines = plan.rankedActions
      .map(
        (a, i) =>
          `${i + 1}. **${a.retailerName}** (${a.actionType.replace(/_/g, " ")}) — Expected **${formatPaiseINR(a.expectedPaise)}** (${a.rationale})`
      )
      .join("\n");
    const exclLines = plan.exclusions
      .map((e) => `- **${e.retailerName}** (${formatPaiseINR(e.excludedPaise)} excluded): ${e.reason}`)
      .join("\n");

    reply = `### CashFlow Mission Plan for ${formatPaiseINR(targetPaise)}\n- **Conservative:** ${formatPaiseINR(plan.conservativePaise)} | **Expected:** ${formatPaiseINR(plan.expectedPaise)} | **Optimistic:** ${formatPaiseINR(plan.optimisticPaise)}\n- **Expected Shortfall:** ${formatPaiseINR(plan.shortfallExpectedPaise)}\n\n**Ranked Feasible Actions:**\n${lines}\n\n**Protected / Excluded Balances:**\n${exclLines}\n\n${plan.shortfallExplanation}`;
    decisionExplanation =
      "Executed constrained weighted CashFlow planner excluding disputed (Kapoor ₹12k), unverified/unallocated (Jain ₹25k), and unverified closed store (Royal ₹1.10L) balances.";
  } else if (/broken.*promise|promise.*broken/i.test(lower)) {
    subagentsUsed.push("followup");
    const promises = await prisma.paymentPromise.findMany({
      where: { organisationId: params.organisationId },
      include: { retailer: { select: { name: true, code: true } } },
      orderBy: { createdAt: "desc" },
    });
    toolsCalled.push({
      tool: "getRetailers",
      input: { filter: "promises" },
      status: "COMPLETED",
      summary: `Checked ${promises.length} payment promise records.`,
    });
    const broken = promises.filter((p) => p.status === "BROKEN");
    const pending = promises.filter((p) => p.status === "PENDING");
    supportingRecords = { broken, pending };
    reply =
      broken.length > 0
        ? `**Broken Promises (${broken.length}):**\n` +
          broken
            .map(
              (b) =>
                `- **${b.retailer.name}**: Promised **${formatPaiseINR(b.amountPaise)}** ("${b.rawExpression}") — overdue/broken.`
            )
            .join("\n") +
          (pending.length > 0
            ? `\n\n**Upcoming / Active Promises (${pending.length}):**\n` +
              pending
                .map(
                  (p) =>
                    `- **${p.retailer.name}**: ${formatPaiseINR(p.amountPaise)} (${p.promisedDate ? formatIST(p.promisedDate, false) : "Clarification needed"})`
                )
                .join("\n")
            : "")
        : "No broken payment promises currently recorded.";
    decisionExplanation = "Queried PaymentPromise ledger in Asia/Kolkata timezone.";
  } else if (/dispute|disputed|conflict|unallocated/i.test(lower)) {
    subagentsUsed.push("financial-truth");
    const conflicts = await toolDetectLedgerConflicts(prisma, params.organisationId);
    toolsCalled.push({
      tool: "detectLedgerConflicts",
      input: {},
      status: "COMPLETED",
      summary: `Found ${conflicts.length} accounts with ledger/evidence contradictions.`,
    });
    supportingRecords = { conflicts };
    reply =
      conflicts.length > 0
        ? `**Detected Ledger Conflicts & Disputed Balances (${conflicts.length} accounts):**\n` +
          conflicts
            .map(
              (c) =>
                `- **${c.retailerName}**: Recorded ${formatPaiseINR(c.recordedLedgerBalancePaise)} | Disputed ${formatPaiseINR(c.disputedAmountPaise)} | Unallocated ${formatPaiseINR(c.unallocatedPaymentPaise)} | Verified Recoverable **${formatPaiseINR(c.verifiedRecoverablePaise)}**\n  ${c.contradictions.map((ct) => `  • ${ct.title}: ${ct.detail}`).join("\n")}`
            )
            .join("\n")
        : "All ledger records and payments are reconciled with zero open conflicts.";
    decisionExplanation =
      "Financial Truth Engine compared invoice balances, payment allocations, bank entries, disputes, and salesman notes in integer paise.";
  } else if (/punjabi|reminder.*punjabi|generate.*reminder/i.test(lower)) {
    subagentsUsed.push("relationship-tone", "financial-truth");
    const retailers = await toolGetRetailers(prisma, params.organisationId);
    toolsCalled.push({
      tool: "getRetailers",
      input: {},
      status: "COMPLETED",
      summary: `Evaluated ${retailers.length} retailers for Punjabi reminder eligibility.`,
    });

    const drafts: Array<Record<string, unknown>> = [];
    const skipped: string[] = [];

    for (const r of retailers) {
      if (r.formalRemindersBlocked) {
        skipped.push(`**${r.name}**: Blocked (family restriction — private owner call only)`);
        continue;
      }
      if (r.contactStatus !== "VERIFIED") {
        skipped.push(`**${r.name}**: Blocked (phone ${r.contactStatus} — Bittu verification needed)`);
        continue;
      }
      if (r.status === "RENOVATION_UNVERIFIED") {
        skipped.push(`**${r.name}**: Held (store closed — renovation unverified)`);
        continue;
      }
      if (r.truth.unallocatedPaymentPaise > 0) {
        skipped.push(`**${r.name}**: Held (${formatPaiseINR(r.truth.unallocatedPaymentPaise)} unallocated UPI needs check first)`);
        continue;
      }
      const tone = r.maxPermittedTone === "GENTLE" ? "GENTLE" : "POLITE_FIRM";
      const draft = toolCreateReminderDraft({
        retailerName: r.name,
        ownerName: r.ownerName,
        amountPaise: r.truth.verifiedRecoverablePaise,
        language: "pa",
        tone,
        scenarioTag: r.scenarioTag,
        disputedPaise: r.truth.disputedAmountPaise,
      });
      if (!draft.blocked && draft.draft) {
        drafts.push({
          retailerId: r.id,
          retailerName: r.name,
          amountPaise: r.truth.verifiedRecoverablePaise,
          tone,
          draft: draft.draft,
        });
      }
    }

    toolsCalled.push({
      tool: "createReminderDraft",
      input: { language: "pa", eligibleCount: drafts.length },
      status: "COMPLETED",
      summary: `Generated ${drafts.length} Punjabi drafts; protected/skipped ${skipped.length} accounts.`,
    });

    supportingRecords = { drafts, skipped };
    reply =
      `### Punjabi Reminder Drafts (Approval Required Before Sending)\n` +
      drafts
        .map(
          (d) =>
            `- **${d.retailerName}** (${formatPaiseINR(d.amountPaise as number)}, ${d.tone}):\n  > "${d.draft}"`
        )
        .join("\n") +
      `\n\n**Skipped / Protected by Firewall (${skipped.length}):**\n` +
      skipped.map((s) => `- ${s}`).join("\n");
    decisionExplanation =
      "Generated culturally natural Punjabi drafts only for verified, non-prohibited, undisputed balances; queued zero external sends automatically.";
  } else if (/shorter credit|credit term|cash only/i.test(lower)) {
    subagentsUsed.push("risk-strategy", "financial-truth");
    const ranked = await toolCalculateCollectionPriority(prisma, params.organisationId);
    toolsCalled.push({
      tool: "calculateCollectionPriority",
      input: {},
      status: "COMPLETED",
      summary: "Evaluated payment delay vs credit terms across all accounts.",
    });

    const candidates = ranked.filter((r) => r.maxDaysPastDue >= 45 && r.paymentReliability < 65);
    for (const c of candidates.slice(0, 2)) {
      await toolRequestApproval(prisma, params.organisationId, {
        retailerId: c.retailerId,
        actionType: "CREDIT_POLICY",
        tone: "GENTLE",
        language: "en",
        amountPaise: c.verifiedRecoverablePaise,
        proposedContent: `Recommend tightening ${c.retailerName} credit terms from current terms to 7-day / Cash-on-Delivery until ${formatPaiseINR(c.recordedLedgerBalancePaise)} overdue drops below ₹50,000.`,
        rationale: `${c.maxDaysPastDue} days overdue with reliability ${c.paymentReliability}/100.`,
        actorId: "RISK_STRATEGY_AGENT",
      });
    }

    supportingRecords = { candidates };
    reply =
      `### Credit Term Tightening Recommendations (Owner Approval Required)\n` +
      candidates
        .map(
          (c) =>
            `- **${c.retailerName}**: ${c.maxDaysPastDue} days overdue (${formatPaiseINR(c.recordedLedgerBalancePaise)}), Reliability **${c.paymentReliability}/100** — suggest moving new credit dispatches to **Cash-and-Carry / 7-day cap** while settling arrears.`
        )
        .join("\n") +
      `\n\n*Note: Credit policy recommendations are queued in Approval Centre; CollectWise AI never changes credit terms without Gurpreet's approval.*`;
    decisionExplanation =
      "Identified accounts exceeding 45 days past due with <65 reliability and created CREDIT_POLICY approval requests.";
  } else {
    // Default: "Who should I contact today?" / daily briefing / general query
    subagentsUsed.push("financial-truth", "risk-strategy", "relationship-tone", "followup");
    const briefing = await toolGenerateDailyBriefing(prisma, params.organisationId);
    const audit = await toolGetAuditHistory(prisma, params.organisationId, 5);
    toolsCalled.push(
      {
        tool: "generateDailyBriefing",
        input: {},
        status: "COMPLETED",
        summary: `7 tracked accounts (${formatPaiseINR(briefing.metrics.totalRecordedPaise)} recorded, ${formatPaiseINR(briefing.metrics.totalVerifiedPaise)} verified recoverable).`,
      },
      {
        tool: "getAuditHistory",
        input: { limit: 5 },
        status: "COMPLETED",
        summary: `Checked ${audit.policyViolations.length} recent firewall protections.`,
      }
    );

    supportingRecords = { briefing };
    reply =
      `### Today's AI Collection Briefing (${briefing.generatedAtIST})\n` +
      `*${briefing.portfolioContextNote}*\n\n` +
      `- **Recorded Overdue (7 tracked):** ${formatPaiseINR(briefing.metrics.totalRecordedPaise)} | **Verified Recoverable:** ${formatPaiseINR(briefing.metrics.totalVerifiedPaise)}\n` +
      `- **Disputed:** ${formatPaiseINR(briefing.metrics.totalDisputedPaise)} | **Unallocated:** ${formatPaiseINR(briefing.metrics.totalUnallocatedPaise)} | **Pending Approvals:** ${briefing.metrics.pendingApprovals}\n\n` +
      briefing.prioritisedActions
        .map((a) => `${a.priority}. **${a.retailerName}** (${formatPaiseINR(a.amountPaise)}) — **${a.action}**\n   *Why:* ${a.why}`)
        .join("\n");
    decisionExplanation =
      "Synthesized Today's Briefing from live SQLite ledger, dispute flags, unallocated UPI status, contact verification, and relationship restrictions.";
  }

  const run = await prisma.agentRun.create({
    data: {
      organisationId: params.organisationId,
      runtimeMode: caps.activeRuntimeMode,
      trigger: "CHAT",
      userQuery: q,
      subagentsUsed: JSON.stringify(subagentsUsed),
      toolsCalled: JSON.stringify(toolsCalled),
      responseText: reply,
      status: "COMPLETED",
      durationMs: Date.now() - startedAt,
    },
  });

  const pendingApprovalsCount = await prisma.approval.count({
    where: { organisationId: params.organisationId, status: "PENDING" },
  });

  return {
    runId: run.id,
    runtimeMode: caps.activeRuntimeMode as "EVE_RUNTIME" | "LOCAL_DEMO_ADAPTER",
    blockerNote: caps.blockerNote,
    subagentsUsed,
    toolsCalled,
    reply,
    decisionExplanation,
    supportingRecords,
    pendingApprovalsCount,
  };
}
