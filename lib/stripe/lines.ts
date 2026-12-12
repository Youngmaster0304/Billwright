import { eq } from "drizzle-orm";
import type Stripe from "stripe";
import { getDb } from "@/db/client";
import { stripeObjects, billingPlans } from "@/db/schema";
import type { Terms } from "@/lib/extract/schema";

export type LineMapping = { key: string; clauseLabel: string | null };

/** Maps Stripe price ids to our line keys using the plan's recorded stripe_objects. */
export async function priceMapping(contractId: string, planVersion?: number): Promise<Map<string, LineMapping>> {
  const db = getDb();
  const plan = await db.query.billingPlans.findFirst({
    where: eq(billingPlans.contractId, contractId),
    orderBy: (t, { desc }) => [desc(t.version)],
  });
  const map = new Map<string, LineMapping>();
  if (!plan) return map;
  if (planVersion !== undefined && plan.version !== planVersion) return map;
  const rows = await db.select().from(stripeObjects).where(eq(stripeObjects.planId, plan.id));
  for (const row of rows) {
    if (row.kind.startsWith("price_platform")) map.set(row.stripeId, { key: "platform_fee", clauseLabel: row.clauseLabel });
    if (row.kind.startsWith("price_") && !row.kind.startsWith("price_platform")) {
      map.set(row.stripeId, { key: `usage:${row.kind.slice("price_".length)}`, clauseLabel: row.clauseLabel });
    }
  }
  return map;
}

export function mapFromTerms(terms: Terms, provisioned: {
  feePriceIds: string[];
  usagePriceIds: Record<string, string>;
}): Map<string, LineMapping> {
  const map = new Map<string, LineMapping>();
  provisioned.feePriceIds.forEach((id, i) =>
    map.set(id, { key: "platform_fee", clauseLabel: terms.platform_fee_phases[i]?.source.clause_label ?? null }),
  );
  for (const meter of terms.meters) {
    const id = provisioned.usagePriceIds[meter.key];
    if (id) map.set(id, { key: `usage:${meter.key}`, clauseLabel: meter.source.clause_label });
  }
  return map;
}

type LineWithPricing = {
  pricing?: { price_details?: { price?: string } };
  price?: { id?: string } | string;
};

export function priceIdOf(line: Stripe.InvoiceLineItem): string | undefined {
  const l = line as unknown as LineWithPricing;
  if (l.pricing?.price_details?.price) return l.pricing.price_details.price;
  if (typeof l.price === "string") return l.price;
  return l.price?.id;
}

export type GroupedLine = {
  lineKey: string;
  description: string;
  amountCents: number;
  clauseLabel: string | null;
  stripeLineIds: string[];
};

/** Collapses Stripe's per-tier usage lines into one line per meter. */
export function groupInvoiceLines(
  lines: Stripe.InvoiceLineItem[],
  mapping: Map<string, LineMapping>,
): GroupedLine[] {
  const byKey = new Map<string, GroupedLine>();
  for (const line of lines) {
    const priceId = priceIdOf(line);
    const mapped = priceId ? mapping.get(priceId) : undefined;
    const key = mapped?.key ?? (line.amount === 0 ? "zero" : `other:${line.id}`);
    const existing = byKey.get(key);
    if (existing) {
      existing.amountCents += line.amount;
      existing.stripeLineIds.push(line.id);
      if (line.description) existing.description += ` + ${line.description}`;
    } else {
      byKey.set(key, {
        lineKey: key,
        description: line.description ?? key,
        amountCents: line.amount,
        clauseLabel: mapped?.clauseLabel ?? null,
        stripeLineIds: [line.id],
      });
    }
  }
  return [...byKey.values()].filter((l) => l.amountCents !== 0 || l.lineKey === "platform_fee");
}
