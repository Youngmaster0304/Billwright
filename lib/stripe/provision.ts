import type Stripe from "stripe";
import type { Terms } from "@/lib/extract/schema";
import { getStripe, idempotencyKey, slugEmail } from "./client";

/**
 * Provisions Stripe billing objects from verified terms.
 *
 * Every write carries an idempotency key derived from contract id + plan version +
 * object kind, so retries never duplicate customers, prices, meters or schedules.
 */

export type Provisioned = {
  customerId: string;
  meterIds: Record<string, string>;
  feeProductId: string;
  feePriceIds: string[]; // one per platform fee phase
  meterProductIds: Record<string, string>;
  usagePriceIds: Record<string, string>; // keyed by meter key
  scheduleId: string;
  creditGrantId: string | null;
};

export type ProvisionOptions = {
  contractId: string;
  planVersion: number;
  /** Freeze billing into a test clock. */
  testClockId?: string;
  /** Override the schedule start (test clock time). Defaults to terms.start_date. */
  startDate?: Date;
  /** Perturbed terms for error injection; defaults to the verified terms. */
  terms: Terms;
  /**
   * Expiry for the prepaid grant. The simulation starts at real "now", so the
   * contract-relative validity windows must be shifted onto the simulated clock.
   */
  creditExpiresAt?: Date;
  /** "metered" (default) or "all" — used by the credit_scope injection. */
  creditScope?: "metered" | "all";
  /** Skip the prepaid grant entirely (also used by injection). */
  skipCredit?: boolean;
};

const MONTH_SECONDS = 30 * 86400;

/**
 * Meter event names are account-global and stay active after a test clock is
 * deleted, so simulated runs must namespace by clock. Keep this the single
 * source of truth — the simulator reports events under the same name.
 */
export function meterEventName(
  contractId: string,
  planVersion: number,
  meterKey: string,
  testClockId?: string,
): string {
  const base = `billwright_${contractId.replace(/-/g, "").slice(0, 20)}_v${planVersion}_${meterKey}`;
  if (!testClockId) return base;
  const suffix = testClockId.replace(/[^a-zA-Z0-9]/g, "").slice(-10).toLowerCase();
  return `${base}_${suffix}`;
}

function isoSeconds(d: Date): number {
  return Math.floor(d.getTime() / 1000);
}

function monthCount(from: number, toExclusive: number): number {
  return Math.max(1, toExclusive - from);
}

export async function provisionBilling(options: ProvisionOptions): Promise<Provisioned> {
  const stripe = getStripe();
  const { contractId, planVersion, terms } = options;
  // Scope keys to the test clock when simulating: each run freezes a new clock,
  // so identical keys with different clock/start parameters would be rejected.
  const key = (...parts: string[]) =>
    idempotencyKey(contractId, planVersion, ...(options.testClockId ? [options.testClockId] : []), ...parts);
  const start = options.startDate ?? new Date(`${terms.start_date}T00:00:00Z`);

  const customer = await stripe.customers.create(
    {
      name: terms.customer_name,
      email: slugEmail(terms.customer_name),
      address: {
        line1: "Maximilianstrasse 12",
        city: "Munich",
        postal_code: "80539",
        country: "DE",
      },
      // The sandbox account is registered in India: export invoices require a
      // customer name and address before they can be finalized.
      shipping: undefined,
      description: `Billwright customer for contract ${contractId}`,
      metadata: { billwright_contract_id: contractId, billwright_plan_version: String(planVersion) },
      ...(options.testClockId ? { test_clock: options.testClockId } : {}),
    },
    { idempotencyKey: key("customer") },
  );

  const feeProduct = await stripe.products.create(
    {
      name: `${terms.vendor_name} platform`,
      metadata: { billwright_kind: "platform_fee" },
    },
    { idempotencyKey: key("product", "platform") },
  );

  const feePriceIds: string[] = [];
  for (const [index, phase] of terms.platform_fee_phases.entries()) {
    const price = await stripe.prices.create(
      {
        currency: terms.currency,
        product: feeProduct.id,
        unit_amount: phase.monthly_cents,
        recurring: { interval: "month" },
        nickname: `Platform fee phase ${index + 1}`,
        metadata: { clause_label: phase.source.clause_label },
      },
      { idempotencyKey: key("price", "platform", String(index)) },
    );
    feePriceIds.push(price.id);
  }

  const meterIds: Record<string, string> = {};
  const meterProductIds: Record<string, string> = {};
  const usagePriceIds: Record<string, string> = {};

  for (const meter of terms.meters) {
    const stripeMeter = await stripe.billing.meters.create(
      {
        display_name: `${terms.vendor_name} ${meter.display_name}`,
        event_name: meterEventName(contractId, planVersion, meter.key, options.testClockId),
        default_aggregation: { formula: "sum" },
        customer_mapping: { type: "by_id", event_payload_key: "stripe_customer_id" },
        value_settings: { event_payload_key: "value" },
      },
      { idempotencyKey: key("meter", meter.key) },
    );
    meterIds[meter.key] = stripeMeter.id;

    const product = await stripe.products.create(
      {
        name: `${terms.vendor_name} ${meter.display_name}`,
        unit_label: meter.unit_label,
        metadata: { billwright_meter_key: meter.key },
      },
      { idempotencyKey: key("product", "meter", meter.key) },
    );
    meterProductIds[meter.key] = product.id;

    const price = await stripe.prices.create(
      {
        currency: terms.currency,
        product: product.id,
        billing_scheme: "tiered",
        tiers_mode: "graduated",
        recurring: { interval: "month", usage_type: "metered", meter: stripeMeter.id },
        tiers: meter.tiers.map((t) => ({
          up_to: t.up_to === null ? ("inf" as const) : t.up_to,
          unit_amount_decimal: t.unit_price_cents_decimal,
        })),
        metadata: { clause_label: meter.source.clause_label },
      },
      { idempotencyKey: key("price", "meter", meter.key) },
    );
    usagePriceIds[meter.key] = price.id;
  }

  // One schedule phase per platform fee phase. The metered price rides along so
  // usage is billed in arrears on every invoice.
  const phases: Stripe.SubscriptionScheduleCreateParams.Phase[] = [];
  for (const [index, phase] of terms.platform_fee_phases.entries()) {
    const isLast = index === terms.platform_fee_phases.length - 1;
    const phaseMonths = isLast
      ? monthCount(phase.from_month, termEndMonth(terms) + 1)
      : monthCount(phase.from_month, phase.to_month! + 1);
    phases.push({
      items: [
        { price: feePriceIds[index]!, quantity: 1 },
        ...terms.meters.map((m) => ({ price: usagePriceIds[m.key]! })),
      ],
      duration: { interval: "month", interval_count: phaseMonths },
      metadata: { billwright_phase: String(index + 1) },
    });
  }

  const schedule = await stripe.subscriptionSchedules.create(
    {
      customer: customer.id,
      start_date: isoSeconds(start),
      end_behavior: "cancel",
      default_settings: {
        collection_method: "send_invoice",
        invoice_settings: { days_until_due: terms.payment_terms_days },
      },
      phases,
      metadata: { billwright_contract_id: contractId, billwright_plan_version: String(planVersion) },
    },
    { idempotencyKey: key("schedule") },
  );

  let creditGrantId: string | null = null;
  if (terms.prepaid_commit && !options.skipCredit) {
    const grant = await stripe.billing.creditGrants.create(
      {
        customer: customer.id,
        amount: {
          type: "monetary",
          monetary: { value: terms.prepaid_commit.amount_cents, currency: terms.currency },
        },
        applicability_config:
          options.creditScope === "all"
            ? ({ scope: { price_type: "all" } } as unknown as Stripe.Billing.CreditGrantCreateParams.ApplicabilityConfig)
            : { scope: { price_type: "metered" } },
        category: "promotional",
        name: `Prepaid commit (${terms.prepaid_commit.source.clause_label})`,
        expires_at: isoSeconds(
          options.creditExpiresAt ?? new Date(`${terms.prepaid_commit.valid_to}T23:59:59Z`),
        ),
        metadata: { billwright_kind: "prepaid_commit" },
      },
      { idempotencyKey: key("credit_grant") },
    );
    creditGrantId = grant.id;
  }

  return {
    customerId: customer.id,
    meterIds,
    feeProductId: feeProduct.id,
    feePriceIds,
    meterProductIds,
    usagePriceIds,
    scheduleId: schedule.id,
    creditGrantId,
  };
}

function termEndMonth(terms: Terms): number {
  return Math.max(terms.term_months, ...terms.platform_fee_phases.map((p) => p.from_month));
}

/** Records each Stripe object against the plan with the clause that justifies it. */
export function stripeObjectRows(planId: string, terms: Terms, p: Provisioned) {
  const rows: Array<{ planId: string; kind: string; stripeId: string; clauseLabel: string }> = [
    { planId, kind: "customer", stripeId: p.customerId, clauseLabel: "1. Parties" },
    { planId, kind: "product_platform", stripeId: p.feeProductId, clauseLabel: terms.platform_fee_phases[0]!.source.clause_label },
    { planId, kind: "schedule", stripeId: p.scheduleId, clauseLabel: terms.platform_fee_phases[0]!.source.clause_label },
  ];
  terms.platform_fee_phases.forEach((phase, i) => {
    rows.push({
      planId,
      kind: `price_platform_${i + 1}`,
      stripeId: p.feePriceIds[i]!,
      clauseLabel: phase.source.clause_label,
    });
  });
  for (const meter of terms.meters) {
    rows.push({ planId, kind: `meter_${meter.key}`, stripeId: p.meterIds[meter.key]!, clauseLabel: meter.source.clause_label });
    rows.push({
      planId,
      kind: `product_${meter.key}`,
      stripeId: p.meterProductIds[meter.key]!,
      clauseLabel: meter.source.clause_label,
    });
    rows.push({
      planId,
      kind: `price_${meter.key}`,
      stripeId: p.usagePriceIds[meter.key]!,
      clauseLabel: meter.source.clause_label,
    });
  }
  if (p.creditGrantId && terms.prepaid_commit) {
    rows.push({
      planId,
      kind: "credit_grant",
      stripeId: p.creditGrantId,
      clauseLabel: terms.prepaid_commit.source.clause_label,
    });
  }
  return rows;
}

export { MONTH_SECONDS };



