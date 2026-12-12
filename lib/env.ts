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
  NVIDIA_API_KEY: z.string().optional().default(""),
  NVIDIA_BASE_URL: z.string().optional().default("https://integrate.api.nvidia.com/v1"),
  NVIDIA_MODEL: z.string().optional().default(""),
  GEMINI_API_KEY: z.string().optional().default(""),
  GEMINI_BASE_URL: z.string().optional().default("https://generativelanguage.googleapis.com/v1beta/openai"),
  GEMINI_MODEL: z.string().optional().default("gemini-3.1-flash-lite"),
  GROQ_API_KEY: z.string().optional().default(""),
  GROQ_BASE_URL: z.string().optional().default("https://api.groq.com/openai/v1"),
  GROQ_MODEL: z.string().optional().default(""),
  LLM_PROVIDER_ORDER: z.string().optional().default("openrouter,nvidia,gemini,groq"),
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
  return getEnv().STRIPE_SECRET_KEY.trim().length > 0;
}

export function useRecordedExtraction(): boolean {
  return getEnv().USE_RECORDED_EXTRACTION.toLowerCase() === "true";
}

export type LlmTarget = {
  provider: "anthropic" | "openai-compatible";
  name: string;
  apiKey: string;
  baseUrl: string;
  model: string;
};

/**
 * Ordered LLM targets. Anthropic is used when its key exists (the documented
 * contract); otherwise the OpenAI-compatible chain is tried in the configured
 * order. Only providers with a key are returned.
 */
export function llmTargets(): LlmTarget[] {
  const env = getEnv();
  const targets: LlmTarget[] = [];
  if (env.ANTHROPIC_API_KEY.trim()) {
    targets.push({
      provider: "anthropic",
      name: "anthropic",
      apiKey: env.ANTHROPIC_API_KEY,
      baseUrl: "https://api.anthropic.com",
      model: env.ANTHROPIC_MODEL,
    });
  }
  const order = env.LLM_PROVIDER_ORDER.split(",").map((s) => s.trim().toLowerCase());
  const candidates: Record<string, LlmTarget | null> = {
    openrouter: env.OPENROUTER_API_KEY
      ? {
          provider: "openai-compatible",
          name: "openrouter",
          apiKey: env.OPENROUTER_API_KEY,
          baseUrl: env.OPENROUTER_BASE_URL,
          model: env.OPENROUTER_MODEL,
        }
      : null,
    nvidia: env.NVIDIA_API_KEY
      ? {
          provider: "openai-compatible",
          name: "nvidia",
          apiKey: env.NVIDIA_API_KEY,
          baseUrl: env.NVIDIA_BASE_URL,
          model: env.NVIDIA_MODEL,
        }
      : null,
    gemini: env.GEMINI_API_KEY
      ? {
          provider: "openai-compatible",
          name: "gemini",
          apiKey: env.GEMINI_API_KEY,
          baseUrl: env.GEMINI_BASE_URL,
          model: env.GEMINI_MODEL,
        }
      : null,
    groq: env.GROQ_API_KEY
      ? {
          provider: "openai-compatible",
          name: "groq",
          apiKey: env.GROQ_API_KEY,
          baseUrl: env.GROQ_BASE_URL,
          model: env.GROQ_MODEL,
        }
      : null,
  };
  for (const key of order) {
    const target = candidates[key];
    if (target && target.model) targets.push(target);
  }
  return targets;
}
