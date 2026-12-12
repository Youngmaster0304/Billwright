import Stripe from "stripe";
import { getEnv, isStripeConfigured } from "@/lib/env";

let client: Stripe | null = null;

export class StripeNotConfiguredError extends Error {
  constructor() {
    super("Stripe is not configured. Set STRIPE_SECRET_KEY to a sandbox test key.");
    this.name = "StripeNotConfiguredError";
  }
}

export function getStripe(): Stripe {
  if (!isStripeConfigured()) throw new StripeNotConfiguredError();
  if (!client) {
    client = new Stripe(getEnv().STRIPE_SECRET_KEY, {
      appInfo: { name: "billwright", version: "1.0.0" },
      maxNetworkRetries: 2,
      timeout: 60_000,
    });
  }
  return client;
}

/** Deterministic idempotency key per contract/version/object. */
export function idempotencyKey(contractId: string, planVersion: number, ...parts: string[]): string {
  return [`billwright`, contractId, `v${planVersion}`, ...parts].join(":");
}

export function slugEmail(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `billing+${slug || "customer"}@example.com`;
}
