import { z } from "zod";

/**
 * Billing terms extracted from a signed contract.
 *
 * The LLM only fills this shape; it never computes money. Every commercial term
 * must cite a clause and carry a verbatim quote so a human can audit it.
 */

export const SourceSchema = z.object({
  clause_label: z.string().min(1),
  page: z.number().int().min(1),
  quote: z.string().min(3),
});

export type Source = z.infer<typeof SourceSchema>;

/** Decimal string of cents per unit, e.g. "0.4" means $0.004 per call. */
export const DecimalCentsSchema = z
  .string()
  .regex(/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/, "expected a positive decimal string")
  .refine((v) => Number(v) > 0, "unit price must be positive");

export const TierSchema = z.object({
  up_to: z.number().int().positive().nullable(),
  unit_price_cents_decimal: DecimalCentsSchema,
  source: SourceSchema,
});

export const MeterSchema = z.object({
  key: z
    .string()
    .min(1)
    .regex(/^[a-z][a-z0-9_]*$/, "meter key must be snake_case"),
  display_name: z.string().min(1),
  unit_label: z.string().min(1),
  tiers: z.array(TierSchema).min(1),
  source: SourceSchema,
});

export const FeePhaseSchema = z.object({
  from_month: z.number().int().min(1),
  to_month: z.number().int().min(1).nullable(),
  monthly_cents: z.number().int().positive(),
  source: SourceSchema,
});

export const PrepaidCommitSchema = z.object({
  amount_cents: z.number().int().positive(),
  valid_from: z.string().date(),
  valid_to: z.string().date(),
  applies_to: z.literal("metered_usage_only"),
  source: SourceSchema,
});

export const TermsSchema = z.object({
  customer_name: z.string().min(1),
  vendor_name: z.string().min(1),
  currency: z.literal("usd"),
  start_date: z.string().date(),
  term_months: z.number().int().min(1).max(120),
  payment_terms_days: z.number().int().min(0).max(365),
  platform_fee_phases: z.array(FeePhaseSchema).min(1),
  meters: z.array(MeterSchema).min(1),
  prepaid_commit: PrepaidCommitSchema.nullable(),
});

export type Terms = z.infer<typeof TermsSchema>;
export type FeePhase = z.infer<typeof FeePhaseSchema>;
export type Meter = z.infer<typeof MeterSchema>;
export type Tier = z.infer<typeof TierSchema>;
export type PrepaidCommit = z.infer<typeof PrepaidCommitSchema>;

export type ClauseLike = { label: string; page: number; text: string };

/** Whitespace- and typography-normalised text for verbatim quote checks. */
export function normalizeForQuote(s: string): string {
  return s
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export type ValidationIssue = { path: string; message: string };

/**
 * Sanity rules that zod cannot express: ramp contiguity, tier shape, quote
 * provenance. Returns a list of human-readable issues; empty means valid.
 */
export function validateTerms(terms: Terms, clauses: ClauseLike[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const byLabel = new Map(clauses.map((c) => [c.label, c]));

  const phases = [...terms.platform_fee_phases].sort((a, b) => a.from_month - b.from_month);
  if (phases.length > 0 && phases[0]!.from_month !== 1) {
    issues.push({ path: "platform_fee_phases", message: "ramp must start at month 1" });
  }
  for (let i = 0; i < phases.length; i++) {
    const p = phases[i]!;
    if (p.to_month !== null && p.to_month < p.from_month) {
      issues.push({ path: `platform_fee_phases[${i}]`, message: "to_month precedes from_month" });
    }
    const next = phases[i + 1];
    if (next) {
      const expected = p.to_month === null ? null : p.to_month + 1;
      if (p.to_month === null) {
        issues.push({ path: `platform_fee_phases[${i}]`, message: "only the last phase may be open-ended" });
      } else if (next.from_month !== expected) {
        issues.push({
          path: `platform_fee_phases[${i}]`,
          message: `phases must be contiguous: expected next from_month ${expected}`,
        });
      }
    } else if (p.to_month !== null && p.to_month < terms.term_months) {
      issues.push({
        path: `platform_fee_phases[${i}]`,
        message: "last phase ends before the end of the term",
      });
    }
  }

  for (const [mi, meter] of terms.meters.entries()) {
    const tiers = meter.tiers;
    const openEnded = tiers.filter((t) => t.up_to === null).length;
    if (openEnded !== 1 || tiers[tiers.length - 1]?.up_to !== null) {
      issues.push({
        path: `meters[${mi}].tiers`,
        message: "exactly one open-ended tier, and it must be last",
      });
    }
    for (let i = 1; i < tiers.length; i++) {
      const prev = tiers[i - 1]!;
      const cur = tiers[i]!;
      if (prev.up_to === null) {
        issues.push({ path: `meters[${mi}].tiers[${i}]`, message: "tier follows an open-ended tier" });
      } else if (cur.up_to !== null && cur.up_to <= prev.up_to) {
        issues.push({ path: `meters[${mi}].tiers[${i}]`, message: "tier upper bounds must ascend" });
      }
    }
    if (new Set(terms.meters.map((m) => m.key)).size !== terms.meters.length) {
      issues.push({ path: "meters", message: "meter keys must be unique" });
    }
  }

  if (terms.prepaid_commit) {
    if (terms.prepaid_commit.valid_to < terms.prepaid_commit.valid_from) {
      issues.push({ path: "prepaid_commit", message: "valid_to precedes valid_from" });
    }
  }

  // Every citation must point at a real clause and quote it verbatim.
  const sources: Array<{ path: string; source: Source }> = [];
  terms.platform_fee_phases.forEach((p, i) =>
    sources.push({ path: `platform_fee_phases[${i}].source`, source: p.source }),
  );
  terms.meters.forEach((m, i) => {
    sources.push({ path: `meters[${i}].source`, source: m.source });
    m.tiers.forEach((t, j) => sources.push({ path: `meters[${i}].tiers[${j}].source`, source: t.source }));
  });
  if (terms.prepaid_commit) sources.push({ path: "prepaid_commit.source", source: terms.prepaid_commit.source });

  for (const { path, source } of sources) {
    const clause = byLabel.get(source.clause_label);
    if (!clause) {
      issues.push({ path, message: `cited clause "${source.clause_label}" does not exist` });
      continue;
    }
    if (clause.page !== source.page) {
      issues.push({
        path,
        message: `cited page ${source.page} does not match clause page ${clause.page}`,
      });
    }
    if (!normalizeForQuote(clause.text).includes(normalizeForQuote(source.quote))) {
      issues.push({
        path,
        message: `quote not found verbatim in clause "${source.clause_label}" (possible hallucination)`,
      });
    }
  }

  return issues;
}

/** Throws with a readable, client-safe message when terms are not publishable. */
export function assertValidTerms(terms: Terms, clauses: ClauseLike[]): void {
  const issues = validateTerms(terms, clauses);
  if (issues.length > 0) {
    throw new TermsValidationError(issues);
  }
}

export class TermsValidationError extends Error {
  readonly issues: ValidationIssue[];
  constructor(issues: ValidationIssue[]) {
    super(`Contract terms failed validation: ${issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
    this.name = "TermsValidationError";
    this.issues = issues;
  }
}

/** Minimal JSON-schema used to force the LLM's tool call output. */
export const TERMS_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "customer_name",
    "vendor_name",
    "currency",
    "start_date",
    "term_months",
    "payment_terms_days",
    "platform_fee_phases",
    "meters",
    "prepaid_commit",
  ],
  properties: {
    customer_name: { type: "string" },
    vendor_name: { type: "string" },
    currency: { type: "string", enum: ["usd"] },
    start_date: { type: "string", description: "ISO date YYYY-MM-DD" },
    term_months: { type: "integer" },
    payment_terms_days: { type: "integer" },
    platform_fee_phases: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["from_month", "to_month", "monthly_cents", "source"],
        properties: {
          from_month: { type: "integer" },
          to_month: { type: ["integer", "null"] },
          monthly_cents: { type: "integer" },
          source: { $ref: "#/$defs/source" },
        },
      },
    },
    meters: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["key", "display_name", "unit_label", "tiers", "source"],
        properties: {
          key: { type: "string" },
          display_name: { type: "string" },
          unit_label: { type: "string" },
          tiers: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["up_to", "unit_price_cents_decimal", "source"],
              properties: {
                up_to: { type: ["integer", "null"] },
                unit_price_cents_decimal: { type: "string" },
                source: { $ref: "#/$defs/source" },
              },
            },
          },
          source: { $ref: "#/$defs/source" },
        },
      },
    },
    prepaid_commit: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          additionalProperties: false,
          required: ["amount_cents", "valid_from", "valid_to", "applies_to", "source"],
          properties: {
            amount_cents: { type: "integer" },
            valid_from: { type: "string" },
            valid_to: { type: "string" },
            applies_to: { type: "string", enum: ["metered_usage_only"] },
            source: { $ref: "#/$defs/source" },
          },
        },
      ],
    },
  },
  $defs: {
    source: {
      type: "object",
      additionalProperties: false,
      required: ["clause_label", "page", "quote"],
      properties: {
        clause_label: { type: "string" },
        page: { type: "integer" },
        quote: { type: "string" },
      },
    },
  },
} as const;
