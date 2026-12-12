import { afterEach, describe, expect, it } from "vitest";
import { extractTerms } from "./extractor";
import type { ClauseLike } from "./schema";

const clauses: ClauseLike[] = [
  {
    label: "1. Parties",
    page: 1,
    text: "Northwind Analytics, Inc. and Helios Retail GmbH.",
  },
  {
    label: "2. Term",
    page: 1,
    text: "The Term begins on January 1, 2026 and continues for twelve (12) months. Invoices are due net thirty (30) days.",
  },
  {
    label: "3. Platform Fee",
    page: 1,
    text: "Customer shall pay a platform fee of $2,000 per month for the first two months of the Term, increasing to $4,000 per month from month three onward for the remainder of the Term.",
  },
  {
    label: "4. Usage Fees",
    page: 2,
    text: "Usage of the Northwind API is billed monthly in arrears on a graduated tier basis: first 100,000 API calls at $0.004 per call; the next 400,000 API calls at $0.003 per call; and all API calls above 500,000 at $0.002 per call.",
  },
  {
    label: "5. Prepaid Commitment",
    page: 2,
    text: "Customer commits to a prepaid credit of $1,000 valid for twelve (12) months, applicable to metered usage only, drawn down before any usage invoice is charged.",
  },
];

afterEach(() => {
  delete process.env.USE_RECORDED_EXTRACTION;
});

describe("recorded extraction", () => {
  it("loads the golden terms and verifies quotes", async () => {
    process.env.USE_RECORDED_EXTRACTION = "true";
    const result = await extractTerms(clauses);
    expect(result.model).toBe("recorded:extraction-clean.json");
    expect(result.terms.customer_name).toBe("Helios Retail GmbH");
    expect(result.terms.platform_fee_phases.map((p) => p.monthly_cents)).toEqual([200000, 400000]);
    expect(result.terms.meters[0]!.tiers.map((t) => t.unit_price_cents_decimal)).toEqual([
      "0.4",
      "0.3",
      "0.2",
    ]);
    expect(result.terms.prepaid_commit?.amount_cents).toBe(100000);
  });

  it("fails when clauses do not contain the recorded quotes", async () => {
    process.env.USE_RECORDED_EXTRACTION = "true";
    await expect(extractTerms([{ label: "3. Platform Fee", page: 1, text: "Nothing here." }])).rejects.toThrow(
      /validation|failed/i,
    );
  });
});
