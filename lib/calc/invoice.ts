/**
 * Independent invoice calculator.
 *
 * HARD RULE: this module imports nothing from lib/extract or lib/stripe. It takes
 * plain terms and usage and returns the expected invoices. Keeping it independent
 * is the whole point of the verifier: Stripe and this code must agree.
 */

export type CalcSource = { clause_label: string; page: number; quote: string };

export type CalcTier = {
  up_to: number | null;
  unit_price_cents_decimal: string;
  source: CalcSource;
};

export type CalcMeter = {
  key: string;
  display_name: string;
  unit_label: string;
  tiers: CalcTier[];
  source: CalcSource;
};

export type CalcPhase = {
  from_month: number;
  to_month: number | null;
  monthly_cents: number;
  source: CalcSource;
};

export type CalcPrepaidCommit = {
  amount_cents: number;
  valid_from: string;
  valid_to: string;
  applies_to: "metered_usage_only";
  source: CalcSource;
};

export type CalcTerms = {
  customer_name: string;
  vendor_name: string;
  currency: "usd";
  start_date: string;
  term_months: number;
  payment_terms_days: number;
  platform_fee_phases: CalcPhase[];
  meters: CalcMeter[];
  prepaid_commit: CalcPrepaidCommit | null;
};

/** usageByMonth[monthNumber][meterKey] = units. Month numbers are 1-based. */
export type UsageByMonth = Record<number, Record<string, number>>;

export type InvoiceLine = {
  key: string;
  description: string;
  amount_cents: number;
  clause_label: string;
};

export type Invoice = {
  index: number;
  lines: InvoiceLine[];
  total_cents: number;
};

type Decimal = { units: bigint; scale: number };

function parseDecimal(value: string): Decimal {
  const [whole = "0", frac = ""] = value.split(".");
  return { units: BigInt(whole + frac), scale: frac.length };
}

/**
 * Rounding rule: every tier is priced as units x decimal-cents-per-unit and
 * rounded half-up to the nearest cent *per tier line*; tier results are then
 * summed. This mirrors how Stripe renders one line per graduated tier and was
 * confirmed against sandbox invoices (e.g. 620,000 calls -> three tier lines
 * 40,000 + 120,000 + 24,000 cents).
 */
export function roundHalfUp(numerator: bigint, denominator: bigint): number {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  if (remainder * 2n >= denominator) return Number(quotient + 1n);
  return Number(quotient);
}

export function graduatedCostCents(tiers: CalcTier[], units: number): number {
  if (units <= 0) return 0;
  let previousCap = 0;
  let total = 0;
  for (const tier of tiers) {
    const cap = tier.up_to === null ? units : Math.min(units, tier.up_to);
    const inTier = cap - previousCap;
    if (inTier > 0) {
      const price = parseDecimal(tier.unit_price_cents_decimal);
      const denominator = 10n ** BigInt(price.scale);
      total += roundHalfUp(BigInt(inTier) * price.units, denominator);
    }
    if (tier.up_to !== null) previousCap = tier.up_to;
    if (tier.up_to === null || units <= tier.up_to) break;
  }
  return total;
}

export function feeForMonth(phases: CalcPhase[], month: number): CalcPhase | undefined {
  return phases.find((p) => month >= p.from_month && (p.to_month === null || month <= p.to_month));
}

/** First day of a 1-based contract month, UTC. */
export function monthStart(startDate: string, month: number): Date {
  const d = new Date(`${startDate}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + (month - 1));
  return d;
}

/** Last day of a 1-based contract month, inclusive, UTC. */
export function monthEnd(startDate: string, month: number): Date {
  const d = monthStart(startDate, month + 1);
  d.setUTCDate(d.getUTCDate() - 1);
  return d;
}

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function creditCoversMonth(
  prepaid: CalcPrepaidCommit,
  startDate: string,
  usageMonth: number,
): boolean {
  const first = isoDay(monthStart(startDate, usageMonth));
  const last = isoDay(monthEnd(startDate, usageMonth));
  return first >= prepaid.valid_from && last <= prepaid.valid_to;
}

/**
 * Invoice N = platform fee for month N (in advance) + metered usage for month N-1
 * (in arrears) - prepaid credit applied to metered usage only.
 *
 * Credit is drawn down in grant-date order (a single grant in this build) and is
 * capped at the invoice's metered usage, so it can never discount the fee.
 */
export function expectedInvoices(
  terms: CalcTerms,
  usageByMonth: UsageByMonth,
  invoiceCount: number,
): Invoice[] {
  const invoices: Invoice[] = [];
  let creditRemaining = terms.prepaid_commit?.amount_cents ?? 0;

  for (let index = 1; index <= invoiceCount; index++) {
    const lines: InvoiceLine[] = [];

    const phase = feeForMonth(terms.platform_fee_phases, index);
    if (!phase) {
      throw new Error(`No platform fee phase covers month ${index}`);
    }
    lines.push({
      key: "platform_fee",
      description: `Platform fee - month ${index}`,
      amount_cents: phase.monthly_cents,
      clause_label: phase.source.clause_label,
    });

    const usageMonth = index - 1;
    if (usageMonth >= 1) {
      const usage = usageByMonth[usageMonth] ?? {};
      let meteredCents = 0;
      for (const meter of terms.meters) {
        const units = usage[meter.key] ?? 0;
        if (units <= 0) continue;
        const amount = graduatedCostCents(meter.tiers, units);
        meteredCents += amount;
        lines.push({
          key: `usage:${meter.key}`,
          description: `${meter.display_name} - ${units.toLocaleString("en-US")} ${meter.unit_label} (month ${usageMonth})`,
          amount_cents: amount,
          clause_label: meter.source.clause_label,
        });
      }

      if (terms.prepaid_commit && creditRemaining > 0 && creditCoversMonth(terms.prepaid_commit, terms.start_date, usageMonth)) {
        const applied = Math.min(creditRemaining, meteredCents);
        if (applied > 0) {
          creditRemaining -= applied;
          lines.push({
            key: "credit",
            description: "Prepaid credit applied (metered usage only)",
            amount_cents: -applied,
            clause_label: terms.prepaid_commit.source.clause_label,
          });
        }
      }
    }

    invoices.push({
      index,
      lines,
      total_cents: lines.reduce((sum, l) => sum + l.amount_cents, 0),
    });
  }

  return invoices;
}
