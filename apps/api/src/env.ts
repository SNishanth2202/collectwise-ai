import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });
dotenv.config({ path: path.resolve(process.cwd(), ".env") });

const EnvSchema = z.object({
  DATABASE_URL: z.string().default("file:../data/collectwise.db"),
  PORT: z.coerce.number().int().positive().default(4000),
  WEB_URL: z.string().default("http://localhost:5173"),
  JWT_SECRET: z.string().min(8).default("collectwise-local-dev-secret-change-in-production"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  EVE_RUNTIME_MODE: z.enum(["auto", "eve", "local"]).default("auto"),
  EVE_BASE_URL: z.string().trim().default("http://127.0.0.1:2000"),
  EVE_BEARER_TOKEN: z.string().optional().default(""),
  EVE_AGENT_MODEL: z.string().optional().default("openai/gpt-4o-mini"),
  AI_GATEWAY_API_KEY: z.string().optional().default(""),
  OPENAI_API_KEY: z.string().optional().default(""),
  ENABLE_REAL_WHATSAPP: z.enum(["true", "false"]).default("false"),
  WHATSAPP_APP_SECRET: z.string().optional().default(""),
  ENABLE_RAZORPAY_TEST_MODE: z.enum(["true", "false"]).default("false"),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(""),
  ENABLE_ACCOUNTING_SYNC: z.enum(["true", "false"]).default("false"),
});

export const env = EnvSchema.parse(process.env);

export function getRuntimeCapabilities(eveServerReachable = false) {
  const nodeMajor = Number(process.versions.node.split(".")[0] || 0);
  const hasApiKey = Boolean(
    env.AI_GATEWAY_API_KEY || env.OPENAI_API_KEY || process.env.VERCEL_OIDC_TOKEN
  );
  const eveServerConfigured = Boolean(env.EVE_BASE_URL);
  const canRunNativeEve =
    eveServerConfigured && eveServerReachable && hasApiKey && env.EVE_RUNTIME_MODE !== "local";

  return {
    nodeVersion: process.version,
    nodeMajor,
    eveSupportedNode: nodeMajor >= 24,
    hasModelApiKey: hasApiKey,
    eveServerConfigured,
    eveServerReachable,
    activeRuntimeMode: canRunNativeEve && env.EVE_RUNTIME_MODE !== "local" ? "EVE_RUNTIME" : "LOCAL_DEMO_ADAPTER",
    blockerNote: canRunNativeEve
      ? null
      : env.EVE_RUNTIME_MODE === "local"
      ? "EVE_RUNTIME_MODE=local; using the database-backed Local Demo Adapter."
      : !eveServerConfigured || !eveServerReachable
      ? `Eve server is not reachable at ${env.EVE_BASE_URL}. Start it with npm run dev:eve under Node.js 24 or newer.`
      : !hasApiKey
      ? "No OpenAI or AI Gateway credential is configured for the Eve GPT-4o-mini model."
      : `Eve is unavailable in the current runtime (API process ${process.version}).`,
    adapters: {
      realWhatsAppEnabled: env.ENABLE_REAL_WHATSAPP === "true",
      razorpayTestModeEnabled: env.ENABLE_RAZORPAY_TEST_MODE === "true",
      accountingSyncEnabled: env.ENABLE_ACCOUNTING_SYNC === "true",
    },
  };
}

export async function probeEveServer(timeoutMs = 1200): Promise<boolean> {
  if (!env.EVE_BASE_URL) return false;
  try {
    const { Client } = await import("eve/client");
    const auth = env.EVE_BEARER_TOKEN
      ? { bearer: env.EVE_BEARER_TOKEN }
      : process.env.VERCEL_OIDC_TOKEN
      ? { vercelOidc: { token: process.env.VERCEL_OIDC_TOKEN } }
      : undefined;
    const client = new Client({
      baseUrl: env.EVE_BASE_URL.replace(/\/$/, ""),
      ...(auth ? { auth } : {}),
    });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await client.fetch("/eve/v1/health", { signal: controller.signal });
      return response.ok;
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    return false;
  }
}
