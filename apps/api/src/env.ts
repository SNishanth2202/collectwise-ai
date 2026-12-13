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
  EVE_BASE_URL: z.string().optional().default(""),
  EVE_AGENT_MODEL: z.string().optional().default("openai/gpt-4o-mini"),
  AI_GATEWAY_API_KEY: z.string().optional().default(""),
  OPENAI_API_KEY: z.string().optional().default(""),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  ENABLE_REAL_WHATSAPP: z.enum(["true", "false"]).default("false"),
  WHATSAPP_APP_SECRET: z.string().optional().default(""),
  ENABLE_RAZORPAY_TEST_MODE: z.enum(["true", "false"]).default("false"),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(""),
  ENABLE_ACCOUNTING_SYNC: z.enum(["true", "false"]).default("false"),
});

export const env = EnvSchema.parse(process.env);

export function getRuntimeCapabilities() {
  const nodeMajor = Number(process.versions.node.split(".")[0] || 0);
  const hasApiKey = Boolean(env.AI_GATEWAY_API_KEY || env.OPENAI_API_KEY || env.ANTHROPIC_API_KEY);
  const eveServerConfigured = Boolean(env.EVE_BASE_URL);
  const canRunNativeEve = nodeMajor >= 24 && (hasApiKey || eveServerConfigured);

  return {
    nodeVersion: process.version,
    nodeMajor,
    eveSupportedNode: nodeMajor >= 24,
    hasModelApiKey: hasApiKey,
    eveServerConfigured,
    activeRuntimeMode: canRunNativeEve && env.EVE_RUNTIME_MODE !== "local" ? "EVE_RUNTIME" : "LOCAL_DEMO_ADAPTER",
    blockerNote:
      nodeMajor < 24
        ? `Eve CLI 1.11.0 enforces Node >= 24 (running ${process.version}); running explicitly labeled Local Demo Adapter with identical deterministic tools.`
        : !hasApiKey && !eveServerConfigured
        ? "No external LLM API key (AI_GATEWAY_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY) configured; running Local Demo Adapter."
        : null,
    adapters: {
      realWhatsAppEnabled: env.ENABLE_REAL_WHATSAPP === "true",
      razorpayTestModeEnabled: env.ENABLE_RAZORPAY_TEST_MODE === "true",
      accountingSyncEnabled: env.ENABLE_ACCOUNTING_SYNC === "true",
    },
  };
}
