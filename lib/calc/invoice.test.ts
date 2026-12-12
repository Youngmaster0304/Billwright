import { describe, expect, it } from "vitest";
import clean from "@/fixtures/extraction-clean.json";
import {
  graduatedCostCents,
  expectedInvoices,
  type CalcTerms,
  type UsageByMonth,
} from "./invoice";

const terms = clean as unknown as CalcTerms;

const goldenUsage: UsageByMonth = {
  1: { api_calls: 80000 },
  2: { api_calls: 150000 },
  3: { api_calls: 620000 },
};

describe("graduated tier math", () => {
  it("matches the golden usage costs", () => {
    expect(graduatedCostCents(terms.meters[0]!.tiers, 80000)).toBe(32000);
    expect(graduatedCostCents(terms.meters[0]!.tiers, 150000)).toBe(55000);
    expect(graduatedCostCents(terms.meters[0]!.tiers, 620000)).toBe(184000);
  });

  it("handles tier boundaries exactly", () => {
    const tiers = terms.meters[0]!.tiers;
    expect(graduatedCostCents(tiers, 0)).toBe(0);
    expect(graduatedCostCents(tiers, 100000)).toBe(40000);
    // 1 call into tier 2 costs $0.003, which rounds to zero cents on that line.
    expect(graduatedCostCents(tiers, 100001)).toBe(40000);
    expect(graduatedCostCents(tiers, 500000)).toBe(160000);
    expect(graduatedCostCents(tiers, 500001)).toBe(160000);
    expect(graduatedCostCents(tiers, 500100)).toBe(160020);
  });

  it("rounds half-up per tier line", () => {
    const tiers = [
      { up_to: null, unit_price_cents_decimal: "0.5", source: { clause_label: "x", page: 1, quote: "x" } },
    ];
    expect(graduatedCostCents(tiers, 1)).toBe(1);
    expect(graduatedCostCents(tiers, 2)).toBe(1);
    expect(graduatedCostCents(tiers, 3)).toBe(2);
  });
});

describe("golden invoices", () => {
  it("produces the four contract invoices", () => {
    const invoices = expectedInvoices(terms, goldenUsage, 4);
    expect(invoices.map((i) => i.total_cents)).toEqual([200000, 200000, 400000, 571000]);

    expect(invoices[0]!.lines.map((l) => l.key)).toEqual(["platform_fee"]);
    expect(invoices[1]!.lines.map((l) => l.key)).toEqual(["platform_fee", "usage:api_calls", "credit"]);
    expect(invoices[1]!.lines.map((l) => l.amount_cents)).toEqual([200000, 32000, -32000]);
    expect(invoices[3]!.lines.map((l) => l.amount_cents)).toEqual([400000, 184000, -13000]);
  });

  it("attributes every line to a clause", () => {
    const invoices = expectedInvoices(terms, goldenUsage, 4);
    for (const invoice of invoices) {
      for (const line of invoice.lines) {
        expect(line.clause_label.length).toBeGreaterThan(0);
      }
    }
    expect(invoices[0]!.lines[0]!.clause_label).toBe("3. Platform Fee");
    expect(invoices[1]!.lines[1]!.clause_label).toBe("4. Usage Fees");
    expect(invoices[1]!.lines[2]!.clause_label).toBe("5. Prepaid Commitment");
  });

  it("uses the ramp phase that covers each month", () => {
    const invoices = expectedInvoices(terms, {}, 3);
    expect(invoices.map((i) => i.lines[0]!.amount_cents)).toEqual([200000, 200000, 400000]);
  });
});

describe("edge cases", () => {
  it("handles zero usage: fee only, no credit draw", () => {
    const invoices = expectedInvoices(terms, {}, 2);
    expect(invoices[1]!.lines.map((l) => l.key)).toEqual(["platform_fee"]);
    expect(invoices[1]!.total_cents).toBe(200000);
  });

  it("caps credit at metered usage and never touches the fee", () => {
    const bigCredit: CalcTerms = {
      ...terms,
      prepaid_commit: { ...terms.prepaid_commit!, amount_cents: 10_000_000 },
    };
    const invoices = expectedInvoices(bigCredit, goldenUsage, 4);
    expect(invoices.map((i) => i.total_cents)).toEqual([200000, 200000, 400000, 400000]);
    expect(invoices[3]!.lines.find((l) => l.key === "credit")!.amount_cents).toBe(-184000);
  });

  it("stops applying credit after it expires mid-term", () => {
    const expiring: CalcTerms = {
      ...terms,
      prepaid_commit: {
        ...terms.prepaid_commit!,
        amount_cents: 100000,
        valid_to: "2026-01-31",
      },
    };
    const invoices = expectedInvoices(expiring, goldenUsage, 4);
    // Month 1 usage (billed on invoice 2) is covered; month 2 usage is not.
    expect(invoices[1]!.lines.find((l) => l.key === "credit")?.amount_cents).toBe(-32000);
    expect(invoices[2]!.lines.find((l) => l.key === "credit")).toBeUndefined();
    expect(invoices[2]!.total_cents).toBe(455000);
  });

  it("handles usage for months beyond the term gracefully", () => {
    const invoices = expectedInvoices(terms, { 12: { api_calls: 10 } }, 13);
    expect(invoices[12]!.lines[0]!.amount_cents).toBe(400000);
    expect(invoices[12]!.lines[1]!.amount_cents).toBe(4);
  });
});

