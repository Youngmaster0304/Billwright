import { z } from "zod";

/**
 * Environment access with the hackathon's hard safety rule:
 * the app refuses to start if a live Stripe key is present.
 */

export class LiveKeyError extends Error {}

const RawEnv = z.object({
  STRIPE_SECRET_KEY: z.string().optional().default(""),
  STRIPE_WEBHOOK_SECRET: z.string().optional().default(""),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  ANTHROPIC_MODEL: z.string().optional().default("claude-sonnet-5-5"),
  OPENROUTER_API_KEY: z.string().optional().default(""),
  OPENROUTER_BASE_URL: z.string().optional().default("https://openrouter.ai/api/v1"),
  OPENROUTER_MODEL: z.string().optional().default(""),
  GEMINI_API_KEY: z.string().optional().default(""),
  GEMINI_MODEL: z.string().optional().default(""),
  DATABASE_URL: z
    .string()
    .optional()
    .default("postgres://billwright:billwright@localhost:5433/billwright"),
  APP_URL: z.string().optional().default("http://localhost:3000"),
  USE_RECORDED_EXTRACTION: z.string().optional().default("false"),
});

export type AppEnv = z.infer<typeof RawEnv>;

let cached: AppEnv | null = null;

export function assertTestMode(key: string): void {
  if (key.startsWith("sk_live_") || key.startsWith("rk_live_")) {
    throw new LiveKeyError(
      "Refusing to start: STRIPE_SECRET_KEY is a live key. Billwright runs in test mode only.",
    );
  }
}

export function getEnv(): AppEnv {
  if (cached) return cached;
  const parsed = RawEnv.parse(process.env);
  assertTestMode(parsed.STRIPE_SECRET_KEY);
  cached = parsed;
  return cached;
}

/** True when a real Stripe test key is configured. Otherwise the app uses the offline gateway. */
export function isStripeConfigured(): boolean {
  const key = getEnv().STRIPE_SECRET_KEY.trim();
  return key.length > 0;
}

export function useRecordedExtraction(): boolean {
  return getEnv().USE_RECORDED_EXTRACTION.toLowerCase() === "true";
}

/** Which LLM provider the extractor will use. */
export function llmProvider(): "anthropic" | "openrouter" | "none" {
  const env = getEnv();
  if (env.ANTHROPIC_API_KEY.trim()) return "anthropic";
  if (env.OPENROUTER_API_KEY.trim()) return "openrouter";
  return "none";
}
