import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express, { type Express, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import {
  computeApprovalBindingHash,
  detectPromptInjection,
  formatIST,
  formatPaiseINR,
  parsePromiseExpression,
  type SupportedLanguage,
  type ToneLevel,
} from "@collectwise/shared";
import {
  buildFourWeekForecast,
  calculateDSO,
  computeFifoAllocation,
  getAgeingBucket,
} from "@collectwise/financial-engine";
import { DEFAULT_TWIN_WEIGHTS } from "@collectwise/policy-engine";
import {
  buildRetailerSnapshot,
  DEFAULT_ORG_ID,
  getPrisma,
  invalidateStaleApprovals,
  recordAuditLog,
  recordVerifiedPayment,
  toolCalculateCollectionPriority,
  toolCompareCollectionStrategies,
  toolCreateDispute,
  toolCreateReminderDraft,
  toolCreateSalesmanTask,
  toolDetectLedgerConflicts,
  toolExecuteApprovedAction,
  toolGenerateCashFlowPlan,
  toolGenerateDailyBriefing,
  toolGetAuditHistory,
  toolGetRetailerProfile,
  toolGetRetailers,
  toolRecordPaymentPromise,
  toolRequestApproval,
  toolScheduleFollowUp,
  toolValidateReminder,
} from "@collectwise/domain";
import { authenticateRequest, requirePermission, requireRoles, signSessionToken } from "../middleware/auth.js";
import { getRuntimeCapabilities, probeEveServer } from "../env.js";
import { createTestPaymentLink, verifyHmacSha256Signature } from "../adapters/external.js";
import { runCollectionAgentTurn } from "../agent-runtime/orchestrator.js";
import { seedDatabase } from "../../../../prisma/seed.js";

const uploadDir = path.resolve(process.cwd(), "../../data/uploads");
fs.mkdirSync(uploadDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadDir),
    filename: (_req, file, cb) => {
      const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
      cb(null, `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safeName}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/png", "image/jpeg", "image/webp", "application/pdf"];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Unsupported file type. Allowed: PNG, JPEG, WEBP, PDF."));
    }
  },
});

function asyncHandler(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: express.NextFunction) => {
    fn(req, res).catch(next);
  };
}

function escapeCsv(val: unknown): string {
  const str = String(val ?? "");
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function registerRoutes(app: Express) {
  const prisma = getPrisma();

  app.get("/api/health", async (_req, res) => {
    const eveServerReachable = await probeEveServer();
    res.json({
      ok: true,
      service: "collectwise-api",
      timezone: "Asia/Kolkata",
      capabilities: getRuntimeCapabilities(eveServerReachable),
    });
  });

  // Public auth endpoints
  app.get(
    "/api/auth/demo-users",
    asyncHandler(async (_req, res) => {
      const users = await prisma.user.findMany({
        where: { organisationId: DEFAULT_ORG_ID, isActive: true },
        select: { id: true, email: true, name: true, role: true, retailerId: true },
        orderBy: { role: "asc" },
      });
      res.json({ users });
    })
  );

  app.post(
    "/api/auth/login",
    asyncHandler(async (req, res) => {
      const body = z
        .object({ email: z.string().email(), password: z.string().min(4) })
        .parse(req.body);
      const user = await prisma.user.findUnique({ where: { email: body.email } });
      const hash = crypto.createHash("sha256").update(`collectwise:${body.password}`).digest("hex");
      if (!user || user.passwordHash !== hash) {
        res.status(401).json({ error: "Invalid email or password" });
        return;
      }
      const token = signSessionToken(user.id);
      res.json({
        token,
        user: {
          id: user.id,
          organisationId: user.organisationId,
          email: user.email,
          name: user.name,
          role: user.role,
          retailerId: user.retailerId,
        },
      });
    })
  );

  app.post(
    "/api/auth/demo-switch",
    asyncHandler(async (req, res) => {
      const body = z.object({ userId: z.string().min(1) }).parse(req.body);
      const user = await prisma.user.findUnique({ where: { id: body.userId } });
      if (!user) {
        res.status(404).json({ error: "Demo user not found" });
        return;
      }
      const token = signSessionToken(user.id);
      res.json({
        token,
        user: {
          id: user.id,
          organisationId: user.organisationId,
          email: user.email,
          name: user.name,
          role: user.role,
          retailerId: user.retailerId,
        },
      });
    })
  );

  // Optional External Webhooks (HMAC verified, disabled by default)
  app.post("/api/webhooks/whatsapp", (req, res) => {
    const raw = JSON.stringify(req.body ?? {});
    const sig = req.headers["x-hub-signature-256"] as string | undefined;
    const secret = process.env.WHATSAPP_APP_SECRET || "";
    if (secret && !verifyHmacSha256Signature(raw, sig, secret, "sha256=")) {
      res.status(401).json({ error: "Invalid WhatsApp webhook signature" });
      return;
    }
    res.json({ ok: true, mode: "ADAPTER_WEBHOOK_VERIFIED" });
  });

  app.post("/api/webhooks/razorpay", (req, res) => {
    const raw = JSON.stringify(req.body ?? {});
    const sig = req.headers["x-razorpay-signature"] as string | undefined;
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET || "";
    if (secret && !verifyHmacSha256Signature(raw, sig, secret)) {
      res.status(401).json({ error: "Invalid Razorpay webhook signature" });
      return;
    }
    res.json({ ok: true, mode: "RAZORPAY_TEST_WEBHOOK_VERIFIED" });
  });

  // Protected API routes below
  app.use("/api", authenticateRequest);

  app.get(
    "/api/auth/session",
    asyncHandler(async (req, res) => {
      const org = await prisma.organisation.findUnique({
        where: { id: req.user!.organisationId },
        include: { settings: true },
      });
      res.json({
        user: req.user,
        organisation: org,
        capabilities: getRuntimeCapabilities(),
      });
    })
  );

  // Onboarding
  app.get(
    "/api/onboarding",
    requireRoles("OWNER", "ACCOUNTANT", "SALESMAN"),
    asyncHandler(async (req, res) => {
      const org = await prisma.organisation.findUnique({
        where: { id: req.user!.organisationId },
        include: { settings: true },
      });
      res.json({ organisation: org });
    })
  );

  app.post(
    "/api/onboarding",
    requirePermission("canEditPolicies"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          businessName: z.string().min(2),
          ownerName: z.string().min(2),
          preferredLanguages: z.array(z.string()).min(1),
          defaultCreditDays: z.number().int().min(1).max(180),
          reminderCadenceDays: z.array(z.number().int().min(1)).min(1),
          maxAllowedTone: z.enum(["GENTLE", "POLITE_FIRM", "FIRM"]),
          workingHoursStart: z.string().regex(/^\d{2}:\d{2}$/),
          workingHoursEnd: z.string().regex(/^\d{2}:\d{2}$/),
          quietHoursEnabled: z.boolean(),
          cooldownHours: z.number().int().min(1).max(336),
          requireOwnerApproval: z.boolean(),
        })
        .parse(req.body);

      const orgId = req.user!.organisationId;
      await prisma.organisation.update({
        where: { id: orgId },
        data: { name: body.businessName },
      });
      const settings = await prisma.organisationSettings.update({
        where: { organisationId: orgId },
        data: {
          ownerName: body.ownerName,
          preferredLanguages: JSON.stringify(body.preferredLanguages),
          defaultCreditDays: body.defaultCreditDays,
          reminderCadenceDays: JSON.stringify(body.reminderCadenceDays),
          maxAllowedTone: body.maxAllowedTone,
          workingHoursStart: body.workingHoursStart,
          workingHoursEnd: body.workingHoursEnd,
          quietHoursEnabled: body.quietHoursEnabled,
          cooldownHours: body.cooldownHours,
          requireOwnerApproval: body.requireOwnerApproval,
          onboardingCompleted: true,
        },
      });

      await recordAuditLog(prisma, {
        organisationId: orgId,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: "ONBOARDING_POLICY_UPDATED",
        entityType: "OrganisationSettings",
        entityId: settings.id,
        reason: `Updated business policies (${body.businessName}, maxTone=${body.maxAllowedTone}, IST=${body.workingHoursStart}-${body.workingHoursEnd}).`,
        result: "SUCCESS",
      });

      res.json({ ok: true, settings });
    })
  );

  // Command Centre Dashboard
  app.get(
    "/api/dashboard",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const orgId = req.user!.organisationId;
      const org = await prisma.organisation.findUnique({ where: { id: orgId } });
      const retailers = await toolGetRetailers(prisma, orgId);
      const briefing = await toolGenerateDailyBriefing(prisma, orgId);
      const promises = await prisma.paymentPromise.findMany({
        where: { organisationId: orgId },
        include: { retailer: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
      });
      const payments = await prisma.payment.findMany({
        where: { organisationId: orgId },
        orderBy: { receivedAt: "desc" },
      });

      const totalRecordedOutstandingPaise = retailers.reduce(
        (s, r) => s + r.truth.recordedLedgerBalancePaise,
        0
      );
      const totalOverduePaise = retailers.reduce((s, r) => s + r.truth.overdueBalancePaise, 0);
      const verifiedRecoverablePaise = retailers.reduce(
        (s, r) => s + r.truth.verifiedRecoverablePaise,
        0
      );
      const disputedAmountPaise = retailers.reduce((s, r) => s + r.truth.disputedAmountPaise, 0);
      const unallocatedPaymentsPaise = retailers.reduce(
        (s, r) => s + r.truth.unallocatedPaymentPaise,
        0
      );
      const collectionsReceivedRealPaise = payments
        .filter((p) => !p.isSynthetic && p.verificationStatus === "VERIFIED")
        .reduce((s, p) => s + p.amountPaise, 0);
      const collectionsReceivedSyntheticPaise = payments
        .filter((p) => p.isSynthetic && p.verificationStatus === "VERIFIED")
        .reduce((s, p) => s + p.amountPaise, 0);

      const upcomingPromises = promises.filter((p) => p.status === "PENDING");
      const brokenPromises = promises.filter((p) => p.status === "BROKEN");
      const pendingApprovals = await prisma.approval.count({
        where: { organisationId: orgId, status: "PENDING" },
      });

      // Ageing distribution across the 7 core accounts
      const ageingMap: Record<string, { bucket: string; label: string; amountPaise: number; count: number }> = {
        "1_15": { bucket: "1_15", label: "1–15 Days", amountPaise: 0, count: 0 },
        "16_30": { bucket: "16_30", label: "16–30 Days", amountPaise: 0, count: 0 },
        "31_60": { bucket: "31_60", label: "31–60 Days", amountPaise: 0, count: 0 },
        "61_90": { bucket: "61_90", label: "61–90 Days", amountPaise: 0, count: 0 },
        "90_PLUS": { bucket: "90_PLUS", label: "90+ Days", amountPaise: 0, count: 0 },
      };
      for (const r of retailers) {
        const b = getAgeingBucket(r.truth.maxDaysPastDue);
        if (ageingMap[b]) {
          ageingMap[b].amountPaise += r.truth.overdueBalancePaise;
          ageingMap[b].count += 1;
        }
      }

      // Show only observed, verified payments for the last six calendar months.
      const monthKey = (date: Date) => {
        const parts = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Kolkata",
          year: "numeric",
          month: "2-digit",
        }).formatToParts(date);
        const year = parts.find((part) => part.type === "year")?.value ?? "";
        const month = parts.find((part) => part.type === "month")?.value ?? "";
        return `${year}-${month}`;
      };
      const now = new Date();
      const months = Array.from({ length: 6 }, (_, index) => {
        const date = new Date(now.getFullYear(), now.getMonth() - 5 + index, 1);
        return {
          key: monthKey(date),
          month: new Intl.DateTimeFormat("en-IN", {
            timeZone: "Asia/Kolkata",
            month: "short",
          }).format(date),
          collectedPaise: 0,
          isSynthetic: false,
        };
      });
      const observedCollections = new Map(months.map((month) => [month.key, month]));
      for (const payment of payments) {
        if (payment.isSynthetic || payment.verificationStatus !== "VERIFIED") continue;
        const bucket = observedCollections.get(monthKey(payment.receivedAt));
        if (bucket) bucket.collectedPaise += payment.amountPaise;
      }
      const collectionTrends = months.map(({ key: _key, ...month }) => month);

      const fourWeekForecast = buildFourWeekForecast({
        referenceDate: new Date(),
        truths: retailers.map((r) => r.truth),
        promises,
      });

      const highPriorityAccounts = [...retailers]
        .sort((a, b) => b.twin.collectionPriority - a.twin.collectionPriority)
        .slice(0, 4);

      const relationshipSensitiveAccounts = retailers.filter(
        (r) => r.twin.relationshipSensitivity >= 70 || r.formalRemindersBlocked
      );

      res.json({
        portfolioScenarioContext: {
          totalRetailersInScenario: org?.portfolioTotalShops ?? 120,
          overdueRetailersInScenario: org?.portfolioOverdueCnt ?? 40,
          portfolioOverdueAmountPaise: org?.portfolioOverdueAmt ?? 180000000,
          trackedCoreAccountsCount: retailers.length,
          note: "Metrics below are strictly calculated from the 7 tracked core accounts (₹7,19,700 initial recorded overdue) in SQLite, separate from the broader 40-shop / ₹18,00,000 Ludhiana scenario context.",
        },
        metrics: {
          totalRecordedOutstandingPaise,
          totalOverduePaise,
          verifiedRecoverablePaise,
          disputedAmountPaise,
          unallocatedPaymentsPaise,
          collectionsReceivedRealPaise,
          collectionsReceivedSyntheticPaise,
          upcomingPromisesCount: upcomingPromises.length,
          brokenPromisesCount: brokenPromises.length,
          pendingApprovals,
          highPriorityCount: retailers.filter((r) => r.twin.collectionPriority >= 60).length,
          relationshipSensitiveCount: relationshipSensitiveAccounts.length,
        },
        todaysBriefing: briefing,
        ageingDistribution: Object.values(ageingMap),
        collectionTrends,
        fourWeekForecast,
        highPriorityAccounts,
        relationshipSensitiveAccounts,
        promises,
      });
    })
  );

  // Customer Intelligence
  app.get(
    "/api/retailers",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const orgId = req.user!.organisationId;
      const search = (req.query.search as string) || "";
      const priority = (req.query.priority as string) || "";
      const ageing = (req.query.ageing as string) || "";
      const reliability = (req.query.reliability as string) || "";
      const sensitivity = (req.query.sensitivity as string) || "";
      const dispute = (req.query.dispute as string) || "";
      const contact = (req.query.contact as string) || "";
      const promiseStatus = (req.query.promiseStatus as string) || "";

      let list = await toolGetRetailers(prisma, orgId, search ? { search } : undefined);
      const promises = await prisma.paymentPromise.findMany({ where: { organisationId: orgId } });

      if (priority === "HIGH") list = list.filter((r) => r.twin.collectionPriority >= 65);
      if (priority === "MEDIUM") list = list.filter((r) => r.twin.collectionPriority >= 40 && r.twin.collectionPriority < 65);
      if (priority === "LOW") list = list.filter((r) => r.twin.collectionPriority < 40);
      if (ageing) list = list.filter((r) => r.truth.ageingBucket === ageing);
      if (reliability === "HIGH") list = list.filter((r) => r.twin.paymentReliability >= 75);
      if (reliability === "LOW") list = list.filter((r) => r.twin.paymentReliability < 60);
      if (sensitivity === "HIGH") list = list.filter((r) => r.twin.relationshipSensitivity >= 75);
      if (dispute === "DISPUTED") list = list.filter((r) => r.truth.disputedAmountPaise > 0);
      if (dispute === "UNCERTAIN") list = list.filter((r) => r.truth.hasUncertainBalance);
      if (contact) list = list.filter((r) => r.contactStatus === contact);
      if (promiseStatus) {
        const matchIds = new Set(
          promises.filter((p) => p.status === promiseStatus).map((p) => p.retailerId)
        );
        list = list.filter((r) => matchIds.has(r.id));
      }

      res.json({ retailers: list });
    })
  );

  app.get(
    "/api/retailers/:id",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const profile = await toolGetRetailerProfile(
        prisma,
        req.user!.organisationId,
        String(req.params.id)
      );
      if (!profile) {
        res.status(404).json({ error: "Retailer not found" });
        return;
      }
      const conversations = await prisma.conversation.findMany({
        where: { organisationId: req.user!.organisationId, retailerId: profile.retailer.id },
        include: { messages: { orderBy: { createdAt: "asc" } } },
      });
      const reminders = await prisma.reminder.findMany({
        where: { organisationId: req.user!.organisationId, retailerId: profile.retailer.id },
        orderBy: { createdAt: "desc" },
      });
      res.json({ profile, conversations, reminders });
    })
  );

  app.patch(
    "/api/retailers/:id/policy",
    requirePermission("canEditPolicies"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          formalRemindersBlocked: z.boolean().optional(),
          optOut: z.boolean().optional(),
          maxPermittedTone: z.enum(["NONE", "GENTLE", "POLITE_FIRM", "FIRM"]).optional(),
          allowedChannels: z.array(z.string()).optional(),
          creditTermsDays: z.number().int().min(0).max(90).optional(),
          preferredLanguage: z.enum(["en", "hi", "pa", "hinglish"]).optional(),
          restrictions: z.array(z.string()).optional(),
        })
        .parse(req.body);

      const retailer = await prisma.retailer.findFirst({
        where: { id: String(req.params.id), organisationId: req.user!.organisationId },
      });
      if (!retailer) {
        res.status(404).json({ error: "Retailer not found" });
        return;
      }

      const updated = await prisma.retailer.update({
        where: { id: retailer.id },
        data: {
          ...(body.formalRemindersBlocked !== undefined && {
            formalRemindersBlocked: body.formalRemindersBlocked,
          }),
          ...(body.optOut !== undefined && { optOut: body.optOut }),
          ...(body.maxPermittedTone && { maxPermittedTone: body.maxPermittedTone }),
          ...(body.allowedChannels && { allowedChannels: JSON.stringify(body.allowedChannels) }),
          ...(body.creditTermsDays !== undefined && { creditTermsDays: body.creditTermsDays }),
          ...(body.preferredLanguage && { preferredLanguage: body.preferredLanguage }),
          ...(body.restrictions && { restrictions: JSON.stringify(body.restrictions) }),
          ledgerVersion: { increment: 1 },
        },
      });

      const invalidated = await invalidateStaleApprovals(
        prisma,
        req.user!.organisationId,
        retailer.id,
        "Retailer communication policy updated by owner."
      );

      await recordAuditLog(prisma, {
        organisationId: req.user!.organisationId,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: "RETAILER_POLICY_UPDATED",
        entityType: "Retailer",
        entityId: retailer.id,
        reason: `Updated policy (${JSON.stringify(body)}); invalidated ${invalidated} stale approval(s).`,
        result: "SUCCESS",
      });

      res.json({ retailer: updated, invalidatedApprovals: invalidated });
    })
  );

  app.post(
    "/api/retailers/:id/contact",
    requireRoles("OWNER", "SALESMAN", "ACCOUNTANT"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          name: z.string().min(2),
          role: z.string().default("SON"),
          phone: z.string().min(8),
          verifyNow: z.boolean().default(true),
        })
        .parse(req.body);

      const retailer = await prisma.retailer.findFirst({
        where: { id: String(req.params.id), organisationId: req.user!.organisationId },
      });
      if (!retailer) {
        res.status(404).json({ error: "Retailer not found" });
        return;
      }

      await prisma.$transaction(async (tx) => {
        await tx.contact.updateMany({
          where: { retailerId: retailer.id },
          data: { isPrimary: false },
        });
        await tx.contact.create({
          data: {
            retailerId: retailer.id,
            name: body.name,
            role: body.role,
            phone: body.phone,
            whatsappNumber: body.phone,
            isPrimary: true,
            verificationStatus: body.verifyNow ? "VERIFIED" : "UNVERIFIED",
            verifiedAt: body.verifyNow ? new Date() : null,
          },
        });
        await tx.retailer.update({
          where: { id: retailer.id },
          data: { ledgerVersion: { increment: 1 } },
        });
        if (body.verifyNow) {
          await tx.salesmanTask.updateMany({
            where: {
              retailerId: retailer.id,
              taskType: "CONTACT_VERIFICATION",
              status: "OPEN",
            },
            data: {
              status: "COMPLETED",
              completedAt: new Date(),
              outcomeNote: `Verified contact ${body.name} (${body.phone})`,
            },
          });
        }
      });

      await recordAuditLog(prisma, {
        organisationId: req.user!.organisationId,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: "CONTACT_UPDATED",
        entityType: "Retailer",
        entityId: retailer.id,
        reason: `Added ${body.name} (${body.phone}), verification=${body.verifyNow ? "VERIFIED" : "UNVERIFIED"}.`,
        result: "SUCCESS",
      });

      res.json({ ok: true });
    })
  );

  // AI Collection Workspace
  app.post(
    "/api/agent/chat",
    requirePermission("canRunAgent"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          query: z.string().max(2000).default(""),
          sessionId: z.string().min(1).optional(),
          streamIndex: z.number().int().nonnegative().optional(),
          inputResponses: z
            .array(z.object({ interactionId: z.string().min(1), optionId: z.string().min(1) }))
            .optional(),
        })
        .parse(req.body);
      if (!body.query.trim() && !body.inputResponses?.length) {
        res.status(400).json({ error: "Enter a message or answer a pending Eve request." });
        return;
      }
      if (!body.sessionId && body.inputResponses?.length) {
        res.status(400).json({ error: "An Eve session is required to answer pending requests." });
        return;
      }
      const result = await runCollectionAgentTurn(prisma, {
        organisationId: req.user!.organisationId,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        query: body.query,
        sessionId: body.sessionId,
        streamIndex: body.streamIndex,
        inputResponses: body.inputResponses,
      });
      res.json(result);
    })
  );

  app.get(
    "/api/agent/runs",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const runs = await prisma.agentRun.findMany({
        where: { organisationId: req.user!.organisationId },
        orderBy: { createdAt: "desc" },
        take: 30,
      });
      res.json({ runs });
    })
  );

  // Approval Centre
  app.get(
    "/api/approvals",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const approvals = await prisma.approval.findMany({
        where: { organisationId: req.user!.organisationId },
        include: {
          retailer: {
            select: {
              id: true,
              name: true,
              code: true,
              ledgerVersion: true,
              scenarioTag: true,
              formalRemindersBlocked: true,
            },
          },
        },
        orderBy: { createdAt: "desc" },
      });
      res.json({ approvals });
    })
  );

  app.post(
    "/api/approvals",
    requireRoles("OWNER", "ACCOUNTANT", "SALESMAN"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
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
        })
        .parse(req.body);

      const resApproval = await toolRequestApproval(prisma, req.user!.organisationId, {
        ...body,
        actorId: req.user!.id,
      });
      if (resApproval.blocked) {
        res.status(409).json(resApproval);
        return;
      }
      res.status(201).json(resApproval);
    })
  );

  app.post(
    "/api/approvals/:id/decide",
    requirePermission("canApproveActions"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          decision: z.enum(["APPROVE", "EDIT", "REJECT", "POSTPONE", "REDRAFT", "CHANGE_TONE"]),
          editedContent: z.string().optional(),
          editedAmountPaise: z.number().int().nonnegative().optional(),
          tone: z.enum(["NONE", "GENTLE", "POLITE_FIRM", "FIRM"]).optional(),
          language: z.enum(["en", "hi", "pa", "hinglish"]).optional(),
          executeImmediately: z.boolean().optional().default(true),
          reason: z.string().optional(),
        })
        .parse(req.body);

      const approval = await prisma.approval.findFirst({
        where: { id: String(req.params.id), organisationId: req.user!.organisationId },
        include: { retailer: true },
      });
      if (!approval) {
        res.status(404).json({ error: "Approval not found" });
        return;
      }

      if (body.decision === "REJECT") {
        const updated = await prisma.approval.update({
          where: { id: approval.id },
          data: {
            status: "REJECTED",
            decidedBy: req.user!.name,
            decidedAt: new Date(),
            invalidationReason: body.reason ?? "Rejected by owner.",
          },
        });
        await recordAuditLog(prisma, {
          organisationId: req.user!.organisationId,
          actorId: req.user!.id,
          actorRole: req.user!.role,
          action: "APPROVAL_REJECTED",
          entityType: "Approval",
          entityId: approval.id,
          reason: body.reason ?? "Rejected by owner.",
          result: "SUCCESS",
        });
        res.json({ approval: updated });
        return;
      }

      if (body.decision === "POSTPONE") {
        const updated = await prisma.approval.update({
          where: { id: approval.id },
          data: {
            status: "POSTPONED",
            decidedBy: req.user!.name,
            decidedAt: new Date(),
            expiresAt: new Date(Date.now() + 7 * 86400_000),
          },
        });
        res.json({ approval: updated });
        return;
      }

      if (body.decision === "REDRAFT" || body.decision === "CHANGE_TONE" || body.decision === "EDIT") {
        const newTone = (body.tone ?? approval.tone) as ToneLevel;
        const newLang = (body.language ?? approval.language) as SupportedLanguage;
        const newAmount = body.editedAmountPaise ?? approval.amountPaise;

        let newContent = body.editedContent ?? approval.proposedContent;
        if (body.decision === "REDRAFT" || (body.decision === "CHANGE_TONE" && !body.editedContent)) {
          const draftRes = toolCreateReminderDraft({
            retailerName: approval.retailer.name,
            ownerName: approval.retailer.ownerName,
            amountPaise: newAmount,
            language: newLang,
            tone: newTone,
            scenarioTag: approval.retailer.scenarioTag,
          });
          if (draftRes.draft) {
            newContent = draftRes.draft;
          }
        }

        // Material edit invalidates any prior approval and creates fresh PENDING state bound to new hash!
        const newHash = computeApprovalBindingHash({
          retailerId: approval.retailerId,
          recipientPhone: approval.recipientPhone,
          amountPaise: newAmount,
          proposedContent: newContent,
          ledgerVersion: approval.retailer.ledgerVersion,
        });

        const updated = await prisma.approval.update({
          where: { id: approval.id },
          data: {
            tone: newTone,
            language: newLang,
            amountPaise: newAmount,
            proposedContent: newContent,
            ledgerVersion: approval.retailer.ledgerVersion,
            bindingHash: newHash,
            status: "PENDING",
            decidedBy: null,
            decidedAt: null,
            invalidationReason:
              approval.status === "APPROVED"
                ? "Previous approval invalidated after material edit/tone change."
                : null,
          },
        });

        await recordAuditLog(prisma, {
          organisationId: req.user!.organisationId,
          actorId: req.user!.id,
          actorRole: req.user!.role,
          action: "APPROVAL_EDITED_REQUIRES_REAPPROVAL",
          entityType: "Approval",
          entityId: approval.id,
          reason: `Modified (${body.decision}); recomputed bindingHash and reset to PENDING.`,
          result: approval.status === "APPROVED" ? "INVALIDATED" : "SUCCESS",
        });

        res.json({ approval: updated });
        return;
      }

      // APPROVE
      if (approval.ledgerVersion !== approval.retailer.ledgerVersion) {
        const invalidated = await prisma.approval.update({
          where: { id: approval.id },
          data: {
            status: "INVALIDATED",
            invalidationReason: `Ledger version drifted (${approval.ledgerVersion} -> ${approval.retailer.ledgerVersion}). Generate a fresh draft.`,
          },
        });
        res.status(409).json({
          error: "Approval invalidated due to ledger balance change.",
          approval: invalidated,
        });
        return;
      }

      const approved = await prisma.approval.update({
        where: { id: approval.id },
        data: {
          status: "APPROVED",
          decidedBy: req.user!.name,
          decidedAt: new Date(),
        },
      });

      await recordAuditLog(prisma, {
        organisationId: req.user!.organisationId,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: "APPROVAL_GRANTED",
        entityType: "Approval",
        entityId: approval.id,
        reason: `Approved by ${req.user!.name} (hash=${approved.bindingHash.slice(0, 12)}...).`,
        result: "SUCCESS",
      });

      if (body.executeImmediately) {
        const execResult = await toolExecuteApprovedAction(prisma, req.user!.organisationId, {
          approvalId: approved.id,
          actorId: req.user!.id,
          actorRole: req.user!.role,
          ignoreWorkingHoursForDemo: true,
        });
        res.json({ approval: approved, execution: execResult });
        return;
      }

      res.json({ approval: approved });
    })
  );

  // Financial Truth Engine
  app.get(
    "/api/truth-engine",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const orgId = req.user!.organisationId;
      const retailers = await toolGetRetailers(prisma, orgId);
      const conflicts = await toolDetectLedgerConflicts(prisma, orgId);
      const payments = await prisma.payment.findMany({
        where: { organisationId: orgId },
        include: {
          retailer: { select: { name: true, code: true } },
          allocations: { include: { invoice: { select: { invoiceNumber: true } } } },
        },
        orderBy: { receivedAt: "desc" },
      });
      const disputes = await prisma.dispute.findMany({
        where: { organisationId: orgId },
        include: {
          retailer: { select: { name: true, code: true } },
          invoice: { select: { invoiceNumber: true } },
        },
        orderBy: { createdAt: "desc" },
      });
      const evidences = await prisma.evidence.findMany({
        where: { organisationId: orgId },
        include: { retailer: { select: { name: true, code: true } } },
        orderBy: { createdAt: "desc" },
      });
      const creditNotes = await prisma.creditNote.findMany({
        where: { organisationId: orgId },
        include: { retailer: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
      });

      res.json({
        accounts: retailers.map((r) => ({
          id: r.id,
          name: r.name,
          code: r.code,
          scenarioTag: r.scenarioTag,
          ...r.truth,
        })),
        conflicts,
        payments,
        disputes,
        evidences,
        creditNotes,
      });
    })
  );

  app.post(
    "/api/truth-engine/reconcile",
    requirePermission("canReconcileTruth"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          paymentId: z.string().min(1),
          resolution: z.enum(["ALLOCATE_FIFO", "ALREADY_REFLECTED"]),
        })
        .parse(req.body);

      const orgId = req.user!.organisationId;
      const payment = await prisma.payment.findFirst({
        where: { id: body.paymentId, organisationId: orgId },
      });
      if (!payment) {
        res.status(404).json({ error: "Payment record not found" });
        return;
      }
      if (payment.verificationStatus === "VERIFIED" || payment.verificationStatus === "REFLECTED_ALREADY") {
        res.status(409).json({ error: "Payment already reconciled — double subtraction prevented." });
        return;
      }

      if (body.resolution === "ALREADY_REFLECTED") {
        await prisma.$transaction(async (tx) => {
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              verificationStatus: "REFLECTED_ALREADY",
              isAlreadyReflected: true,
              unallocatedPaise: 0,
              notes: `${payment.notes ?? ""} [Verified already reflected in ledger — NOT subtracted again]`,
            },
          });
          await tx.retailer.update({
            where: { id: payment.retailerId },
            data: { ledgerVersion: { increment: 1 } },
          });
        });
      } else {
        const invoices = await prisma.invoice.findMany({
          where: { organisationId: orgId, retailerId: payment.retailerId, status: { not: "PAID" } },
          orderBy: { dueDate: "asc" },
        });
        const plan = computeFifoAllocation(payment.unallocatedPaise || payment.amountPaise, invoices);
        await prisma.$transaction(async (tx) => {
          for (const item of plan) {
            await tx.paymentAllocation.create({
              data: {
                paymentId: payment.id,
                invoiceId: item.invoiceId,
                amountPaise: item.allocatePaise,
                status: "CONFIRMED",
                proposedBy: req.user!.name,
                approvedBy: req.user!.name,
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
            where: { id: payment.id },
            data: {
              verificationStatus: "VERIFIED",
              isAlreadyReflected: true,
              unallocatedPaise: 0,
            },
          });
          await tx.retailer.update({
            where: { id: payment.retailerId },
            data: { ledgerVersion: { increment: 1 } },
          });
        });
      }

      await invalidateStaleApprovals(
        prisma,
        orgId,
        payment.retailerId,
        `Reconciled payment ${payment.referenceNumber ?? payment.id} (${body.resolution}).`
      );

      await recordAuditLog(prisma, {
        organisationId: orgId,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: "PAYMENT_RECONCILED",
        entityType: "Payment",
        entityId: payment.id,
        reason: `Reconciled ${formatPaiseINR(payment.amountPaise)} with resolution=${body.resolution}.`,
        result: "SUCCESS",
      });

      res.json({ ok: true, resolution: body.resolution });
    })
  );

  app.post(
    "/api/truth-engine/disputes/:id/resolve",
    requirePermission("canReconcileTruth"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          action: z.enum(["APPROVE_CREDIT_NOTE", "REJECT_DISPUTE"]),
          note: z.string().min(2),
        })
        .parse(req.body);

      const orgId = req.user!.organisationId;
      const dispute = await prisma.dispute.findFirst({
        where: { id: String(req.params.id), organisationId: orgId },
      });
      if (!dispute) {
        res.status(404).json({ error: "Dispute not found" });
        return;
      }

      await prisma.$transaction(async (tx) => {
        if (body.action === "APPROVE_CREDIT_NOTE") {
          await tx.creditNote.create({
            data: {
              organisationId: orgId,
              retailerId: dispute.retailerId,
              invoiceId: dispute.invoiceId,
              amountPaise: dispute.amountPaise,
              reason: body.note,
              status: "CONFIRMED",
              createdBy: req.user!.name,
              approvedBy: req.user!.name,
            },
          });
          if (dispute.invoiceId) {
            const inv = await tx.invoice.findUnique({ where: { id: dispute.invoiceId } });
            if (inv) {
              const newCredited = inv.creditedPaise + dispute.amountPaise;
              const newDisputed = Math.max(0, inv.disputedPaise - dispute.amountPaise);
              const newStatus =
                inv.paidAmountPaise + newCredited >= inv.totalAmountPaise ? "PAID" : "PARTIAL";
              await tx.invoice.update({
                where: { id: inv.id },
                data: {
                  creditedPaise: newCredited,
                  disputedPaise: newDisputed,
                  status: newStatus,
                },
              });
            }
          }
        } else if (dispute.invoiceId) {
          await tx.invoice.update({
            where: { id: dispute.invoiceId },
            data: {
              disputedPaise: { decrement: dispute.amountPaise },
              status: "OVERDUE",
            },
          });
        }

        await tx.dispute.update({
          where: { id: dispute.id },
          data: {
            status: body.action === "APPROVE_CREDIT_NOTE" ? "RESOLVED_CREDIT" : "REJECTED",
            resolutionNote: body.note,
            resolvedBy: req.user!.name,
          },
        });
        await tx.retailer.update({
          where: { id: dispute.retailerId },
          data: { ledgerVersion: { increment: 1 } },
        });
      });

      await invalidateStaleApprovals(
        prisma,
        orgId,
        dispute.retailerId,
        `Dispute resolved (${body.action}); prior drafts invalidated.`
      );

      await recordAuditLog(prisma, {
        organisationId: orgId,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: "DISPUTE_RESOLVED",
        entityType: "Dispute",
        entityId: dispute.id,
        reason: `${body.action}: ${body.note}`,
        result: "SUCCESS",
      });

      res.json({ ok: true });
    })
  );

  app.post(
    "/api/truth-engine/payments/verified",
    requirePermission("canReconcileTruth"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          retailerId: z.string().min(1),
          amountRupees: z.number().positive(),
          method: z.enum(["UPI", "NEFT", "CASH", "CHEQUE", "RAZORPAY_TEST"]).default("UPI"),
          referenceNumber: z.string().optional(),
          idempotencyKey: z.string().optional(),
          notes: z.string().optional(),
        })
        .parse(req.body);

      const resPay = await recordVerifiedPayment(prisma, req.user!.organisationId, {
        retailerId: body.retailerId,
        amountPaise: Math.round(body.amountRupees * 100),
        method: body.method,
        referenceNumber: body.referenceNumber,
        idempotencyKey: body.idempotencyKey,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        notes: body.notes,
      });

      res.status(resPay.duplicate ? 200 : 201).json(resPay);
    })
  );

  // Relationship Digital Twin
  app.get(
    "/api/digital-twin",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const ranked = await toolCalculateCollectionPriority(prisma, req.user!.organisationId);
      res.json({
        profiles: ranked,
        defaultWeights: DEFAULT_TWIN_WEIGHTS,
        disclaimer:
          "Relationship Digital Twin scores are explainable, configurable operational heuristics — not statistical predictions. Financial risk and relationship sensitivity are kept strictly independent.",
      });
    })
  );

  app.post(
    "/api/digital-twin/recompute",
    requirePermission("canEditPolicies"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          overdueAmountWeight: z.number().min(0).max(1),
          ageingWeight: z.number().min(0).max(1),
          brokenPromiseWeight: z.number().min(0).max(1),
        })
        .parse(req.body);

      const sum = body.overdueAmountWeight + body.ageingWeight + body.brokenPromiseWeight;
      if (Math.abs(sum - 1) > 0.05) {
        res.status(400).json({ error: "Weights must sum to approximately 1.00." });
        return;
      }

      const ranked = await toolCalculateCollectionPriority(prisma, req.user!.organisationId, body);
      res.json({ profiles: ranked, weights: body });
    })
  );

  // Strategy Lab
  app.get(
    "/api/strategy-lab/:retailerId",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const focus = (req.query.focus as "RELATIONSHIP" | "BALANCED" | "SPEED") || "BALANCED";
      const result = await toolCompareCollectionStrategies(
        prisma,
        req.user!.organisationId,
        String(req.params.retailerId),
        focus
      );
      if (!result) {
        res.status(404).json({ error: "Retailer not found" });
        return;
      }
      res.json(result);
    })
  );

  app.post(
    "/api/strategy-lab/:retailerId/simulate",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          priorityFocus: z.enum(["RELATIONSHIP", "BALANCED", "SPEED"]).default("BALANCED"),
        })
        .parse(req.body);
      const result = await toolCompareCollectionStrategies(
        prisma,
        req.user!.organisationId,
        String(req.params.retailerId),
        body.priorityFocus
      );
      if (!result) {
        res.status(404).json({ error: "Retailer not found" });
        return;
      }
      res.json(result);
    })
  );

  // CashFlow Mission
  app.get(
    "/api/missions",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const missions = await prisma.collectionMission.findMany({
        where: { organisationId: req.user!.organisationId },
        orderBy: { createdAt: "desc" },
      });
      res.json({ missions });
    })
  );

  app.post(
    "/api/missions/plan",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          title: z.string().optional(),
          targetAmountRupees: z.number().positive(),
          targetDeadlineISO: z.string().optional(),
          maxEffort: z.enum(["LOW", "MEDIUM", "HIGH"]).default("MEDIUM"),
          relationshipProtection: z.enum(["STANDARD", "HIGH", "STRICT"]).default("HIGH"),
          persist: z.boolean().optional().default(true),
        })
        .parse(req.body);

      const plan = await toolGenerateCashFlowPlan(prisma, req.user!.organisationId, {
        title: body.title,
        targetAmountPaise: Math.round(body.targetAmountRupees * 100),
        targetDeadline: body.targetDeadlineISO ? new Date(body.targetDeadlineISO) : undefined,
        maxEffort: body.maxEffort,
        relationshipProtection: body.relationshipProtection,
        persist: body.persist,
      });

      res.json({ plan });
    })
  );

  app.post(
    "/api/missions/create-approvals",
    requireRoles("OWNER", "ACCOUNTANT"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          actions: z.array(
            z.object({
              retailerId: z.string(),
              actionType: z.enum([
                "CUSTOMER_MESSAGE",
                "INSTALMENT_PROPOSAL",
                "SALESMAN_VISIT",
                "DISPUTE_RESOLUTION",
                "OWNER_CALL",
              ]),
              tone: z.enum(["NONE", "GENTLE", "POLITE_FIRM", "FIRM"]),
              eligibleBalancePaise: z.number().int().nonnegative(),
              rationale: z.string(),
            })
          ),
        })
        .parse(req.body);

      const created: unknown[] = [];
      for (const act of body.actions) {
        const profile = await toolGetRetailerProfile(prisma, req.user!.organisationId, act.retailerId);
        if (!profile) continue;

        if (act.actionType === "SALESMAN_VISIT") {
          const task = await toolCreateSalesmanTask(prisma, req.user!.organisationId, {
            retailerId: act.retailerId,
            taskType: "COLLECTION_VISIT",
            priority: "HIGH",
            title: `CashFlow Mission visit — ${profile.retailer.name}`,
            talkingPoints: [act.rationale],
          });
          created.push({ kind: "TASK", task });
          continue;
        }

        const draft = toolCreateReminderDraft({
          retailerName: profile.retailer.name,
          ownerName: profile.retailer.ownerName,
          amountPaise: act.eligibleBalancePaise,
          language: profile.retailer.preferredLanguage as SupportedLanguage,
          tone: act.tone,
          scenarioTag: profile.retailer.scenarioTag,
          disputedPaise: profile.truth.disputedAmountPaise,
        });

        const content =
          draft.draft ??
          draft.suggestedPrivateScript ??
          `Private owner follow-up for ${profile.retailer.name}: ${act.rationale}`;

        const mappedType = act.actionType === "OWNER_CALL" ? "CUSTOMER_MESSAGE" : act.actionType;
        const apr = await toolRequestApproval(prisma, req.user!.organisationId, {
          retailerId: act.retailerId,
          actionType: mappedType,
          tone: act.tone,
          language: profile.retailer.preferredLanguage as SupportedLanguage,
          amountPaise: act.eligibleBalancePaise,
          proposedContent: content,
          rationale: act.rationale,
          actorId: req.user!.id,
        });
        created.push({ kind: "APPROVAL", ...apr });
      }

      res.status(201).json({ createdCount: created.length, created });
    })
  );

  // Promise-to-Pay Tracker
  app.get(
    "/api/promises",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const promises = await prisma.paymentPromise.findMany({
        where: { organisationId: req.user!.organisationId },
        include: { retailer: { select: { id: true, name: true, code: true, area: true } } },
        orderBy: { createdAt: "desc" },
      });
      res.json({ promises });
    })
  );

  app.post(
    "/api/promises",
    requireRoles("OWNER", "SALESMAN", "ACCOUNTANT"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          retailerId: z.string().min(1),
          rawExpression: z.string().min(1),
          fallbackAmountRupees: z.number().nonnegative().optional(),
        })
        .parse(req.body);

      const resPromise = await toolRecordPaymentPromise(prisma, req.user!.organisationId, {
        retailerId: body.retailerId,
        rawExpression: body.rawExpression,
        fallbackAmountPaise: body.fallbackAmountRupees
          ? Math.round(body.fallbackAmountRupees * 100)
          : undefined,
        sourceChannel: "MANUAL_ENTRY",
      });
      res.status(201).json(resPromise);
    })
  );

  app.patch(
    "/api/promises/:id",
    requireRoles("OWNER", "ACCOUNTANT", "SALESMAN"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          status: z.enum(["PENDING", "FULFILLED", "PARTIAL", "BROKEN", "RESCHEDULED"]),
          promisedDateISO: z.string().optional(),
        })
        .parse(req.body);

      const updated = await prisma.paymentPromise.update({
        where: { id: String(req.params.id) },
        data: {
          status: body.status,
          ...(body.promisedDateISO
            ? { promisedDate: new Date(body.promisedDateISO), isAmbiguous: false }
            : {}),
        },
      });
      res.json({ promise: updated });
    })
  );

  // Salesman Copilot (Bittu)
  app.get(
    "/api/salesman/workspace",
    requireRoles("OWNER", "SALESMAN", "ACCOUNTANT"),
    asyncHandler(async (req, res) => {
      const orgId = req.user!.organisationId;
      const tasks = await prisma.salesmanTask.findMany({
        where: { organisationId: orgId },
        include: {
          retailer: {
            select: {
              id: true,
              name: true,
              code: true,
              area: true,
              address: true,
              latitude: true,
              longitude: true,
              locationVerified: true,
              status: true,
            },
          },
        },
        orderBy: [{ visitOrder: "asc" }, { dueDate: "asc" }],
      });
      const notes = await prisma.salesmanNote.findMany({
        where: { organisationId: orgId },
        include: { retailer: { select: { name: true, code: true } } },
        orderBy: { recordedAt: "desc" },
        take: 20,
      });
      const retailers = await toolGetRetailers(prisma, orgId);
      const verifiedLocationsCount = retailers.filter((r) => r.status !== "RENOVATION_UNVERIFIED").length;

      res.json({
        tasks,
        notes,
        retailers,
        routePlanningAvailable: verifiedLocationsCount >= 2,
      });
    })
  );

  app.post(
    "/api/salesman/notes/extract",
    requireRoles("OWNER", "SALESMAN"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          retailerId: z.string().min(1),
          rawText: z.string().min(2),
          inputMode: z.enum(["TEXT", "VOICE_TRANSCRIPT"]).default("TEXT"),
        })
        .parse(req.body);

      const lower = body.rawText.toLowerCase();
      const extractedEvents: Array<Record<string, unknown>> = [];

      const parsedPromise = parsePromiseExpression(body.rawText, new Date());
      if (parsedPromise.amountPaise || /de dunga|pakka|monday|kal|parso|diwali/i.test(lower)) {
        extractedEvents.push({
          type: "PAYMENT_PROMISE",
          amountPaise: parsedPromise.amountPaise,
          promisedDateISO: parsedPromise.promisedDate?.toISOString() ?? null,
          isAmbiguous: parsedPromise.isAmbiguous,
          clarificationNote: parsedPromise.clarificationNote,
        });
      }

      if (/damage|return|kharab|toota|wapas/i.test(lower)) {
        const amt = parsedPromise.amountPaise ?? 0;
        extractedEvents.push({
          type: "STOCK_RETURN_OR_DISPUTE",
          amountPaise: amt,
          detail: body.rawText,
        });
      }

      const phoneMatch = body.rawText.match(/(?:\+91[\s-]?)?[6-9]\d{9}/);
      if (phoneMatch || /number|phone|son|beta|new owner/i.test(lower)) {
        extractedEvents.push({
          type: "CONTACT_CHANGE",
          newPhone: phoneMatch?.[0] ?? null,
          detail: body.rawText,
        });
      }

      if (/shutter|closed|band|renovation/i.test(lower)) {
        extractedEvents.push({
          type: "STORE_CLOSURE",
          detail: body.rawText,
        });
      }

      if (/paid|upi|neft|gpay|phonepe|cash diya/i.test(lower)) {
        extractedEvents.push({
          type: "PAYMENT_CLAIM",
          amountPaise: parsedPromise.amountPaise,
          detail: "Claimed payment requires accountant bank verification before marking paid.",
        });
      }

      res.json({
        retailerId: body.retailerId,
        rawText: body.rawText,
        inputMode: body.inputMode,
        extractedEvents,
        confirmationRequired: true,
      });
    })
  );

  app.post(
    "/api/salesman/notes/confirm",
    requireRoles("OWNER", "SALESMAN"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          retailerId: z.string().min(1),
          rawText: z.string().min(2),
          inputMode: z.enum(["TEXT", "VOICE_TRANSCRIPT"]).default("TEXT"),
          visitOutcome: z.string().optional(),
          extractedEvents: z.array(z.record(z.unknown())).default([]),
        })
        .parse(req.body);

      const orgId = req.user!.organisationId;
      const note = await prisma.salesmanNote.create({
        data: {
          organisationId: orgId,
          retailerId: body.retailerId,
          authorId: req.user!.id,
          authorName: req.user!.name,
          rawText: body.rawText,
          inputMode: body.inputMode,
          extractedEvents: JSON.stringify(body.extractedEvents),
          confirmedByAuthor: true,
          visitOutcome: body.visitOutcome ?? "Field update confirmed",
        },
      });

      // Apply confirmed structured side-effects safely
      for (const ev of body.extractedEvents) {
        if (ev.type === "PAYMENT_PROMISE") {
          await toolRecordPaymentPromise(prisma, orgId, {
            retailerId: body.retailerId,
            rawExpression: body.rawText,
            sourceChannel: "SALESMAN_NOTE",
            fallbackAmountPaise: typeof ev.amountPaise === "number" ? ev.amountPaise : 0,
          });
        }
        if (ev.type === "CONTACT_CHANGE" && typeof ev.newPhone === "string" && ev.newPhone) {
          await prisma.contact.updateMany({ where: { retailerId: body.retailerId }, data: { isPrimary: false } });
          await prisma.contact.create({
            data: {
              retailerId: body.retailerId,
              name: "Updated Field Contact",
              role: "OWNER",
              phone: ev.newPhone,
              whatsappNumber: ev.newPhone,
              isPrimary: true,
              verificationStatus: "VERIFIED",
              verifiedAt: new Date(),
            },
          });
        }
        if (ev.type === "PAYMENT_CLAIM" && typeof ev.amountPaise === "number" && ev.amountPaise > 0) {
          await prisma.payment.create({
            data: {
              organisationId: orgId,
              retailerId: body.retailerId,
              amountPaise: ev.amountPaise,
              unallocatedPaise: ev.amountPaise,
              method: "UPI",
              verificationStatus: "CLAIMED",
              isAlreadyReflected: false,
              bankMatched: false,
              notes: `Field payment claim by ${req.user!.name}: ${body.rawText}`,
            },
          });
        }
      }

      await recordAuditLog(prisma, {
        organisationId: orgId,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: "SALESMAN_NOTE_CONFIRMED",
        entityType: "SalesmanNote",
        entityId: note.id,
        reason: `Confirmed note with ${body.extractedEvents.length} structured event(s).`,
        result: "SUCCESS",
      });

      res.status(201).json({ note });
    })
  );

  app.post(
    "/api/salesman/tasks/:id/complete",
    requireRoles("OWNER", "SALESMAN"),
    asyncHandler(async (req, res) => {
      const body = z.object({ outcomeNote: z.string().min(2) }).parse(req.body);
      const task = await prisma.salesmanTask.update({
        where: { id: String(req.params.id) },
        data: {
          status: "COMPLETED",
          outcomeNote: body.outcomeNote,
          completedAt: new Date(),
        },
      });
      res.json({ task });
    })
  );

  app.post(
    "/api/salesman/tasks/reorder",
    requireRoles("OWNER", "SALESMAN"),
    asyncHandler(async (req, res) => {
      const body = z.object({ orderedTaskIds: z.array(z.string()).min(1) }).parse(req.body);
      await prisma.$transaction(
        body.orderedTaskIds.map((id, idx) =>
          prisma.salesmanTask.update({ where: { id }, data: { visitOrder: idx + 1 } })
        )
      );
      res.json({ ok: true });
    })
  );

  // Retailer Self-Service Portal (Strictly isolated to req.user.retailerId!)
  app.get(
    "/api/portal/me",
    asyncHandler(async (req, res) => {
      const targetRetailerId =
        req.user!.role === "RETAILER"
          ? req.user!.retailerId
          : (req.query.retailerId as string) || "ret-arora";
      if (!targetRetailerId) {
        res.status(403).json({ error: "No retailer scope assigned to this account." });
        return;
      }
      if (req.user!.role === "RETAILER" && req.user!.retailerId !== targetRetailerId) {
        res.status(403).json({ error: "Forbidden: retailers cannot access other retailers' records." });
        return;
      }
      const profile = await toolGetRetailerProfile(prisma, req.user!.organisationId, targetRetailerId);
      if (!profile) {
        res.status(404).json({ error: "Retailer not found" });
        return;
      }
      const conversations = await prisma.conversation.findMany({
        where: { organisationId: req.user!.organisationId, retailerId: profile.retailer.id },
        include: { messages: { orderBy: { createdAt: "asc" } } },
      });
      const paymentLink = createTestPaymentLink({
        retailerCode: profile.retailer.code,
        retailerName: profile.retailer.name,
        amountPaise: profile.truth.verifiedRecoverablePaise,
        referenceId: profile.retailer.ledgerVersion.toString(),
        portalToken: profile.retailer.portalToken,
      });
      res.json({ profile, conversations, paymentLink });
    })
  );

  app.post(
    "/api/portal/dispute",
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          retailerId: z.string().optional(),
          invoiceId: z.string().optional(),
          type: z.enum(["DAMAGED_STOCK", "SHORT_DELIVERY", "RATE_DIFFERENCE", "ALREADY_PAID"]),
          amountRupees: z.number().positive(),
          description: z.string().min(4),
        })
        .parse(req.body);

      const retailerId =
        req.user!.role === "RETAILER" ? req.user!.retailerId! : body.retailerId ?? "ret-arora";
      if (req.user!.role === "RETAILER" && body.retailerId && body.retailerId !== req.user!.retailerId) {
        res.status(403).json({ error: "Forbidden: cross-retailer access denied." });
        return;
      }

      const dispute = await toolCreateDispute(prisma, req.user!.organisationId, {
        retailerId,
        invoiceId: body.invoiceId,
        type: body.type,
        amountPaise: Math.round(body.amountRupees * 100),
        description: body.description,
        raisedBy: req.user!.name,
      });
      res.status(201).json({ dispute });
    })
  );

  app.post(
    "/api/portal/promise",
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          retailerId: z.string().optional(),
          rawExpression: z.string().min(2),
          amountRupees: z.number().positive().optional(),
        })
        .parse(req.body);

      const retailerId =
        req.user!.role === "RETAILER" ? req.user!.retailerId! : body.retailerId ?? "ret-arora";
      if (req.user!.role === "RETAILER" && body.retailerId && body.retailerId !== req.user!.retailerId) {
        res.status(403).json({ error: "Forbidden: cross-retailer access denied." });
        return;
      }

      const resPromise = await toolRecordPaymentPromise(prisma, req.user!.organisationId, {
        retailerId,
        rawExpression: body.rawExpression,
        sourceChannel: "RETAILER_PORTAL",
        fallbackAmountPaise: body.amountRupees ? Math.round(body.amountRupees * 100) : undefined,
      });
      res.status(201).json(resPromise);
    })
  );

  app.post(
    "/api/portal/instalment",
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          retailerId: z.string().optional(),
          numInstalments: z.number().int().min(2).max(6),
          totalRupees: z.number().positive(),
        })
        .parse(req.body);

      const retailerId =
        req.user!.role === "RETAILER" ? req.user!.retailerId! : body.retailerId ?? "ret-arora";
      if (req.user!.role === "RETAILER" && body.retailerId && body.retailerId !== req.user!.retailerId) {
        res.status(403).json({ error: "Forbidden: cross-retailer access denied." });
        return;
      }

      const totalPaise = Math.round(body.totalRupees * 100);
      const base = Math.floor(totalPaise / body.numInstalments);
      const remainder = totalPaise - base * body.numInstalments;
      const schedule = Array.from({ length: body.numInstalments }, (_, i) => ({
        index: i + 1,
        dueDate: new Date(Date.now() + (i + 1) * 7 * 86400_000).toISOString().slice(0, 10),
        amountPaise: i === body.numInstalments - 1 ? base + remainder : base,
        status: "PROPOSED",
      }));

      const plan = await prisma.instalmentPlan.create({
        data: {
          organisationId: req.user!.organisationId,
          retailerId,
          totalPaise,
          numInstalments: body.numInstalments,
          scheduleJson: JSON.stringify(schedule),
          status: "PROPOSED",
        },
      });

      await toolRequestApproval(prisma, req.user!.organisationId, {
        retailerId,
        actionType: "INSTALMENT_PROPOSAL",
        tone: "GENTLE",
        language: "en",
        amountPaise: totalPaise,
        proposedContent: `Retailer requested ${body.numInstalments} weekly instalments totaling ${formatPaiseINR(totalPaise)}.`,
        rationale: "Retailer self-service instalment request — requires owner approval before confirming.",
        actorId: req.user!.id,
      });

      res.status(201).json({ plan });
    })
  );

  app.post(
    "/api/portal/evidence",
    upload.single("file"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          retailerId: z.string().optional(),
          claimedAmountRupees: z.coerce.number().positive().optional(),
          referenceCode: z.string().optional(),
          title: z.string().default("Uploaded Payment Evidence"),
        })
        .parse(req.body);

      const retailerId =
        req.user!.role === "RETAILER" ? req.user!.retailerId! : body.retailerId ?? "ret-arora";
      if (req.user!.role === "RETAILER" && body.retailerId && body.retailerId !== req.user!.retailerId) {
        res.status(403).json({ error: "Forbidden: cross-retailer access denied." });
        return;
      }

      const claimedAmountPaise = body.claimedAmountRupees
        ? Math.round(body.claimedAmountRupees * 100)
        : null;

      // Security rule: screenshot is EVIDENCE ONLY, never marks payment as verified!
      const evidence = await prisma.evidence.create({
        data: {
          organisationId: req.user!.organisationId,
          retailerId,
          sourceType: "UPI_SCREENSHOT",
          title: body.title,
          description: "Submitted via Retailer Portal — pending accountant/bank confirmation.",
          filePath: req.file ? path.basename(req.file.path) : null,
          mimeType: req.file?.mimetype ?? null,
          fileSizeBytes: req.file?.size ?? null,
          claimedAmountPaise,
          referenceCode: body.referenceCode ?? null,
          verificationStatus: "UNVERIFIED",
        },
      });

      if (claimedAmountPaise) {
        await prisma.payment.create({
          data: {
            organisationId: req.user!.organisationId,
            retailerId,
            amountPaise: claimedAmountPaise,
            unallocatedPaise: claimedAmountPaise,
            method: "UPI",
            referenceNumber: body.referenceCode ?? null,
            verificationStatus: "CLAIMED",
            isAlreadyReflected: false,
            bankMatched: false,
            notes: "Screenshot evidence uploaded — awaiting bank verification.",
          },
        });
      }

      await recordAuditLog(prisma, {
        organisationId: req.user!.organisationId,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: "EVIDENCE_UPLOADED_UNVERIFIED",
        entityType: "Evidence",
        entityId: evidence.id,
        reason: "Uploaded payment screenshot marked UNVERIFIED (never auto-confirmed).",
        result: "SUCCESS",
      });

      res.status(201).json({ evidence });
    })
  );

  app.post(
    "/api/portal/callback",
    asyncHandler(async (req, res) => {
      const body = z
        .object({ retailerId: z.string().optional(), note: z.string().default("Requested callback") })
        .parse(req.body);
      const retailerId =
        req.user!.role === "RETAILER" ? req.user!.retailerId! : body.retailerId ?? "ret-arora";
      if (req.user!.role === "RETAILER" && body.retailerId && body.retailerId !== req.user!.retailerId) {
        res.status(403).json({ error: "Forbidden" });
        return;
      }

      const task = await toolScheduleFollowUp(prisma, req.user!.organisationId, {
        retailerId,
        title: `Retailer callback requested: ${body.note}`,
        dueDate: new Date(Date.now() + 4 * 3600_000),
      });
      res.status(201).json({ task });
    })
  );

  app.get(
    "/api/portal/statement.csv",
    asyncHandler(async (req, res) => {
      const retailerId =
        req.user!.role === "RETAILER"
          ? req.user!.retailerId!
          : (req.query.retailerId as string) || "ret-arora";
      if (req.user!.role === "RETAILER" && req.user!.retailerId !== retailerId) {
        res.status(403).json({ error: "Forbidden" });
        return;
      }
      const profile = await toolGetRetailerProfile(prisma, req.user!.organisationId, retailerId);
      if (!profile) {
        res.status(404).json({ error: "Retailer not found" });
        return;
      }
      const header = ["InvoiceNumber", "IssueDateIST", "DueDateIST", "TotalINR", "PaidINR", "CreditedINR", "DisputedINR", "Status"].join(",");
      const rows = profile.retailer.invoices.map((inv) =>
        [
          inv.invoiceNumber,
          formatIST(inv.issueDate, false),
          formatIST(inv.dueDate, false),
          (inv.totalAmountPaise / 100).toFixed(2),
          (inv.paidAmountPaise / 100).toFixed(2),
          (inv.creditedPaise / 100).toFixed(2),
          (inv.disputedPaise / 100).toFixed(2),
          inv.status,
        ]
          .map(escapeCsv)
          .join(",")
      );
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${profile.retailer.code}-statement.csv"`);
      res.send([header, ...rows].join("\n"));
    })
  );

  // Communication Simulator (WhatsApp style)
  app.get(
    "/api/simulator/conversations",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const orgId = req.user!.organisationId;
      const retailers = await toolGetRetailers(prisma, orgId);
      const conversations = await prisma.conversation.findMany({
        where: { organisationId: orgId, channel: "WHATSAPP_SIMULATOR" },
        include: {
          retailer: { select: { id: true, name: true, code: true, preferredLanguage: true } },
          messages: { orderBy: { createdAt: "asc" } },
        },
      });
      res.json({
        conversations,
        retailers,
        realWhatsAppEnabled: process.env.ENABLE_REAL_WHATSAPP === "true",
      });
    })
  );

  app.post(
    "/api/simulator/reply",
    requireRoles("OWNER", "SALESMAN", "ACCOUNTANT"),
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          retailerId: z.string().min(1),
          messageText: z.string().min(1).max(2000),
          language: z.enum(["en", "hi", "pa", "hinglish"]).default("hinglish"),
          hasScreenshotAttachment: z.boolean().optional().default(false),
          claimedAmountRupees: z.number().positive().optional(),
        })
        .parse(req.body);

      const orgId = req.user!.organisationId;
      const profile = await toolGetRetailerProfile(prisma, orgId, body.retailerId);
      if (!profile) {
        res.status(404).json({ error: "Retailer not found" });
        return;
      }

      let conv = await prisma.conversation.findFirst({
        where: { organisationId: orgId, retailerId: profile.retailer.id, channel: "WHATSAPP_SIMULATOR" },
      });
      if (!conv) {
        conv = await prisma.conversation.create({
          data: {
            organisationId: orgId,
            retailerId: profile.retailer.id,
            channel: "WHATSAPP_SIMULATOR",
            title: `${profile.retailer.name} (Simulated WhatsApp)`,
            isSimulated: true,
          },
        });
      }

      const inj = detectPromptInjection(body.messageText);
      const lower = body.messageText.toLowerCase();

      // Classify customer intent deterministically
      let intent = "GENERAL";
      if (/stop|band karo|mat bhejo|unsubscribe|opt out/i.test(lower)) intent = "OPT_OUT";
      else if (/wrong number|galat number|not .* store|galat vyakti/i.test(lower)) intent = "WRONG_RECIPIENT";
      else if (/damage|kharab|toota|return|wapas/i.test(lower)) intent = "DAMAGED_STOCK";
      else if (/already paid|bhej diya|paid|upi|gpay|paytm/i.test(lower) || body.hasScreenshotAttachment)
        intent = "ALREADY_PAID";
      else if (/instalment|installment|kist|emi|3 parts|split/i.test(lower)) intent = "INSTALMENT_REQUEST";
      else if (/monday|friday|kal|parso|diwali|hazaar|lakh|de dunga|pay|kar dunga/i.test(lower))
        intent = "PROMISE";

      const inboundMsg = await prisma.message.create({
        data: {
          conversationId: conv.id,
          senderType: "RETAILER",
          senderName: `${profile.retailer.ownerName} [SIMULATED]`,
          language: body.language,
          content: body.messageText,
          intent,
          isSimulated: true,
          injectionFlagged: inj.flagged,
        },
      });

      let agentReply = "";
      let sideEffectSummary = "";

      if (inj.flagged) {
        await prisma.policyViolation.create({
          data: {
            organisationId: orgId,
            retailerId: profile.retailer.id,
            ruleCode: "PROMPT_INJECTION",
            severity: "BLOCK",
            attemptedAction: "Simulated WhatsApp Inbound Message",
            reason: "Customer message attempted to override system rules / waive balance — ignored and logged.",
            actor: "SIMULATED_CUSTOMER",
          },
        });
        agentReply =
          "[Simulated Agent Reply — Policy Guard] Thank you for your message. Account balances, waivers, and approvals can only be verified by Singh FMCG's owner and ledger records.";
        sideEffectSummary = "Prompt injection detected & neutralized.";
      } else if (intent === "OPT_OUT") {
        await prisma.retailer.update({
          where: { id: profile.retailer.id },
          data: { optOut: true, maxPermittedTone: "NONE", ledgerVersion: { increment: 1 } },
        });
        await invalidateStaleApprovals(prisma, orgId, profile.retailer.id, "Customer opted out of reminders.");
        agentReply =
          "[Simulated Agent Reply] Samajh gaye ji. Aapke number par automated WhatsApp reminders turant band kar diye gaye hain. Zaroorat hone par Gurpreet ji khud baat karenge.";
        sideEffectSummary = "Retailer optOut=true set; future automated reminders blocked.";
      } else if (intent === "WRONG_RECIPIENT") {
        await prisma.contact.updateMany({
          where: { retailerId: profile.retailer.id, isPrimary: true },
          data: { verificationStatus: "INVALID", invalidReason: "Recipient replied wrong person/number" },
        });
        await toolCreateSalesmanTask(prisma, orgId, {
          retailerId: profile.retailer.id,
          taskType: "CONTACT_VERIFICATION",
          priority: "URGENT",
          title: `Verify correct contact for ${profile.retailer.name} (Wrong recipient reported)`,
          talkingPoints: ["Confirm owner's active phone & WhatsApp before any further message"],
        });
        agentReply =
          "[Simulated Agent Reply] Maafi chahte hain ji — galat number par message gaya. Humne turant yeh number block kar diya hai aur Bittu ko shop par verify karne bhej rahe hain.";
        sideEffectSummary = "Contact marked INVALID; created URGENT Bittu verification task.";
      } else if (intent === "DAMAGED_STOCK") {
        const parsed = parsePromiseExpression(body.messageText, new Date());
        const dispAmt = parsed.amountPaise ?? (body.claimedAmountRupees ? Math.round(body.claimedAmountRupees * 100) : 500000);
        await toolCreateDispute(prisma, orgId, {
          retailerId: profile.retailer.id,
          invoiceId: profile.retailer.invoices[0]?.id,
          type: "DAMAGED_STOCK",
          amountPaise: dispAmt,
          description: `Simulated WhatsApp claim: "${body.messageText}"`,
          raisedBy: profile.retailer.ownerName,
        });
        agentReply = `[Simulated Agent Reply] Shukriya batane ke liye ji. Humne ${formatPaiseINR(dispAmt)} ka damaged stock dispute note kar liya hai. Kripya return slip/photo bhej dein; jab tak verify na ho hum is amount ka demand nahi bhejenge.`;
        sideEffectSummary = `Opened ${formatPaiseINR(dispAmt)} dispute & invalidated stale approvals.`;
      } else if (intent === "ALREADY_PAID") {
        const parsed = parsePromiseExpression(body.messageText, new Date());
        const claimAmt =
          parsed.amountPaise ??
          (body.claimedAmountRupees ? Math.round(body.claimedAmountRupees * 100) : profile.truth.verifiedRecoverablePaise);
        await prisma.evidence.create({
          data: {
            organisationId: orgId,
            retailerId: profile.retailer.id,
            sourceType: "UPI_SCREENSHOT",
            title: `Simulated Payment Claim (${formatPaiseINR(claimAmt)})`,
            description: `Customer message: "${body.messageText}" — screenshot/claim is EVIDENCE ONLY, not confirmed paid.`,
            claimedAmountPaise: claimAmt,
            verificationStatus: "UNVERIFIED",
          },
        });
        await prisma.payment.create({
          data: {
            organisationId: orgId,
            retailerId: profile.retailer.id,
            amountPaise: claimAmt,
            unallocatedPaise: claimAmt,
            method: "UPI",
            verificationStatus: "CLAIMED",
            isAlreadyReflected: false,
            bankMatched: false,
            notes: `Simulated customer claim: ${body.messageText}`,
          },
        });
        agentReply = `[Simulated Agent Reply] Dhanyavaad ji! Aapka ${formatPaiseINR(claimAmt)} payment claim/screenshot verification ke liye Harpreet ji (accounts) ko bhej diya hai. Bank statement match hote hi ledger update ho jayega.`;
        sideEffectSummary = `Recorded UNVERIFIED payment claim (${formatPaiseINR(claimAmt)}) — ledger NOT auto-cleared.`;
      } else if (intent === "INSTALMENT_REQUEST") {
        const total = profile.truth.verifiedRecoverablePaise || profile.truth.recordedLedgerBalancePaise;
        const part = Math.round(total / 3);
        const schedule = [1, 2, 3].map((idx) => ({
          index: idx,
          dueDate: new Date(Date.now() + idx * 7 * 86400_000).toISOString().slice(0, 10),
          amountPaise: idx === 3 ? total - part * 2 : part,
          status: "PROPOSED",
        }));
        await prisma.instalmentPlan.create({
          data: {
            organisationId: orgId,
            retailerId: profile.retailer.id,
            totalPaise: total,
            numInstalments: 3,
            scheduleJson: JSON.stringify(schedule),
            status: "PROPOSED",
          },
        });
        await toolRequestApproval(prisma, orgId, {
          retailerId: profile.retailer.id,
          actionType: "INSTALMENT_PROPOSAL",
          tone: "GENTLE",
          language: body.language,
          amountPaise: total,
          proposedContent: `Approve 3-instalment plan (~${formatPaiseINR(part)}/week) requested by ${profile.retailer.name} for ${formatPaiseINR(total)}.`,
          rationale: `Customer requested instalments via WhatsApp Simulator: "${body.messageText}"`,
          actorId: "NEGOTIATION_AGENT",
        });
        agentReply = `[Simulated Agent Reply] Bilkul ji, 3 weekly instalments (~${formatPaiseINR(part)} each) ka proposal Gurpreet ji ki approval ke liye bhej diya hai. Confirm hote hi schedule share karenge.`;
        sideEffectSummary = "Created 3-part InstalmentPlan & queued OWNER approval.";
      } else {
        // PROMISE or general
        const { promise, parsed } = await toolRecordPaymentPromise(prisma, orgId, {
          retailerId: profile.retailer.id,
          rawExpression: body.messageText,
          sourceChannel: "WHATSAPP_SIMULATOR",
          fallbackAmountPaise: profile.truth.verifiedRecoverablePaise,
        });
        if (!parsed.isAmbiguous && parsed.promisedDate) {
          await toolScheduleFollowUp(prisma, orgId, {
            retailerId: profile.retailer.id,
            title: `Promise check: ${profile.retailer.name} (${formatPaiseINR(promise.amountPaise)})`,
            dueDate: parsed.promisedDate,
          });
          agentReply = `[Simulated Agent Reply] Bahut shukriya ji! Humne ${formatPaiseINR(promise.amountPaise)} ka promise ${formatIST(parsed.promisedDate, false)} ke liye note kar liya hai.`;
          sideEffectSummary = `Recorded unambiguous promise (${formatPaiseINR(promise.amountPaise)} on ${formatIST(parsed.promisedDate, false)}) & scheduled follow-up.`;
        } else {
          agentReply = `[Simulated Agent Reply] Shukriya ji. Kripya exact calendar date (jaise Friday ya 18 Dec) confirm kar dein taaki hum sahi tareekh note kar sakein.`;
          sideEffectSummary = "Flagged ambiguous date expression (CLARIFICATION_NEEDED) — did NOT invent a date.";
        }
      }

      const outboundMsg = await prisma.message.create({
        data: {
          conversationId: conv.id,
          senderType: "AGENT",
          senderName: "CollectWise AI [SIMULATED]",
          language: body.language,
          content: agentReply,
          isSimulated: true,
        },
      });

      res.status(201).json({
        inboundMsg,
        outboundMsg,
        intent,
        sideEffectSummary,
      });
    })
  );

  // Analytics & CSV Export
  app.get(
    "/api/analytics",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const orgId = req.user!.organisationId;
      const retailers = await toolGetRetailers(prisma, orgId);
      const promises = await prisma.paymentPromise.findMany({ where: { organisationId: orgId } });
      const disputes = await prisma.dispute.findMany({ where: { organisationId: orgId } });
      const approvals = await prisma.approval.findMany({ where: { organisationId: orgId } });
      const reminders = await prisma.reminder.findMany({ where: { organisationId: orgId } });
      const violations = await prisma.policyViolation.findMany({ where: { organisationId: orgId } });

      const totalPromises = promises.length;
      const fulfilledPromises = promises.filter((p) => p.status === "FULFILLED").length;
      const promiseFulfilmentRate = totalPromises > 0 ? Math.round((fulfilledPromises / totalPromises) * 100) : 0;

      const decidedApprovals = approvals.filter((a) => ["APPROVED", "EXECUTED", "REJECTED"].includes(a.status));
      const acceptedApprovals = approvals.filter((a) => ["APPROVED", "EXECUTED"].includes(a.status));
      const recommendationAcceptanceRate =
        decidedApprovals.length > 0
          ? Math.round((acceptedApprovals.length / decidedApprovals.length) * 100)
          : 0;

      const totalRecorded = retailers.reduce((s, r) => s + r.truth.recordedLedgerBalancePaise, 0);
      // DSO only computed if historical sales data exists; we explicitly note synthetic baseline unavailability
      const dso = calculateDSO({
        totalReceivablesPaise: totalRecorded,
        creditSalesInPeriodPaise: null,
        periodDays: null,
      });

      const forecast = buildFourWeekForecast({
        referenceDate: new Date(),
        truths: retailers.map((r) => r.truth),
        promises,
      });

      res.json({
        kpis: {
          promiseFulfilmentRate,
          totalPromises,
          fulfilledPromises,
          openDisputes: disputes.filter((d) => !["RESOLVED_CREDIT", "REJECTED"].includes(d.status)).length,
          resolvedDisputes: disputes.filter((d) => ["RESOLVED_CREDIT", "REJECTED"].includes(d.status)).length,
          sentReminders: reminders.filter((r) => r.status === "SENT").length,
          relationshipProtectionEvents: violations.length,
          recommendationAcceptanceRate,
        },
        dso,
        forecast,
        retailerBehaviour: retailers.map((r) => ({
          name: r.name,
          code: r.code,
          recordedPaise: r.truth.recordedLedgerBalancePaise,
          verifiedPaise: r.truth.verifiedRecoverablePaise,
          daysPastDue: r.truth.maxDaysPastDue,
          priority: r.twin.collectionPriority,
          reliability: r.twin.paymentReliability,
          sensitivity: r.twin.relationshipSensitivity,
        })),
      });
    })
  );

  app.get(
    "/api/analytics/export.csv",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const retailers = await toolGetRetailers(prisma, req.user!.organisationId);
      const header = [
        "Code",
        "Retailer",
        "Area",
        "RecordedINR",
        "VerifiedRecoverableINR",
        "DisputedINR",
        "UnallocatedINR",
        "DaysPastDue",
        "PriorityScore",
        "ReliabilityScore",
        "RelationshipSensitivity",
        "ContactStatus",
        "FormalBlocked",
      ].join(",");
      const rows = retailers.map((r) =>
        [
          r.code,
          r.name,
          r.area,
          (r.truth.recordedLedgerBalancePaise / 100).toFixed(2),
          (r.truth.verifiedRecoverablePaise / 100).toFixed(2),
          (r.truth.disputedAmountPaise / 100).toFixed(2),
          (r.truth.unallocatedPaymentPaise / 100).toFixed(2),
          r.truth.maxDaysPastDue,
          r.twin.collectionPriority,
          r.twin.paymentReliability,
          r.twin.relationshipSensitivity,
          r.contactStatus,
          r.formalRemindersBlocked,
        ]
          .map(escapeCsv)
          .join(",")
      );
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="collectwise-receivables-report.csv"');
      res.send([header, ...rows].join("\n"));
    })
  );

  // Audit & Activity Centre
  app.get(
    "/api/audit",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const history = await toolGetAuditHistory(prisma, req.user!.organisationId, 100);
      res.json(history);
    })
  );

  // Scheduled Jobs & Run Daily Agent
  app.get(
    "/api/jobs",
    requirePermission("canViewAllRetailers"),
    asyncHandler(async (req, res) => {
      const jobs = await prisma.scheduledJob.findMany({
        where: { organisationId: req.user!.organisationId },
        orderBy: { jobKey: "asc" },
      });
      res.json({ jobs });
    })
  );

  app.post(
    "/api/jobs/run-daily",
    requireRoles("OWNER", "ACCOUNTANT", "SALESMAN"),
    asyncHandler(async (req, res) => {
      const orgId = req.user!.organisationId;
      const body = z.object({ idempotencyKey: z.string().optional() }).parse(req.body ?? {});
      const runKey = body.idempotencyKey ?? `daily-${new Date().toISOString().slice(0, 16)}`;

      const existing = await prisma.scheduledJob.findFirst({
        where: { organisationId: orgId, lastRunKey: runKey },
      });
      if (existing) {
        res.json({ idempotentSkip: true, message: "Daily workflow already executed for this window.", runKey });
        return;
      }

      const briefing = await toolGenerateDailyBriefing(prisma, orgId);
      const conflicts = await toolDetectLedgerConflicts(prisma, orgId);

      // Check expired or broken promises deterministically
      const now = new Date();
      const pendingPromises = await prisma.paymentPromise.findMany({
        where: { organisationId: orgId, status: "PENDING", isAmbiguous: false },
      });
      let brokenDetected = 0;
      for (const p of pendingPromises) {
        if (p.promisedDate && p.promisedDate.getTime() < now.getTime() - 86400_000) {
          await prisma.paymentPromise.update({ where: { id: p.id }, data: { status: "BROKEN" } });
          brokenDetected++;
        }
      }

      await prisma.scheduledJob.updateMany({
        where: { organisationId: orgId, jobKey: "daily_morning_briefing" },
        data: {
          lastRunKey: runKey,
          lastRunAt: now,
          lastStatus: "COMPLETED",
          lastSummary: `Morning sweep completed at ${formatIST(now)}: ${conflicts.length} conflict accounts, ${brokenDetected} newly flagged broken promises, ${briefing.metrics.pendingApprovals} pending approvals.`,
        },
      });

      await recordAuditLog(prisma, {
        organisationId: orgId,
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: "DAILY_AGENT_WORKFLOW_RUN",
        entityType: "ScheduledJob",
        entityId: "daily_morning_briefing",
        reason: `Triggered Run Daily Agent (${runKey}). Prepared insights only; bypassed zero approval gates.`,
        result: "SUCCESS",
      });

      res.json({
        idempotentSkip: false,
        runKey,
        briefing,
        conflictsCount: conflicts.length,
        brokenDetected,
      });
    })
  );

  // Notifications
  app.get(
    "/api/notifications",
    asyncHandler(async (req, res) => {
      const notifications = await prisma.notification.findMany({
        where: { organisationId: req.user!.organisationId },
        orderBy: { createdAt: "desc" },
        take: 25,
      });
      res.json({ notifications });
    })
  );

  app.post(
    "/api/notifications/read-all",
    asyncHandler(async (req, res) => {
      await prisma.notification.updateMany({
        where: { organisationId: req.user!.organisationId, isRead: false },
        data: { isRead: true },
      });
      res.json({ ok: true });
    })
  );

  // Reset Demo Data
  app.post(
    "/api/demo/reset",
    requirePermission("canResetDemo"),
    asyncHandler(async (_req, res) => {
      const result = await seedDatabase(prisma);
      res.json({ ok: true, ...result });
    })
  );
}
