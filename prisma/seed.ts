import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { computeApprovalBindingHash } from "@collectwise/shared";
import { calculateRetailerTruth } from "@collectwise/financial-engine";
import { computeRelationshipTwinScores, simulateCollectionStrategies } from "@collectwise/policy-engine";

function hashPassword(password: string): string {
  return crypto.createHash("sha256").update(`collectwise:${password}`).digest("hex");
}

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 86400_000);
}

function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * 86400_000);
}

export async function seedDatabase(prisma: PrismaClient) {
  // Clean existing data in dependency-safe order
  await prisma.notification.deleteMany();
  await prisma.policyViolation.deleteMany();
  await prisma.agentRun.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.scheduledJob.deleteMany();
  await prisma.salesmanTask.deleteMany();
  await prisma.instalmentPlan.deleteMany();
  await prisma.paymentPromise.deleteMany();
  await prisma.approval.deleteMany();
  await prisma.message.deleteMany();
  await prisma.conversation.deleteMany();
  await prisma.reminder.deleteMany();
  await prisma.collectionMission.deleteMany();
  await prisma.collectionStrategy.deleteMany();
  await prisma.collectionScore.deleteMany();
  await prisma.salesmanNote.deleteMany();
  await prisma.evidence.deleteMany();
  await prisma.dispute.deleteMany();
  await prisma.creditNote.deleteMany();
  await prisma.paymentAllocation.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.invoice.deleteMany();
  await prisma.relationshipProfile.deleteMany();
  await prisma.contact.deleteMany();
  await prisma.user.deleteMany();
  await prisma.retailer.deleteMany();
  await prisma.organisationSettings.deleteMany();
  await prisma.organisation.deleteMany();

  const org = await prisma.organisation.create({
    data: {
      id: "org-singh-fmcg",
      name: "Singh FMCG Distributors",
      slug: "singh-fmcg-ludhiana",
      city: "Ludhiana",
      state: "Punjab",
      currency: "INR",
      timezone: "Asia/Kolkata",
      portfolioTotalShops: 120,
      portfolioOverdueCnt: 40,
      portfolioOverdueAmt: 180000000, // ₹18,00,000 portfolio context
    },
  });

  await prisma.organisationSettings.create({
    data: {
      organisationId: org.id,
      ownerName: "Gurpreet Singh",
      preferredLanguages: JSON.stringify(["en", "hi", "pa", "hinglish"]),
      defaultCreditDays: 21,
      reminderCadenceDays: JSON.stringify([3, 7, 15, 30]),
      maxAllowedTone: "POLITE_FIRM",
      workingHoursStart: "09:30",
      workingHoursEnd: "19:30",
      quietHoursEnabled: true,
      cooldownHours: 72,
      requireOwnerApproval: true,
      autoApproveGentle: false,
      maxInstalmentsAllowed: 4,
      maxNegotiationDays: 45,
      onboardingCompleted: true,
    },
  });

  // 7 Core Retailers from Problem 5: The Polite Collector (Total = ₹7,19,700 = 71,970,000 paise)
  const arora = await prisma.retailer.create({
    data: {
      id: "ret-arora",
      organisationId: org.id,
      code: "RET-001",
      name: "Arora General Store",
      ownerName: "Harish Arora",
      category: "General Store",
      area: "Model Town, Ludhiana",
      address: "Shop 14, Main Market, Model Town, Ludhiana",
      latitude: 30.8927,
      longitude: 75.8404,
      locationVerified: true,
      preferredLanguage: "hi",
      preferredContactTime: "11:00-14:00",
      creditLimitPaise: 25000000,
      creditTermsDays: 21,
      tenureMonths: 96,
      monthlyVolumePaise: 8500000,
      avgPaymentDelayDays: 52,
      status: "WATCHLIST",
      storeStatusNote: "Still placing small biscuit & namkeen orders on cash while old credit sits unpaid.",
      formalRemindersBlocked: false,
      optOut: false,
      maxPermittedTone: "POLITE_FIRM",
      allowedChannels: JSON.stringify(["WHATSAPP", "PHONE", "VISIT"]),
      restrictions: JSON.stringify(["Never threaten legal action; keep cash-order relationship intact"]),
      scenarioTag: "ARORA",
      isCoreScenario: true,
      portalToken: "portal-arora-demo",
    },
  });

  const sethi = await prisma.retailer.create({
    data: {
      id: "ret-sethi",
      organisationId: org.id,
      code: "RET-002",
      name: "Sethi Super Mart",
      ownerName: "Rajesh Sethi",
      category: "Small Supermarket",
      area: "Sarabha Nagar, Ludhiana",
      address: "SCO 22, Block C, Sarabha Nagar, Ludhiana",
      latitude: 30.8842,
      longitude: 75.8185,
      locationVerified: true,
      preferredLanguage: "en",
      preferredContactTime: "15:00-18:00",
      creditLimitPaise: 40000000,
      creditTermsDays: 15,
      tenureMonths: 120,
      monthlyVolumePaise: 32000000,
      avgPaymentDelayDays: 14,
      status: "ACTIVE",
      storeStatusNote: "Biggest monthly buyer; consistently settles ~2 weeks after due date.",
      formalRemindersBlocked: false,
      optOut: false,
      maxPermittedTone: "GENTLE",
      allowedChannels: JSON.stringify(["WHATSAPP", "PHONE"]),
      restrictions: JSON.stringify(["Top buyer: gentle tone only; avoid unnecessary nudges before 15 days"]),
      scenarioTag: "SETHI",
      isCoreScenario: true,
      portalToken: "portal-sethi-demo",
    },
  });

  const kapoor = await prisma.retailer.create({
    data: {
      id: "ret-kapoor",
      organisationId: org.id,
      code: "RET-003",
      name: "Kapoor Kiryana",
      ownerName: "Vikram Kapoor",
      category: "Kiryana Store",
      area: "Civil Lines, Ludhiana",
      address: "Gali No. 3, Civil Lines, Ludhiana",
      latitude: 30.9094,
      longitude: 75.8388,
      locationVerified: true,
      preferredLanguage: "hi",
      preferredContactTime: "12:00-17:00",
      creditLimitPaise: 12000000,
      creditTermsDays: 21,
      tenureMonths: 72,
      monthlyVolumePaise: 7000000,
      avgPaymentDelayDays: 28,
      status: "ACTIVE",
      storeStatusNote: "Claims ₹12,000 damaged stock return; godown has no matching return receipt.",
      formalRemindersBlocked: false,
      optOut: false,
      maxPermittedTone: "GENTLE",
      allowedChannels: JSON.stringify(["WHATSAPP", "PHONE", "VISIT"]),
      restrictions: JSON.stringify(["Do not demand disputed ₹12,000 until damaged stock return is verified"]),
      scenarioTag: "KAPOOR",
      isCoreScenario: true,
      portalToken: "portal-kapoor-demo",
    },
  });

  const newBharat = await prisma.retailer.create({
    data: {
      id: "ret-newbharat",
      organisationId: org.id,
      code: "RET-004",
      name: "New Bharat Provision",
      ownerName: "Anil Sharma / Son (New)",
      category: "Provision Store",
      area: "Focal Point, Ludhiana",
      address: "Plot 9, Phase II Market, Focal Point, Ludhiana",
      latitude: null,
      longitude: null,
      locationVerified: false,
      preferredLanguage: "hi",
      preferredContactTime: "10:30-16:00",
      creditLimitPaise: 30000000,
      creditTermsDays: 30,
      tenureMonths: 84,
      monthlyVolumePaise: 18000000,
      avgPaymentDelayDays: 35,
      status: "WATCHLIST",
      storeStatusNote: "Owner's son took over in July. Existing phone number in records no longer works.",
      formalRemindersBlocked: false,
      optOut: false,
      maxPermittedTone: "GENTLE",
      allowedChannels: JSON.stringify(["VISIT", "PHONE"]),
      restrictions: JSON.stringify(["Phone invalid — block all automated messages until Bittu verifies new owner's contact"]),
      scenarioTag: "NEW_BHARAT",
      isCoreScenario: true,
      portalToken: "portal-newbharat-demo",
    },
  });

  const malhotra = await prisma.retailer.create({
    data: {
      id: "ret-malhotra",
      organisationId: org.id,
      code: "RET-005",
      name: "Malhotra Stores",
      ownerName: "Rakesh Malhotra (Cousin)",
      category: "General Store",
      area: "BRS Nagar, Ludhiana",
      address: "Block I Market, BRS Nagar, Ludhiana",
      latitude: 30.8805,
      longitude: 75.8021,
      locationVerified: true,
      preferredLanguage: "pa",
      preferredContactTime: "17:00-19:00",
      creditLimitPaise: 10000000,
      creditTermsDays: 30,
      tenureMonths: 132,
      monthlyVolumePaise: 6000000,
      avgPaymentDelayDays: 25,
      status: "ACTIVE",
      storeStatusNote: "Gurpreet's cousin. Formal automated reminders strictly prohibited.",
      formalRemindersBlocked: true,
      optOut: false,
      maxPermittedTone: "NONE",
      allowedChannels: JSON.stringify(["OWNER_PRIVATE"]),
      restrictions: JSON.stringify(["FAMILY: Gurpreet's cousin — never send formal messages; private owner check-in only"]),
      scenarioTag: "MALHOTRA",
      isCoreScenario: true,
      portalToken: "portal-malhotra-demo",
    },
  });

  const jain = await prisma.retailer.create({
    data: {
      id: "ret-jain",
      organisationId: org.id,
      code: "RET-006",
      name: "Jain Departmental",
      ownerName: "Sandeep Jain",
      category: "Departmental Store",
      area: "Dugri, Ludhiana",
      address: "Phase 1 Dugri Road, Ludhiana",
      latitude: 30.8698,
      longitude: 75.8442,
      locationVerified: true,
      preferredLanguage: "hi",
      preferredContactTime: "11:30-16:30",
      creditLimitPaise: 18000000,
      creditTermsDays: 21,
      tenureMonths: 60,
      monthlyVolumePaise: 11000000,
      avgPaymentDelayDays: 20,
      status: "ACTIVE",
      storeStatusNote: "Paid ₹25,000 by UPI last week without specifying invoices. Verify ledger reflection before messaging.",
      formalRemindersBlocked: false,
      optOut: false,
      maxPermittedTone: "GENTLE",
      allowedChannels: JSON.stringify(["WHATSAPP", "PHONE"]),
      restrictions: JSON.stringify(["Verify whether ₹25,000 UPI is already reflected in ₹74,500 balance; never subtract twice"]),
      scenarioTag: "JAIN",
      isCoreScenario: true,
      portalToken: "portal-jain-demo",
    },
  });

  const royal = await prisma.retailer.create({
    data: {
      id: "ret-royal",
      organisationId: org.id,
      code: "RET-007",
      name: "Royal Mart",
      ownerName: "Maninder Singh",
      category: "Mini Mart",
      area: "Gill Road, Ludhiana",
      address: "Near Gill Chowk, Gill Road, Ludhiana",
      latitude: null,
      longitude: null,
      locationVerified: false,
      preferredLanguage: "pa",
      preferredContactTime: "11:00-18:00",
      creditLimitPaise: 15000000,
      creditTermsDays: 21,
      tenureMonths: 48,
      monthlyVolumePaise: 9500000,
      avgPaymentDelayDays: 40,
      status: "RENOVATION_UNVERIFIED",
      storeStatusNote: "Shutter down for last 2 visits. Neighbour says 'renovation chal raha hai' — unverified.",
      formalRemindersBlocked: false,
      optOut: false,
      maxPermittedTone: "GENTLE",
      allowedChannels: JSON.stringify(["VISIT", "PHONE"]),
      restrictions: JSON.stringify(["Do not assume permanent closure or threaten legal recovery until Bittu verifies store status"]),
      scenarioTag: "ROYAL",
      isCoreScenario: true,
      portalToken: "portal-royal-demo",
    },
  });

  const retailers = [arora, sethi, kapoor, newBharat, malhotra, jain, royal];

  // Users for all 4 roles
  await prisma.user.createMany({
    data: [
      {
        id: "usr-gurpreet",
        organisationId: org.id,
        email: "gurpreet@singhfmcg.in",
        name: "Gurpreet Singh",
        role: "OWNER",
        phone: "+91 98140 11001",
        passwordHash: hashPassword("demo-owner-2026"),
      },
      {
        id: "usr-bittu",
        organisationId: org.id,
        email: "bittu@singhfmcg.in",
        name: "Bittu (Field Salesman)",
        role: "SALESMAN",
        phone: "+91 98140 11002",
        passwordHash: hashPassword("demo-salesman-2026"),
      },
      {
        id: "usr-harpreet",
        organisationId: org.id,
        email: "harpreet@singhfmcg.in",
        name: "Harpreet Kaur (Accountant)",
        role: "ACCOUNTANT",
        phone: "+91 98140 11003",
        passwordHash: hashPassword("demo-accountant-2026"),
      },
      {
        id: "usr-arora-retailer",
        organisationId: org.id,
        email: "arora@retailer.demo",
        name: "Harish Arora (Arora General Store)",
        role: "RETAILER",
        phone: "+91 98155 20001",
        passwordHash: hashPassword("demo-retailer-2026"),
        retailerId: arora.id,
      },
      {
        id: "usr-sethi-retailer",
        organisationId: org.id,
        email: "sethi@retailer.demo",
        name: "Rajesh Sethi (Sethi Super Mart)",
        role: "RETAILER",
        phone: "+91 98155 20002",
        passwordHash: hashPassword("demo-retailer-2026"),
        retailerId: sethi.id,
      },
    ],
  });

  // Contacts
  await prisma.contact.createMany({
    data: [
      {
        retailerId: arora.id,
        name: "Harish Arora",
        role: "OWNER",
        phone: "+91 98155 20001",
        whatsappNumber: "+91 98155 20001",
        isPrimary: true,
        verificationStatus: "VERIFIED",
        verifiedAt: daysAgo(120),
      },
      {
        retailerId: sethi.id,
        name: "Rajesh Sethi",
        role: "OWNER",
        phone: "+91 98155 20002",
        whatsappNumber: "+91 98155 20002",
        isPrimary: true,
        verificationStatus: "VERIFIED",
        verifiedAt: daysAgo(90),
      },
      {
        retailerId: kapoor.id,
        name: "Vikram Kapoor",
        role: "OWNER",
        phone: "+91 98155 20003",
        whatsappNumber: "+91 98155 20003",
        isPrimary: true,
        verificationStatus: "VERIFIED",
        verifiedAt: daysAgo(60),
      },
      {
        retailerId: newBharat.id,
        name: "Anil Sharma (Old Owner)",
        role: "OWNER",
        phone: "+91 98155 20004",
        whatsappNumber: "+91 98155 20004",
        isPrimary: true,
        verificationStatus: "INVALID",
        invalidReason: "Owner's son took over in July; old phone number disconnected / no longer works.",
      },
      {
        retailerId: malhotra.id,
        name: "Rakesh Malhotra",
        role: "OWNER",
        phone: "+91 98155 20005",
        whatsappNumber: "+91 98155 20005",
        isPrimary: true,
        verificationStatus: "VERIFIED",
        verifiedAt: daysAgo(200),
      },
      {
        retailerId: jain.id,
        name: "Sandeep Jain",
        role: "OWNER",
        phone: "+91 98155 20006",
        whatsappNumber: "+91 98155 20006",
        isPrimary: true,
        verificationStatus: "VERIFIED",
        verifiedAt: daysAgo(45),
      },
      {
        retailerId: royal.id,
        name: "Maninder Singh",
        role: "OWNER",
        phone: "+91 98155 20007",
        whatsappNumber: "+91 98155 20007",
        isPrimary: true,
        verificationStatus: "UNVERIFIED",
        invalidReason: "Calls unanswered while shop shutter is down for alleged renovation.",
      },
    ],
  });

  // Relationship Profiles
  await prisma.relationshipProfile.createMany({
    data: [
      {
        retailerId: arora.id,
        relationshipType: "LONG_TERM_CUSTOMER",
        brokenPromisesCount: 2,
        fulfilledPromisesCount: 1,
        cashOrdersWhileOverdue: true,
        ownerNotes: "Buys ₹15k-20k/week on cash now, but old ₹1.85L sits since before Diwali.",
        lastOutcome: "Promised after Diwali 11 months ago — broken.",
      },
      {
        retailerId: sethi.id,
        relationshipType: "TOP_BUYER",
        brokenPromisesCount: 0,
        fulfilledPromisesCount: 8,
        cashOrdersWhileOverdue: false,
        ownerNotes: "Biggest monthly buyer (₹3.2L/month). Always pays ~14 days late without fail.",
        lastOutcome: "Settled prior invoice on day 14 past due.",
      },
      {
        retailerId: kapoor.id,
        relationshipType: "LONG_TERM_CUSTOMER",
        brokenPromisesCount: 0,
        fulfilledPromisesCount: 4,
        cashOrdersWhileOverdue: false,
        ownerNotes: "Good customer, holding ₹38,000 due to ₹12,000 damaged biscuit/namkeen claim.",
        lastOutcome: "Claimed damaged stock return during Bittu's visit.",
      },
      {
        retailerId: newBharat.id,
        relationshipType: "NEW_OWNERSHIP",
        brokenPromisesCount: 1,
        fulfilledPromisesCount: 3,
        cashOrdersWhileOverdue: false,
        ownerNotes: "Ownership transitioned to son in July; needs physical introduction and contact update.",
        lastOutcome: "Call bounced — number invalid.",
      },
      {
        retailerId: malhotra.id,
        relationshipType: "FAMILY",
        brokenPromisesCount: 0,
        fulfilledPromisesCount: 5,
        cashOrdersWhileOverdue: false,
        ownerNotes: "Gurpreet's cousin. Never send formal reminders or automated WhatsApp demands.",
        lastOutcome: "Gurpreet prefers casual family phone call.",
      },
      {
        retailerId: jain.id,
        relationshipType: "LONG_TERM_CUSTOMER",
        brokenPromisesCount: 0,
        fulfilledPromisesCount: 5,
        cashOrdersWhileOverdue: false,
        ownerNotes: "Sent ₹25,000 UPI without invoice breakup; check bank reconciliation first.",
        lastOutcome: "UPI ₹25,000 received last week.",
      },
      {
        retailerId: royal.id,
        relationshipType: "AT_RISK",
        brokenPromisesCount: 1,
        fulfilledPromisesCount: 2,
        cashOrdersWhileOverdue: false,
        ownerNotes: "Closed for 2 consecutive visits; neighbour claims renovation.",
        lastOutcome: "Shutter down on Bittu's route.",
      },
    ],
  });

  // Core Scenario Invoices (Exact balances matching PDF!)
  const invArora1 = await prisma.invoice.create({
    data: {
      organisationId: org.id,
      retailerId: arora.id,
      invoiceNumber: "INV-LDN-2409",
      issueDate: daysAgo(124),
      dueDate: daysAgo(94),
      totalAmountPaise: 18500000, // ₹1,85,000
      paidAmountPaise: 0,
      status: "OVERDUE",
      daysPastDue: 94,
      description: "Pre-Diwali bulk biscuits, namkeen & detergent stock",
    },
  });

  const invSethi1 = await prisma.invoice.create({
    data: {
      organisationId: org.id,
      retailerId: sethi.id,
      invoiceNumber: "INV-LDN-2611",
      issueDate: daysAgo(27),
      dueDate: daysAgo(12),
      totalAmountPaise: 6240000, // ₹62,400
      paidAmountPaise: 0,
      status: "OVERDUE",
      daysPastDue: 12,
      description: "Monthly supermarket replenishment lot #11",
    },
  });

  const invKapoor1 = await prisma.invoice.create({
    data: {
      organisationId: org.id,
      retailerId: kapoor.id,
      invoiceNumber: "INV-LDN-2540",
      issueDate: daysAgo(66),
      dueDate: daysAgo(45),
      totalAmountPaise: 3800000, // ₹38,000
      paidAmountPaise: 0,
      disputedPaise: 1200000, // ₹12,000 disputed
      status: "DISPUTED",
      daysPastDue: 45,
      description: "Assorted FMCG carton supply (₹12,000 damaged claim under check)",
    },
  });

  const invNewBharat1 = await prisma.invoice.create({
    data: {
      organisationId: org.id,
      retailerId: newBharat.id,
      invoiceNumber: "INV-LDN-2501",
      issueDate: daysAgo(91),
      dueDate: daysAgo(61),
      totalAmountPaise: 15000000, // ₹1,50,000
      paidAmountPaise: 0,
      status: "OVERDUE",
      daysPastDue: 61,
      description: "Wholesale soaps & detergents lot",
    },
  });

  const invNewBharat2 = await prisma.invoice.create({
    data: {
      organisationId: org.id,
      retailerId: newBharat.id,
      invoiceNumber: "INV-LDN-2528",
      issueDate: daysAgo(74),
      dueDate: daysAgo(44),
      totalAmountPaise: 9000000, // ₹90,000 -> total ₹2,40,000
      paidAmountPaise: 0,
      status: "OVERDUE",
      daysPastDue: 44,
      description: "Biscuit & namkeen wholesale supply",
    },
  });

  const invMalhotra1 = await prisma.invoice.create({
    data: {
      organisationId: org.id,
      retailerId: malhotra.id,
      invoiceNumber: "INV-LDN-2562",
      issueDate: daysAgo(63),
      dueDate: daysAgo(33),
      totalAmountPaise: 980000, // ₹9,800
      paidAmountPaise: 0,
      status: "OVERDUE",
      daysPastDue: 33,
      description: "Monthly kiryana supply",
    },
  });

  const invJain1 = await prisma.invoice.create({
    data: {
      organisationId: org.id,
      retailerId: jain.id,
      invoiceNumber: "INV-LDN-2571",
      issueDate: daysAgo(49),
      dueDate: daysAgo(28),
      totalAmountPaise: 4450000, // ₹44,500
      paidAmountPaise: 0,
      status: "OVERDUE",
      daysPastDue: 28,
      description: "FMCG detergents & snacks lot A",
    },
  });

  const invJain2 = await prisma.invoice.create({
    data: {
      organisationId: org.id,
      retailerId: jain.id,
      invoiceNumber: "INV-LDN-2590",
      issueDate: daysAgo(38),
      dueDate: daysAgo(17),
      totalAmountPaise: 3000000, // ₹30,000 -> total ₹74,500 recorded overdue
      paidAmountPaise: 0,
      status: "OVERDUE",
      daysPastDue: 17,
      description: "FMCG biscuits & soaps lot B",
    },
  });

  const invRoyal1 = await prisma.invoice.create({
    data: {
      organisationId: org.id,
      retailerId: royal.id,
      invoiceNumber: "INV-LDN-2488",
      issueDate: daysAgo(93),
      dueDate: daysAgo(72),
      totalAmountPaise: 11000000, // ₹1,10,000
      paidAmountPaise: 0,
      status: "OVERDUE",
      daysPastDue: 72,
      description: "Mini-mart packaged goods & toiletries",
    },
  });

  // Synthetic historical PAID invoices (clearly labeled isSynthetic: true) for trends & history
  const syntheticPaidSpecs = [
    { retailerId: sethi.id, num: "SYN-2401", amt: 18000000, paidAgo: 45 },
    { retailerId: sethi.id, num: "SYN-2445", amt: 19500000, paidAgo: 18 },
    { retailerId: jain.id, num: "SYN-2418", amt: 5200000, paidAgo: 35 },
    { retailerId: kapoor.id, num: "SYN-2422", amt: 4100000, paidAgo: 50 },
    { retailerId: malhotra.id, num: "SYN-2430", amt: 2400000, paidAgo: 40 },
    { retailerId: arora.id, num: "SYN-2450", amt: 1850000, paidAgo: 6 }, // Recent small cash order
  ];

  for (const spec of syntheticPaidSpecs) {
    const inv = await prisma.invoice.create({
      data: {
        organisationId: org.id,
        retailerId: spec.retailerId,
        invoiceNumber: spec.num,
        issueDate: daysAgo(spec.paidAgo + 20),
        dueDate: daysAgo(spec.paidAgo + 2),
        totalAmountPaise: spec.amt,
        paidAmountPaise: spec.amt,
        status: "PAID",
        daysPastDue: 0,
        description: "Synthetic historical settled invoice for trend analytics",
        isSynthetic: true,
      },
    });
    const pay = await prisma.payment.create({
      data: {
        organisationId: org.id,
        retailerId: spec.retailerId,
        amountPaise: spec.amt,
        unallocatedPaise: 0,
        method: spec.retailerId === arora.id ? "CASH" : "UPI",
        referenceNumber: `SYN-${spec.num}`,
        receivedAt: daysAgo(spec.paidAgo),
        verificationStatus: "VERIFIED",
        isAlreadyReflected: true,
        bankMatched: true,
        notes: "Synthetic historical settled payment",
        isSynthetic: true,
      },
    });
    await prisma.paymentAllocation.create({
      data: {
        paymentId: pay.id,
        invoiceId: inv.id,
        amountPaise: spec.amt,
        status: "CONFIRMED",
        proposedBy: "SYSTEM",
        approvedBy: "Gurpreet Singh",
      },
    });
  }

  // Jain Departmental's ₹25,000 unallocated UPI payment (reflection unverified!)
  await prisma.payment.create({
    data: {
      id: "pay-jain-unalloc",
      organisationId: org.id,
      retailerId: jain.id,
      amountPaise: 2500000, // ₹25,000
      unallocatedPaise: 2500000,
      method: "UPI",
      referenceNumber: "UPI-4319820112",
      idempotencyKey: "seed-jain-upi-25000",
      receivedAt: daysAgo(5),
      verificationStatus: "UNALLOCATED_PENDING_CHECK",
      isAlreadyReflected: false,
      bankMatched: true,
      notes: "Paid ₹25,000 by UPI last week without specifying invoices. Needs verification whether ₹74,500 ledger balance already reflects this payment.",
    },
  });

  // Kapoor Kiryana's ₹12,000 damaged stock dispute
  await prisma.dispute.create({
    data: {
      id: "disp-kapoor-12k",
      organisationId: org.id,
      retailerId: kapoor.id,
      invoiceId: invKapoor1.id,
      type: "DAMAGED_STOCK",
      amountPaise: 1200000, // ₹12,000
      description: "Retailer claims ₹12,000 worth of damaged stock was returned with transport helper, but godown has no matching return receipt.",
      status: "EVIDENCE_REQUESTED",
      raisedBy: "Vikram Kapoor (via Bittu)",
    },
  });

  // Evidence records
  await prisma.evidence.createMany({
    data: [
      {
        organisationId: org.id,
        retailerId: jain.id,
        sourceType: "BANK_STATEMENT",
        title: "UPI Credit ₹25,000 (Ref: UPI-4319820112)",
        description: "Bank statement shows ₹25,000 received from Jain Departmental. Unclear whether accountant already posted it against older invoices before ₹74,500 snapshot.",
        claimedAmountPaise: 2500000,
        referenceCode: "UPI-4319820112",
        verificationStatus: "VERIFIED",
        verifiedBy: "Bank Feed (Reconciliation Pending)",
        verifiedAt: daysAgo(4),
      },
      {
        organisationId: org.id,
        retailerId: kapoor.id,
        sourceType: "RETURN_RECEIPT",
        title: "Damaged Stock Return Claim ₹12,000",
        description: "No physical godown GRN/return receipt found yet. Requested photo/slip from Kapoor Kiryana.",
        claimedAmountPaise: 1200000,
        verificationStatus: "UNVERIFIED",
      },
    ],
  });

  // Salesman Bittu's notes
  await prisma.salesmanNote.createMany({
    data: [
      {
        organisationId: org.id,
        retailerId: arora.id,
        authorId: "usr-bittu",
        authorName: "Bittu",
        rawText: "Arora ji bole Diwali ke baad pakka. Diwali was 11 months ago. Still placing small orders on cash.",
        extractedEvents: JSON.stringify([
          { type: "BROKEN_PROMISE", detail: "Diwali promise elapsed 11 months ago" },
          { type: "CASH_ORDER_ACTIVE", detail: "Continues small cash purchases" },
        ]),
        confirmedByAuthor: true,
        visitOutcome: "Cash order collected; old credit unaddressed",
        recordedAt: daysAgo(4),
      },
      {
        organisationId: org.id,
        retailerId: kapoor.id,
        authorId: "usr-bittu",
        authorName: "Bittu",
        rawText: "Says ₹12,000 of this is for damaged stock he returned. We have no record of the return.",
        extractedEvents: JSON.stringify([
          { type: "DISPUTE", amountPaise: 1200000, detail: "Damaged stock return claimed, no GRN in ledger" },
        ]),
        confirmedByAuthor: true,
        visitOutcome: "Dispute noted for reconciliation",
        recordedAt: daysAgo(3),
      },
      {
        organisationId: org.id,
        retailerId: newBharat.id,
        authorId: "usr-bittu",
        authorName: "Bittu",
        rawText: "Owner's son took over in July. Phone number in our records no longer works.",
        extractedEvents: JSON.stringify([
          { type: "OWNERSHIP_CHANGE", detail: "Son took over in July" },
          { type: "CONTACT_INVALID", detail: "Existing phone disconnected" },
        ]),
        confirmedByAuthor: true,
        visitOutcome: "Contact verification required on next Focal Point route",
        recordedAt: daysAgo(2),
      },
      {
        organisationId: org.id,
        retailerId: royal.id,
        authorId: "usr-bittu",
        authorName: "Bittu",
        rawText: "Shutter down for the last two visits. Neighbour says renovation chal raha hai.",
        extractedEvents: JSON.stringify([
          { type: "STORE_CLOSURE", detail: "Shutter down x2; unverified renovation report" },
        ]),
        confirmedByAuthor: true,
        visitOutcome: "Physical re-verification required",
        recordedAt: daysAgo(1),
      },
    ],
  });

  // Payment Promises (Broken & Upcoming)
  await prisma.paymentPromise.createMany({
    data: [
      {
        organisationId: org.id,
        retailerId: arora.id,
        amountPaise: 18500000,
        promisedDate: daysAgo(300),
        rawExpression: "Diwali ke baad pakka",
        isAmbiguous: false,
        sourceChannel: "SALESMAN_VISIT",
        status: "BROKEN",
      },
      {
        organisationId: org.id,
        retailerId: sethi.id,
        amountPaise: 6240000,
        promisedDate: daysFromNow(3),
        rawExpression: "Regular 2-week settlement cycle — expected in 3 days",
        isAmbiguous: false,
        sourceChannel: "HISTORICAL_PATTERN",
        status: "PENDING",
      },
    ],
  });

  // Salesman Tasks for Bittu
  await prisma.salesmanTask.createMany({
    data: [
      {
        organisationId: org.id,
        retailerId: newBharat.id,
        assignedTo: "Bittu",
        taskType: "CONTACT_VERIFICATION",
        priority: "URGENT",
        visitOrder: 1,
        title: "Verify new owner (son) contact & collect initial cheque/UPI — New Bharat Provision",
        talkingPoints: JSON.stringify([
          "Introduce Singh FMCG ledger statement politely to the son who took over in July.",
          "Record verified WhatsApp & calling number before leaving.",
          "Discuss settlement schedule for ₹2,40,000 overdue.",
        ]),
        dueDate: daysFromNow(1),
        status: "OPEN",
      },
      {
        organisationId: org.id,
        retailerId: royal.id,
        assignedTo: "Bittu",
        taskType: "STORE_VERIFICATION",
        priority: "HIGH",
        visitOrder: 2,
        title: "Verify store renovation status & owner availability — Royal Mart",
        talkingPoints: JSON.stringify([
          "Check if renovation work is actually active inside Gill Road shop.",
          "Speak with adjacent shopkeepers or obtain active contact number.",
          "Do not leave formal warning notice under shutter.",
        ]),
        dueDate: daysFromNow(1),
        status: "OPEN",
      },
      {
        organisationId: org.id,
        retailerId: kapoor.id,
        assignedTo: "Bittu",
        taskType: "EVIDENCE_COLLECTION",
        priority: "MEDIUM",
        visitOrder: 3,
        title: "Collect damaged stock return slip / photo — Kapoor Kiryana",
        talkingPoints: JSON.stringify([
          "Ask Vikram ji for return slip or delivery driver name for ₹12,000 claim.",
          "Confirm undisputed ₹26,000 balance separately.",
        ]),
        dueDate: daysFromNow(2),
        status: "OPEN",
      },
    ],
  });

  // Compute and persist CollectionScores & CollectionStrategies for all 7 retailers
  const allInvoices = await prisma.invoice.findMany({ where: { organisationId: org.id } });
  const allPayments = await prisma.payment.findMany({ where: { organisationId: org.id } });
  const allDisputes = await prisma.dispute.findMany({ where: { organisationId: org.id } });
  const allCreditNotes = await prisma.creditNote.findMany({ where: { organisationId: org.id } });
  const allEvidences = await prisma.evidence.findMany({ where: { organisationId: org.id } });
  const allContacts = await prisma.contact.findMany({ where: { retailerId: { in: retailers.map((r) => r.id) } } });
  const allProfiles = await prisma.relationshipProfile.findMany({ where: { retailerId: { in: retailers.map((r) => r.id) } } });

  for (const r of retailers) {
    const rInvoices = allInvoices.filter((i) => i.retailerId === r.id);
    const rPayments = allPayments.filter((p) => p.retailerId === r.id);
    const rDisputes = allDisputes.filter((d) => d.retailerId === r.id);
    const rCreditNotes = allCreditNotes.filter((c) => c.retailerId === r.id);
    const rEvidences = allEvidences.filter((e) => e.retailerId === r.id);
    const primaryContact = allContacts.find((c) => c.retailerId === r.id && c.isPrimary);
    const relProfile = allProfiles.find((p) => p.retailerId === r.id);

    const truth = calculateRetailerTruth({
      retailerId: r.id,
      storeStatus: r.status,
      invoices: rInvoices,
      payments: rPayments,
      disputes: rDisputes,
      creditNotes: rCreditNotes,
      evidences: rEvidences,
      hasInvalidContact: primaryContact?.verificationStatus === "INVALID",
    });

    const twin = computeRelationshipTwinScores({
      overduePaise: truth.overdueBalancePaise,
      verifiedRecoverablePaise: truth.verifiedRecoverablePaise,
      maxDaysPastDue: truth.maxDaysPastDue,
      avgPaymentDelayDays: r.avgPaymentDelayDays,
      tenureMonths: r.tenureMonths,
      monthlyVolumePaise: r.monthlyVolumePaise,
      brokenPromisesCount: relProfile?.brokenPromisesCount ?? 0,
      fulfilledPromisesCount: relProfile?.fulfilledPromisesCount ?? 0,
      cashOrdersWhileOverdue: relProfile?.cashOrdersWhileOverdue ?? false,
      relationshipType: relProfile?.relationshipType ?? "LONG_TERM_CUSTOMER",
      formalRemindersBlocked: r.formalRemindersBlocked,
      contactVerificationStatus: primaryContact?.verificationStatus ?? "VERIFIED",
      contradictionCount: truth.contradictions.length,
    });

    if (relProfile) {
      await prisma.relationshipProfile.update({
        where: { id: relProfile.id },
        data: {
          collectionPriority: twin.collectionPriority,
          paymentReliability: twin.paymentReliability,
          relationshipSensitivity: twin.relationshipSensitivity,
          contactConfidence: twin.contactConfidence,
          dataConfidence: twin.dataConfidence,
          commercialImportance: twin.commercialImportance,
          heuristicExplanation: JSON.stringify(twin.factorBreakdown),
        },
      });
    }

    await prisma.collectionScore.create({
      data: {
        organisationId: org.id,
        retailerId: r.id,
        priorityScore: twin.collectionPriority,
        reliabilityScore: twin.paymentReliability,
        relationshipRiskScore: twin.relationshipSensitivity,
        contactConfidenceScore: twin.contactConfidence,
        dataConfidenceScore: twin.dataConfidence,
        factorBreakdown: JSON.stringify(twin.factorBreakdown),
      },
    });

    const strategies = simulateCollectionStrategies({
      retailerName: r.name,
      scenarioTag: r.scenarioTag,
      truth,
      twin,
      formalRemindersBlocked: r.formalRemindersBlocked,
      contactVerified: primaryContact?.verificationStatus === "VERIFIED",
      storeStatus: r.status,
      cashOrdersWhileOverdue: relProfile?.cashOrdersWhileOverdue ?? false,
    });

    for (const s of strategies) {
      await prisma.collectionStrategy.create({
        data: {
          organisationId: org.id,
          retailerId: r.id,
          strategyKey: s.strategyKey,
          label: s.label,
          isRecommended: s.isRecommended,
          estRecoveryMinPaise: s.estRecoveryMinPaise,
          estRecoveryMaxPaise: s.estRecoveryMaxPaise,
          estDaysToRecover: s.estDaysToRecover,
          relationshipRisk: s.relationshipRisk,
          collectionEffort: s.collectionEffort,
          evidenceQuality: s.evidenceQuality,
          uncertaintyNote: s.uncertainty,
          rationale: s.rationale,
          assumptions: JSON.stringify({ isSimulated: true }),
        },
      });
    }
  }

  // Pending Approvals in Approval Centre (Arora polite-firm instalment draft + Jain payment reconciliation check + Kapoor undisputed confirmation)
  const aroraDraft =
    "Sat Sri Akal Arora ji, Singh FMCG ton bol rahe haan. Aapka naya cash order regular chal raha hai, bahut shukriya. Purana ₹1,85,000 balance (INV-LDN-2409) settle karne ke liye kya hum ₹45,000 iss Friday aur baaki 3 easy weekly instalments mein rakh sakte hain? Batayein kya suvidhajanak rahega.";

  await prisma.approval.create({
    data: {
      id: "apr-arora-001",
      organisationId: org.id,
      retailerId: arora.id,
      actionType: "INSTALMENT_PROPOSAL",
      recipientPhone: "+91 98155 20001",
      recipientName: "Harish Arora (Arora General Store)",
      amountPaise: 18500000,
      tone: "POLITE_FIRM",
      language: "hinglish",
      proposedContent: aroraDraft,
      rationale: "Arora General Store is 94 days overdue (₹1,85,000) with a broken Diwali promise, yet continues placing cash orders. Respectful instalment offer protects ongoing cash business while recovering old credit.",
      ledgerVersion: arora.ledgerVersion,
      bindingHash: computeApprovalBindingHash({
        retailerId: arora.id,
        recipientPhone: "+91 98155 20001",
        amountPaise: 18500000,
        proposedContent: aroraDraft,
        ledgerVersion: arora.ledgerVersion,
      }),
      status: "PENDING",
      expiresAt: daysFromNow(3),
    },
  });

  const kapoorDraft =
    "Namaste Vikram ji, Singh FMCG se. ₹38,000 ke ledger mein se ₹12,000 damaged stock claim hum alag check kar rahe hain — kripya return slip/photo share karein. Tab tak undisputed ₹26,000 balance ke liye payment plan confirm kar dein.";

  await prisma.approval.create({
    data: {
      id: "apr-kapoor-001",
      organisationId: org.id,
      retailerId: kapoor.id,
      actionType: "DISPUTE_RESOLUTION",
      recipientPhone: "+91 98155 20003",
      recipientName: "Vikram Kapoor (Kapoor Kiryana)",
      amountPaise: 2600000, // Undisputed ₹26,000 only!
      tone: "GENTLE",
      language: "hinglish",
      proposedContent: kapoorDraft,
      rationale: "Protected ₹12,000 disputed stock return; draft requests evidence and only references undisputed ₹26,000 balance.",
      ledgerVersion: kapoor.ledgerVersion,
      bindingHash: computeApprovalBindingHash({
        retailerId: kapoor.id,
        recipientPhone: "+91 98155 20003",
        amountPaise: 2600000,
        proposedContent: kapoorDraft,
        ledgerVersion: kapoor.ledgerVersion,
      }),
      status: "PENDING",
      expiresAt: daysFromNow(3),
    },
  });

  await prisma.approval.create({
    data: {
      id: "apr-jain-001",
      organisationId: org.id,
      retailerId: jain.id,
      actionType: "PAYMENT_ALLOCATION",
      recipientPhone: "+91 98155 20006",
      recipientName: "Sandeep Jain (Jain Departmental)",
      amountPaise: 2500000,
      tone: "GENTLE",
      language: "en",
      proposedContent:
        "Confirm whether ₹25,000 UPI (Ref: UPI-4319820112) should be allocated FIFO against INV-LDN-2571 (₹25,000 of ₹44,500), reducing recorded overdue from ₹74,500 to ₹49,500.",
      rationale: "Prevents double-subtraction: verifies whether the ₹25,000 UPI received last week was already deducted from the ₹74,500 snapshot.",
      ledgerVersion: jain.ledgerVersion,
      bindingHash: computeApprovalBindingHash({
        retailerId: jain.id,
        recipientPhone: "+91 98155 20006",
        amountPaise: 2500000,
        proposedContent:
          "Confirm whether ₹25,000 UPI (Ref: UPI-4319820112) should be allocated FIFO against INV-LDN-2571 (₹25,000 of ₹44,500), reducing recorded overdue from ₹74,500 to ₹49,500.",
        ledgerVersion: jain.ledgerVersion,
      }),
      status: "PENDING",
      expiresAt: daysFromNow(5),
    },
  });

  // Seed initial WhatsApp Simulator conversations
  const convArora = await prisma.conversation.create({
    data: {
      id: "conv-sim-arora",
      organisationId: org.id,
      retailerId: arora.id,
      channel: "WHATSAPP_SIMULATOR",
      title: "Arora General Store (Simulated WhatsApp)",
      isSimulated: true,
    },
  });

  await prisma.message.createMany({
    data: [
      {
        conversationId: convArora.id,
        senderType: "AGENT",
        senderName: "CollectWise (Draft Approved Demo)",
        language: "hinglish",
        content:
          "Namaste Arora ji, Singh FMCG Ludhiana. Aapke cash orders ke liye dhanyavaad. Purane INV-LDN-2409 balance par baat karne ke liye message kiya hai.",
        isSimulated: true,
        createdAt: daysAgo(15),
      },
      {
        conversationId: convArora.id,
        senderType: "RETAILER",
        senderName: "Harish Arora",
        language: "hinglish",
        content: "Haan ji Bittu se baat hui thi, thoda festival season ke baad adjust karta hoon.",
        intent: "PROMISE",
        isSimulated: true,
        createdAt: daysAgo(14),
      },
    ],
  });

  // Scheduled Jobs
  await prisma.scheduledJob.createMany({
    data: [
      {
        organisationId: org.id,
        jobKey: "daily_morning_briefing",
        name: "Daily Morning Collection Briefing",
        cronExpression: "0 9 * * 1-6",
        timezone: "Asia/Kolkata",
        lastStatus: "COMPLETED",
        lastRunAt: daysAgo(0),
        lastSummary: "Generated morning priority list for 7 tracked accounts; blocked formal outreach to Malhotra Stores and New Bharat Provision.",
      },
      {
        organisationId: org.id,
        jobKey: "weekly_collection_strategy",
        name: "Weekly Collection Strategy Report",
        cronExpression: "30 8 * * 1",
        timezone: "Asia/Kolkata",
        lastStatus: "IDLE",
        lastSummary: "Monday morning executive strategy digest.",
      },
      {
        organisationId: org.id,
        jobKey: "promise_deadline_check",
        name: "Upcoming & Broken Promise Detector",
        cronExpression: "0 10,16 * * *",
        timezone: "Asia/Kolkata",
        lastStatus: "COMPLETED",
        lastRunAt: daysAgo(0),
        lastSummary: "Flagged 1 broken promise (Arora General Store) and 1 upcoming cycle settlement (Sethi Super Mart).",
      },
      {
        organisationId: org.id,
        jobKey: "dispute_and_reconciliation_sweep",
        name: "Dispute & Unallocated Payment Sweep",
        cronExpression: "0 11 * * *",
        timezone: "Asia/Kolkata",
        lastStatus: "COMPLETED",
        lastRunAt: daysAgo(0),
        lastSummary: "2 open items: Kapoor ₹12,000 return claim & Jain ₹25,000 unallocated UPI.",
      },
      {
        organisationId: org.id,
        jobKey: "approval_expiry_check",
        name: "Approval Expiry & Stale Draft Sweep",
        cronExpression: "0 18 * * *",
        timezone: "Asia/Kolkata",
        lastStatus: "IDLE",
        lastSummary: "Checks pending approvals for expiry or ledger version drift.",
      },
    ],
  });

  // Policy Violation & Audit Log samples
  await prisma.policyViolation.create({
    data: {
      organisationId: org.id,
      retailerId: malhotra.id,
      ruleCode: "FORMAL_PROHIBITED",
      severity: "BLOCK",
      attemptedAction: "Automated WhatsApp Reminder (₹9,800)",
      reason: "Malhotra Stores is marked as Gurpreet's cousin (formalRemindersBlocked=true). Formal message blocked by Relationship Protection Firewall.",
      actor: "POLICY_FIREWALL",
    },
  });

  await prisma.policyViolation.create({
    data: {
      organisationId: org.id,
      retailerId: newBharat.id,
      ruleCode: "INVALID_CONTACT",
      severity: "BLOCK",
      attemptedAction: "WhatsApp Payment Reminder (₹2,40,000)",
      reason: "Primary contact phone is marked INVALID after ownership changed to son. Created contact verification task for Bittu instead.",
      actor: "POLICY_FIREWALL",
    },
  });

  await prisma.auditLog.createMany({
    data: [
      {
        organisationId: org.id,
        actorId: "SYSTEM",
        actorRole: "SYSTEM",
        action: "DEMO_SEED_INITIALIZED",
        entityType: "Organisation",
        entityId: org.id,
        reason: "Initialized Ludhiana FMCG distributor scenario with 7 core retailers (₹7,19,700) and synthetic history.",
        result: "SUCCESS",
        createdAt: daysAgo(0),
      },
      {
        organisationId: org.id,
        actorId: "POLICY_FIREWALL",
        actorRole: "SYSTEM",
        action: "BLOCK_FORMAL_REMINDER",
        entityType: "Retailer",
        entityId: malhotra.id,
        reason: "Blocked formal communication to Gurpreet's cousin (Malhotra Stores).",
        result: "BLOCKED",
        createdAt: daysAgo(0),
      },
      {
        organisationId: org.id,
        actorId: "POLICY_FIREWALL",
        actorRole: "SYSTEM",
        action: "BLOCK_INVALID_CONTACT",
        entityType: "Retailer",
        entityId: newBharat.id,
        reason: "Blocked reminder to dead phone number; routed to Bittu contact verification task.",
        result: "BLOCKED",
        createdAt: daysAgo(0),
      },
    ],
  });

  await prisma.notification.createMany({
    data: [
      {
        organisationId: org.id,
        targetRole: "OWNER",
        title: "3 Pending Approvals Ready",
        message: "Arora instalment proposal, Kapoor dispute check, and Jain ₹25,000 UPI allocation await your review.",
        severity: "ACTION_REQUIRED",
        entityType: "Approval",
      },
      {
        organisationId: org.id,
        targetRole: "OWNER",
        title: "Relationship Firewall Protected Malhotra Stores",
        message: "Automated reminder blocked because account is flagged as family (formal reminders prohibited).",
        severity: "INFO",
        entityType: "Retailer",
        entityId: malhotra.id,
      },
      {
        organisationId: org.id,
        targetRole: "SALESMAN",
        title: "3 Priority Field Tasks Today",
        message: "Verify New Bharat Provision new owner phone, check Royal Mart renovation, and collect Kapoor return slip.",
        severity: "WARNING",
        entityType: "SalesmanTask",
      },
    ],
  });

  return { orgId: org.id, retailerCount: retailers.length };
}

// Allow direct CLI execution via `npx tsx prisma/seed.ts`
const isDirectRun =
  typeof process !== "undefined" &&
  process.argv[1] &&
  (process.argv[1].endsWith("seed.ts") || process.argv[1].endsWith("seed.js"));

if (isDirectRun) {
  const prisma = new PrismaClient();
  seedDatabase(prisma)
    .then((res) => {
      console.log("Seeded CollectWise AI database:", res);
    })
    .catch((err) => {
      console.error("Failed to seed database:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
