import crypto from "node:crypto";
import { env } from "../env.js";

/**
 * Verify HMAC-SHA256 webhook signature (used for optional WhatsApp Cloud API & Razorpay test mode).
 */
export function verifyHmacSha256Signature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string,
  prefix = ""
): boolean {
  if (!signatureHeader || !secret) return false;
  const expected =
    prefix + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  if (signatureHeader.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(signatureHeader), Buffer.from(expected));
}

export async function dispatchWhatsAppAdapter(params: {
  toPhone: string;
  body: string;
  isSimulatedDefault: boolean;
}) {
  if (env.ENABLE_REAL_WHATSAPP !== "true" || params.isSimulatedDefault) {
    return {
      mode: "SIMULATED" as const,
      delivered: true,
      externalMessageId: `sim-wa-${crypto.randomUUID()}`,
      note: "Real WhatsApp Cloud API disabled by default; stored in Communication Simulator.",
    };
  }
  return {
    mode: "WHATSAPP_CLOUD_ADAPTER_READY" as const,
    delivered: false,
    externalMessageId: null,
    note: "WhatsApp Cloud API flag enabled; configure WHATSAPP_CLOUD_API_TOKEN and WHATSAPP_PHONE_NUMBER_ID for live delivery.",
  };
}

export function createTestPaymentLink(params: {
  retailerCode: string;
  retailerName: string;
  amountPaise: number;
  referenceId: string;
  portalToken: string;
}) {
  const isTestConfigured = env.ENABLE_RAZORPAY_TEST_MODE === "true";
  return {
    mode: isTestConfigured ? "RAZORPAY_TEST_MODE" : "LOCAL_UPI_SIMULATOR",
    amountPaise: params.amountPaise,
    upiIntentUrl: `upi://pay?pa=singhfmcg@okaxis&pn=Singh%20FMCG%20Ludhiana&am=${(params.amountPaise / 100).toFixed(2)}&tn=${encodeURIComponent(`AR-${params.retailerCode}-${params.referenceId}`)}`,
    testCheckoutUrl: `${env.WEB_URL}/portal?token=${encodeURIComponent(params.portalToken)}&payRef=${encodeURIComponent(params.referenceId)}`,
    disclaimer: "Test/simulated payment link only — no real funds are charged.",
  };
}
