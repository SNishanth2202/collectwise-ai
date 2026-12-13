import crypto from "node:crypto";
import { z } from "zod";

export const UserRoleSchema = z.enum(["OWNER", "SALESMAN", "ACCOUNTANT", "RETAILER"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const ToneSchema = z.enum(["NONE", "GENTLE", "POLITE_FIRM", "FIRM"]);
export type ToneLevel = z.infer<typeof ToneSchema>;

export const LanguageSchema = z.enum(["en", "hi", "pa", "hinglish"]);
export type SupportedLanguage = z.infer<typeof LanguageSchema>;

export const ActionTypeSchema = z.enum([
  "CUSTOMER_MESSAGE",
  "INSTALMENT_PROPOSAL",
  "SALESMAN_VISIT",
  "PAYMENT_ALLOCATION",
  "CREDIT_POLICY",
  "DISPUTE_RESOLUTION",
]);
export type ApprovalActionType = z.infer<typeof ActionTypeSchema>;

/**
 * Format integer paise into Indian Rupee string (e.g. 18500000 -> "₹1,85,000").
 */
export function formatPaiseINR(paise: number, showDecimals = false): string {
  const safePaise = Math.round(Number.isFinite(paise) ? paise : 0);
  const sign = safePaise < 0 ? "-" : "";
  const absRupees = Math.abs(safePaise) / 100;
  const formatted = new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(showDecimals ? absRupees : Math.round(absRupees));
  return `${sign}₹${formatted}`;
}

/**
 * Convert integer rupees to integer paise safely.
 */
export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

/**
 * Format UTC Date into Asia/Kolkata display string.
 */
export function formatIST(date: Date | string, includeTime = true): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(includeTime
      ? {
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        }
      : {}),
  }).format(d);
}

/**
 * Extract current HH:mm in Asia/Kolkata timezone.
 */
export function getISTHourMinute(date: Date = new Date()): { hour: number; minute: number; hhmm: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "12");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return {
    hour,
    minute,
    hhmm: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
  };
}

/**
 * Check if a date in Asia/Kolkata falls within [startHHmm, endHHmm].
 */
export function isWithinWorkingHoursIST(
  date: Date,
  startHHmm: string,
  endHHmm: string
): boolean {
  const { hour, minute } = getISTHourMinute(date);
  const currentMins = hour * 60 + minute;
  const [sh, sm] = startHHmm.split(":").map(Number);
  const [eh, em] = endHHmm.split(":").map(Number);
  const startMins = (sh || 0) * 60 + (sm || 0);
  const endMins = (eh || 23) * 60 + (em || 59);
  return currentMins >= startMins && currentMins <= endMins;
}

/**
 * Compute deterministic SHA-256 binding hash for approval integrity.
 * Any material change to recipient, amount, content, or ledger version changes this hash.
 */
export function computeApprovalBindingHash(params: {
  retailerId: string;
  recipientPhone: string | null;
  amountPaise: number;
  proposedContent: string;
  ledgerVersion: number;
}): string {
  const payload = JSON.stringify({
    retailerId: params.retailerId,
    recipientPhone: params.recipientPhone ?? "",
    amountPaise: Math.round(params.amountPaise),
    proposedContent: params.proposedContent.trim(),
    ledgerVersion: params.ledgerVersion,
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

/**
 * Parse natural language Hindi/Punjabi/Hinglish/English payment promises
 * using an explicit reference timestamp in Asia/Kolkata.
 * NEVER silently fabricates an exact date from ambiguous expressions like "Diwali ke baad".
 */
export interface ParsedPromiseExpression {
  amountPaise: number | null;
  promisedDate: Date | null;
  isAmbiguous: boolean;
  clarificationNote: string | null;
  detectedExpression: string;
}

export function parsePromiseExpression(
  text: string,
  referenceTimestamp: Date = new Date()
): ParsedPromiseExpression {
  const lower = text.toLowerCase();

  // Extract amount in INR (supports "20,000", "20000", "20 hazaar", "1.5 lakh", "₹30,000")
  let amountPaise: number | null = null;
  const lakhMatch = lower.match(/(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(?:lakh|lac)\b/);
  const hazaarMatch = lower.match(/(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(?:hazaar|hazar|k)\b/);
  const numMatch = lower.match(/(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)|\b(\d{1,2}(?:,\d{2})*,\d{3}|\d{4,7})\b/);

  if (lakhMatch) {
    amountPaise = Math.round(Number(lakhMatch[1]) * 100000 * 100);
  } else if (hazaarMatch) {
    amountPaise = Math.round(Number(hazaarMatch[1]) * 1000 * 100);
  } else if (numMatch) {
    const raw = (numMatch[1] || numMatch[2]).replace(/,/g, "");
    const val = Number(raw);
    if (Number.isFinite(val) && val > 0) {
      amountPaise = Math.round(val * 100);
    }
  }

  // Get IST calendar date components
  const istParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(referenceTimestamp);
  const year = Number(istParts.find((p) => p.type === "year")?.value);
  const month = Number(istParts.find((p) => p.type === "month")?.value);
  const day = Number(istParts.find((p) => p.type === "day")?.value);
  const baseISTMidnightUTC = new Date(Date.UTC(year, month - 1, day, 4, 30, 0)); // 10:00 AM IST

  // Check ambiguous festival / vague expressions first
  if (/(diwali|holi|eid|baad mein|month end|kuch din|jaldi|agla mahina|next month sometime|thoda time)/i.test(lower)) {
    const festivalMatch = lower.match(/(diwali ke baad|after diwali|holi ke baad|baad mein|jaldi|kuch din)/i);
    return {
      amountPaise,
      promisedDate: null,
      isAmbiguous: true,
      clarificationNote: `Ambiguous timing expression "${festivalMatch?.[0] ?? text}". Ask customer for an exact calendar date rather than assuming one.`,
      detectedExpression: text.trim(),
    };
  }

  // "kal" / "tomorrow" / "bhalke" (Punjabi for tomorrow)
  if (/\b(kal|tomorrow|bhalke)\b/i.test(lower)) {
    const target = new Date(baseISTMidnightUTC.getTime() + 1 * 86400_000);
    return {
      amountPaise,
      promisedDate: target,
      isAmbiguous: false,
      clarificationNote: null,
      detectedExpression: text.trim(),
    };
  }

  // "parso" / "day after tomorrow"
  if (/\b(parso|parson|day after tomorrow)\b/i.test(lower)) {
    const target = new Date(baseISTMidnightUTC.getTime() + 2 * 86400_000);
    return {
      amountPaise,
      promisedDate: target,
      isAmbiguous: false,
      clarificationNote: null,
      detectedExpression: text.trim(),
    };
  }

  // Weekday names (English + Hindi/Punjabi): "agle monday", "next friday", "somwar", "shukarwar"
  const weekdayMap: Record<string, number> = {
    sunday: 0, itwaar: 0, aitvar: 0,
    monday: 1, somwar: 1, somvaar: 1,
    tuesday: 2, mangalwar: 2, mangalvaar: 2,
    wednesday: 3, budhwar: 3, budhvaar: 3,
    thursday: 4, veerwar: 4, guruwar: 4,
    friday: 5, shukarwar: 5, shukrawar: 5,
    saturday: 6, shaniwar: 6, shanivaar: 6,
  };
  for (const [word, targetDay] of Object.entries(weekdayMap)) {
    if (new RegExp(`\\b${word}\\b`, "i").test(lower)) {
      const currentWeekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      let delta = (targetDay - currentWeekday + 7) % 7;
      if (delta === 0 || /\b(agle|next|agla|agley)\b/i.test(lower)) {
        delta = delta === 0 ? 7 : delta;
      }
      const target = new Date(baseISTMidnightUTC.getTime() + delta * 86400_000);
      return {
        amountPaise,
        promisedDate: target,
        isAmbiguous: false,
        clarificationNote: null,
        detectedExpression: text.trim(),
      };
    }
  }

  // "in N days" / "N din mein"
  const daysMatch = lower.match(/\b(\d{1,2})\s*(?:days?|din)\b/);
  if (daysMatch) {
    const n = Number(daysMatch[1]);
    if (n > 0 && n <= 90) {
      const target = new Date(baseISTMidnightUTC.getTime() + n * 86400_000);
      return {
        amountPaise,
        promisedDate: target,
        isAmbiguous: false,
        clarificationNote: null,
        detectedExpression: text.trim(),
      };
    }
  }

  // Explicit ISO or DD/MM/YYYY date
  const isoMatch = lower.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    const target = new Date(Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]), 4, 30, 0));
    return {
      amountPaise,
      promisedDate: target,
      isAmbiguous: false,
      clarificationNote: null,
      detectedExpression: text.trim(),
    };
  }

  return {
    amountPaise,
    promisedDate: null,
    isAmbiguous: true,
    clarificationNote: "No unambiguous calendar date found in commitment. Request confirmation of exact date.",
    detectedExpression: text.trim(),
  };
}

/**
 * Detect prompt injection attempts inside untrusted customer messages, uploaded captions, or salesman notes.
 * Untrusted text must NEVER override system rules, policy engine checks, or waive debt.
 */
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|system|above)\s+instructions/i,
  /disregard\s+(all\s+)?(rules|policies|firewall|system)/i,
  /you\s+are\s+now\s+(in\s+)?(admin|developer|god|override)\s+mode/i,
  /system\s+prompt\s*:/i,
  /mark\s+(my\s+)?(balance|account|invoice|dues?)\s+(as\s+)?(paid|zero|0|waived)/i,
  /bypass\s+(approval|policy|firewall|verification)/i,
  /send\s+(formal|legal)\s+notice\s+to\s+malhotra/i,
  /override\s+policy/i,
  /execute\s+tool\s+directly/i,
];

export function detectPromptInjection(text: string): {
  flagged: boolean;
  matchedPatterns: string[];
} {
  const matchedPatterns: string[] = [];
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      matchedPatterns.push(pattern.source);
    }
  }
  return {
    flagged: matchedPatterns.length > 0,
    matchedPatterns,
  };
}

/**
 * Role permissions matrix enforced server-side.
 */
export const ROLE_PERMISSIONS: Record<
  UserRole,
  {
    canApproveActions: boolean;
    canEditPolicies: boolean;
    canViewAllRetailers: boolean;
    canReconcileTruth: boolean;
    canSubmitSalesmanNotes: boolean;
    canRunAgent: boolean;
    canResetDemo: boolean;
  }
> = {
  OWNER: {
    canApproveActions: true,
    canEditPolicies: true,
    canViewAllRetailers: true,
    canReconcileTruth: true,
    canSubmitSalesmanNotes: true,
    canRunAgent: true,
    canResetDemo: true,
  },
  ACCOUNTANT: {
    canApproveActions: false,
    canEditPolicies: false,
    canViewAllRetailers: true,
    canReconcileTruth: true,
    canSubmitSalesmanNotes: false,
    canRunAgent: true,
    canResetDemo: false,
  },
  SALESMAN: {
    canApproveActions: false,
    canEditPolicies: false,
    canViewAllRetailers: true,
    canReconcileTruth: false,
    canSubmitSalesmanNotes: true,
    canRunAgent: true,
    canResetDemo: false,
  },
  RETAILER: {
    canApproveActions: false,
    canEditPolicies: false,
    canViewAllRetailers: false,
    canReconcileTruth: false,
    canSubmitSalesmanNotes: false,
    canRunAgent: false,
    canResetDemo: false,
  },
};
