import type Stripe from "stripe";
import type { Terms } from "@/lib/extract/schema";
import { expectedInvoices, type Invoice as CalcInvoice, type UsageByMonth } from "@/lib/calc/invoice";
import { getStripe } from "./client";
import { provisionBilling, meterEventName, type ProvisionOptions, type Provisioned } from "./provision";

export type InjectedError = "tier_boundary" | "ramp_month" | "credit_scope";

export type StripeInvoiceLine = {
  stripeLineId: string;
  description: string;
  amountCents: number;
  lineKey: string;
  clauseLabel: string | null;
};

export type SimInvoice = {
  index: number;
  stripeInvoiceId: string;
  status: string;
  totalCents: number;
  hostedUrl: string | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  lines: StripeInvoiceLine[];
};

export type DiffLine = {
  invoiceIndex: number;
  lineKey: string;
  expectedCents: number;
  stripeCents: number;
  clauseLabel: string | null;
  matched: boolean;
};

export type SimulationResult = {
  passed: boolean;
  months: number;
  injectedError: InjectedError | null;
  invoices: SimInvoice[];
  diff: DiffLine[];
  notes: string[];
  provisioned: Provisioned;
  testClockId: string;
  keepClock: boolean;
};

function addMonths(d: Date, n: number): Date {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + n);
  return x;
}

function ts(d: Date): number {
  return Math.floor(d.getTime() / 1000);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The simulation clock starts at real "now", not at the contract start_date, so
 * the grant's contract-relative validity window must be shifted by the same
 * duration (e.g. 12 months from the simulated start). The calculator keeps using
 * contract months, so the credit amounts still have to agree month by month.
 */
export function simulatedCreditExpiry(terms: Terms, simulatedStart: Date): Date {
  const commit = terms.prepaid_commit;
  if (!commit) return addMonths(simulatedStart, terms.term_months);
  const from = new Date(`${commit.valid_from}T00:00:00Z`);
  const to = new Date(`${commit.valid_to}T00:00:00Z`);
  const months =
    (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth()) + 1;
  return addMonths(simulatedStart, Math.max(1, months));
}

/**
 * Error injection perturbs the terms handed to Stripe (never the calculator), so
 * the two independent paths disagree in a deterministic, explainable way.
 */
export function injectTerms(terms: Terms, injection: InjectedError): Terms {
  const copy = structuredClone(terms) as Terms;
  switch (injection) {
    case "tier_boundary": {
      const meter = copy.meters[0]!;
      const tierIndex = meter.tiers.findIndex((t) => t.up_to !== null);
      const tier = meter.tiers[tierIndex]!;
      if (tier.up_to !== null) {
        // Move the second tier's boundary down: the top tier starts earlier, so
        // high-volume months are under-billed relative to the contract.
        tier.up_to = Math.max(1, Math.floor(tier.up_to * 0.8));
      }
      return copy;
    }
    case "ramp_month": {
      const [first, second] = copy.platform_fee_phases;
      if (first && second && first.to_month !== null) {
        first.to_month = first.to_month + 1;
        second.from_month = second.from_month + 1;
      }
      return copy;
    }
    case "credit_scope":
      // Terms are unchanged; provisioning widens the grant to all prices.
      return copy;
  }
}

/** Maps a Stripe invoice to our line shape, collapsing graduated tier lines. */
export function convertInvoice(
  invoice: Stripe.Invoice,
  provisioned: Provisioned,
  feePriceIds: string[],
  terms: Terms,
): SimInvoice {
  const priceToKey = new Map<string, { key: string; clause: string }>();
  feePriceIds.forEach((id, i) => {
    const phase = terms.platform_fee_phases[i];
    priceToKey.set(id, { key: "platform_fee", clause: phase?.source.clause_label ?? "" });
  });
  for (const meter of terms.meters) {
    const priceId = provisioned.usagePriceIds[meter.key];
    if (priceId) priceToKey.set(priceId, { key: `usage:${meter.key}`, clause: meter.source.clause_label });
  }

  const byKey = new Map<string, StripeInvoiceLine>();
  for (const line of invoice.lines.data) {
    const priceId = priceIdOf(line);
    const mapped = priceId ? priceToKey.get(priceId) : undefined;
    const key = mapped?.key ?? `other:${line.id}`;
    const clause = mapped?.clause ?? null;
    const existing = byKey.get(key);
    if (existing) {
      existing.amountCents += line.amount;
      existing.description = `${existing.description} + ${line.description ?? "line"}`;
      existing.stripeLineId = `${existing.stripeLineId},${line.id}`;
    } else {
      byKey.set(key, {
        stripeLineId: line.id,
        description: line.description ?? key,
        amountCents: line.amount,
        lineKey: key,
        clauseLabel: clause,
      });
    }
  }

  // Prepaid credit grants do not appear as discount amounts on this API version:
  // they surface in total_pretax_credit_amounts and, most reliably, as the gap
  // between the line sum and the invoice total (no tax is configured). Use the
  // gap when present so the credit line agrees with the total Stripe charged.
  const discountCents = (invoice.total_discount_amounts ?? []).reduce((sum, d) => sum + d.amount, 0);
  const pretaxCreditCents = (invoice.total_pretax_credit_amounts ?? []).reduce(
    (sum, c) => sum + c.amount,
    0,
  );
  const linesSumCents = [...byKey.values()].reduce((sum, l) => sum + l.amountCents, 0);
  const impliedCreditCents = linesSumCents - invoice.total;
  const creditCents =
    impliedCreditCents > 0
      ? impliedCreditCents
      : Math.max(discountCents, pretaxCreditCents);
  if (creditCents > 0) {
    byKey.set("credit", {
      stripeLineId: `credit:${invoice.id}`,
      description: "Prepaid credit applied",
      amountCents: -creditCents,
      lineKey: "credit",
      clauseLabel: terms.prepaid_commit?.source.clause_label ?? null,
    });
  }

  return {
    index: 0,
    stripeInvoiceId: invoice.id,
    status: invoice.status ?? "unknown",
    totalCents: invoice.total,
    hostedUrl: invoice.hosted_invoice_url ?? null,
    periodStart: invoice.period_start ? new Date(invoice.period_start * 1000) : null,
    periodEnd: invoice.period_end ? new Date(invoice.period_end * 1000) : null,
    lines: [...byKey.values()].filter((l) => l.amountCents !== 0 || l.lineKey === "platform_fee"),
  };
}

type LineWithPricing = {
  pricing?: { price_details?: { price?: string } };
  price?: { id?: string } | string;
};

function priceIdOf(line: Stripe.InvoiceLineItem): string | undefined {
  const l = line as unknown as LineWithPricing; // Stripe's line type varies by API version
  if (l.pricing?.price_details?.price) return l.pricing.price_details.price;
  if (typeof l.price === "string") return l.price;
  return l.price?.id;
}

/** Compares expected calculator invoices with converted Stripe invoices. */
export function diffInvoices(expected: CalcInvoice[], actual: SimInvoice[]): DiffLine[] {
  const diffs: DiffLine[] = [];
  const count = Math.max(expected.length, actual.length);
  for (let i = 0; i < count; i++) {
    const exp = expected[i];
    const act = actual[i];
    const keys = new Set<string>();
    exp?.lines.forEach((l) => keys.add(l.key));
    act?.lines.forEach((l) => keys.add(l.lineKey));
    for (const key of keys) {
      const e = exp?.lines.find((l) => l.key === key);
      const a = act?.lines.find((l) => l.lineKey === key);
      const expectedCents = e?.amount_cents ?? 0;
      const stripeCents = a?.amountCents ?? 0;
      if (expectedCents === 0 && stripeCents === 0) continue;
      diffs.push({
        invoiceIndex: i + 1,
        lineKey: key,
        expectedCents,
        stripeCents,
        clauseLabel: e?.clause_label ?? a?.clauseLabel ?? null,
        matched: expectedCents === stripeCents,
      });
    }
    const expectedTotal = exp?.total_cents ?? 0;
    const stripeTotal = act?.totalCents ?? 0;
    diffs.push({
      invoiceIndex: i + 1,
      lineKey: "total",
      expectedCents: expectedTotal,
      stripeCents: stripeTotal,
      clauseLabel: null,
      matched: expectedTotal === stripeTotal,
    });
  }
  return diffs;
}

export type SimulateOptions = {
  contractId: string;
  planVersion: number;
  terms: Terms;
  usageByMonth: UsageByMonth;
  months: number;
  injectError?: InjectedError | null;
  onProgress?: (message: string) => void | Promise<void>;
  /** Called right after provisioning, before the slow month loop. */
  onProvisioned?: (p: Provisioned, testClockId: string) => void | Promise<void>;
};

async function pollClockReady(stripe: Stripe, clockId: string, label: string, note: (m: string) => void) {
  for (let i = 0; i < 240; i++) {
    const clock = await stripe.testHelpers.testClocks.retrieve(clockId);
    if (clock.status === "ready") return;
    if (i > 0 && i % 30 === 0) note(`Waiting for test clock (${label}) — ${i}s elapsed`);
    await sleep(1000);
  }
  throw new Error(`Test clock did not become ready while ${label}. Try again; Stripe clock advances are slow.`);
}

async function waitForMeterSummary(
  stripe: Stripe,
  meterId: string,
  customerId: string,
  expectedTotal: number,
  from: Date,
  to: Date,
): Promise<number> {
  let last = 0;
  for (let i = 0; i < 60; i++) {
    const summaries = await stripe.billing.meters.listEventSummaries(meterId, {
      customer: customerId,
      start_time: ts(new Date(from.getTime() - 86400_000)),
      end_time: ts(new Date(to.getTime() + 2 * 86400_000)),
    });
    last = summaries.data.reduce((sum, s) => sum + (s.aggregated_value ?? 0), 0);
    if (last >= expectedTotal) return last;
    await sleep(2000);
  }
  return last;
}

export async function simulateContract(options: SimulateOptions): Promise<SimulationResult> {
  const stripe = getStripe();
  const notes: string[] = [];
  const note = (m: string) => {
    notes.push(m);
    options.onProgress?.(m);
  };
  const injected = options.injectError ?? null;
  const provisionTerms = injected ? injectTerms(options.terms, injected) : options.terms;
  const months = options.months;

  // The clock must start in the recent past because meter events can be at most 35
  // days old; we simulate forward from here (see docs/KNOWN_LIMITS.md).
  const T0 = new Date(Date.now() - 5 * 60_000);
  const clock = await stripe.testHelpers.testClocks.create({
    frozen_time: ts(T0),
    name: `billwright ${options.contractId.slice(0, 8)} v${options.planVersion}`,
  });
  note(`Test clock ${clock.id} frozen at ${T0.toISOString()}`);

  let provisioned: Provisioned | null = null;
  let keepClock = false;
  try {
    const provisionOptions: ProvisionOptions = {
      contractId: options.contractId,
      planVersion: options.planVersion,
      terms: provisionTerms,
      testClockId: clock.id,
      startDate: T0,
      creditExpiresAt: simulatedCreditExpiry(options.terms, T0),
      creditScope: injected === "credit_scope" ? "all" : "metered",
    };
    provisioned = await provisionBilling(provisionOptions);
    note(`Provisioned customer ${provisioned.customerId}, schedule ${provisioned.scheduleId}`);
    await options.onProvisioned?.(provisioned, clock.id);

    const meterEventNames = new Map<string, string>();
    for (const meter of provisionTerms.meters) {
      meterEventNames.set(
        meter.key,
        meterEventName(options.contractId, options.planVersion, meter.key, clock.id),
      );
    }

    let cumulative: Record<string, number> = {};

    for (let m = 1; m <= months; m++) {
      const boundary = addMonths(T0, m - 1);
      if (m > 1) {
        note(`Advancing test clock to month ${m}`);
        await stripe.testHelpers.testClocks.advance(clock.id, { frozen_time: ts(boundary) });
        await pollClockReady(stripe, clock.id, `advancing to month ${m}`, note);
      }

      const usage = options.usageByMonth[m] ?? {};
      for (const meter of provisionTerms.meters) {
        const value = usage[meter.key] ?? 0;
        if (value <= 0) continue;
        const identifier = `${options.contractId.slice(0, 12)}-${options.planVersion}-${meter.key}-${m}-${clock.id.replace(/[^a-zA-Z0-9]/g, "").slice(-8).toLowerCase()}`;
        await stripe.billing.meterEvents.create({
          event_name: meterEventNames.get(meter.key)!,
          identifier,
          payload: { value: String(value), stripe_customer_id: provisioned.customerId },
          timestamp: ts(boundary),
        });
        cumulative = { ...cumulative, [meter.key]: (cumulative[meter.key] ?? 0) + value };
        note(`Reported ${value.toLocaleString("en-US")} ${meter.unit_label} for month ${m}`);
      }

      for (const meter of provisionTerms.meters) {
        const total = cumulative[meter.key] ?? 0;
        if (total <= 0) continue;
        const meterId = provisioned.meterIds[meter.key]!;
        const seen = await waitForMeterSummary(
          stripe,
          meterId,
          provisioned.customerId,
          total,
          T0,
          addMonths(T0, m),
        );
        if (seen < total) {
          note(`Warning: meter aggregation shows ${seen} of ${total} units for ${meter.key}; the diff will reflect Stripe`);
        }
      }

      // Preview the next invoice before crossing the boundary (spec: read previews).
      if (m < months) {
        try {
          const preview = await stripe.invoices.createPreview({
            customer: provisioned.customerId,
            subscription: await subscriptionIdOf(stripe, provisioned.scheduleId),
          });
          note(`Preview before invoice ${m + 1}: ${preview.total} cents`);
        } catch (err) {
          note(`Preview unavailable before invoice ${m + 1}: ${err instanceof Error ? err.message : "error"}`);
        }
      }
    }

    note(`Advancing test clock to final boundary (month ${months + 1})`);
    await stripe.testHelpers.testClocks.advance(clock.id, {
      frozen_time: ts(addMonths(T0, months)),
    });
    await pollClockReady(stripe, clock.id, "final boundary", note);

    // Invoices may be briefly delayed after the clock is ready.
    const expectedCount = months + 1;
    let invoices: Stripe.Invoice[] = [];
    for (let i = 0; i < 90; i++) {
      const list = await stripe.invoices.list({
        customer: provisioned.customerId,
        limit: 20,
        expand: ["data.lines", "data.total_discount_amounts"],
      });
      invoices = list.data
        .filter((inv) => inv.status !== "void" && inv.status !== "uncollectible")
        .sort((a, b) => a.created - b.created);
      if (invoices.length >= expectedCount) break;
      await sleep(2000);
    }

    const relevant = invoices.slice(0, expectedCount);
    const actual: SimInvoice[] = relevant.map((inv, i) => ({
      ...convertInvoice(inv, provisioned!, provisioned!.feePriceIds, options.terms),
      index: i + 1,
    }));
    if (actual.length < expectedCount) {
      note(`Stripe returned ${actual.length} of ${expectedCount} expected invoices`);
    }

    const expected = expectedInvoices(options.terms, options.usageByMonth, expectedCount);
    const diff = diffInvoices(expected, actual);
    const passed = diff.every((d) => d.matched) && actual.length === expectedCount;
    keepClock = passed;
    note(passed ? "All lines match the independent calculator." : "Verification blocked: lines differ.");

    return {
      passed,
      months,
      injectedError: injected,
      invoices: actual,
      diff,
      notes,
      provisioned,
      testClockId: clock.id,
      keepClock,
    };
  } finally {
    if (!keepClock) {
      try {
        await stripe.testHelpers.testClocks.del(clock.id);
        notes.push("Test clock deleted.");
      } catch (err) {
        notes.push(`Test clock cleanup failed: ${err instanceof Error ? err.message : "error"}`);
      }
    } else {
      notes.push("Test clock kept alive so the buyer portal can use the real invoices (see KNOWN_LIMITS).");
    }
  }
}

async function subscriptionIdOf(stripe: Stripe, scheduleId: string): Promise<string> {
  const schedule = await stripe.subscriptionSchedules.retrieve(scheduleId);
  const sub = schedule.subscription;
  if (!sub) throw new Error("Schedule has no subscription yet");
  return typeof sub === "string" ? sub : sub.id;
}

export { addMonths };
