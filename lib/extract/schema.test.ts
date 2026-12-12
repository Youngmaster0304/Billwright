import { describe, expect, it } from "vitest";
import clean from "@/fixtures/extraction-clean.json";
import { TermsSchema, validateTerms, type ClauseLike, type Terms } from "./schema";

const clauses: ClauseLike[] = [
  {
    label: "1. Parties",
    page: 1,
    text: "This Master Services Agreement is entered into between Northwind Analytics, Inc. (\"Northwind\") and Helios Retail GmbH (\"Customer\").",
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

function golden(): Terms {
  return TermsSchema.parse(clean);
}

describe("terms validation", () => {
  it("accepts the clean contract and verifies every quote", () => {
    expect(validateTerms(golden(), clauses)).toEqual([]);
  });

  it("rejects a quote that is not in the cited clause", () => {
    const terms = golden();
    terms.platform_fee_phases[0]!.source.quote = "a platform fee of $9,999 per month";
    const issues = validateTerms(terms, clauses);
    expect(issues.some((i) => i.message.includes("not found verbatim"))).toBe(true);
  });

  it("rejects a citation to a missing clause", () => {
    const terms = golden();
    terms.meters[0]!.source.clause_label = "99. Invented";
    const issues = validateTerms(terms, clauses);
    expect(issues.some((i) => i.message.includes("does not exist"))).toBe(true);
  });

  it("rejects a page mismatch", () => {
    const terms = golden();
    terms.meters[0]!.source.page = 7;
    const issues = validateTerms(terms, clauses);
    expect(issues.some((i) => i.message.includes("does not match clause page"))).toBe(true);
  });

  it("normalises whitespace and typography before matching quotes", () => {
    const terms = golden();
    terms.meters[0]!.tiers[0]!.source.quote = "first  100,000 API calls at $0.004 per call";
    expect(validateTerms(terms, clauses)).toEqual([]);
  });

  it("rejects a non-contiguous ramp", () => {
    const terms = golden();
    terms.platform_fee_phases[1]!.from_month = 4;
    const issues = validateTerms(terms, clauses);
    expect(issues.some((i) => i.message.includes("contiguous"))).toBe(true);
  });

  it("rejects tiers that do not end open-ended", () => {
    const terms = golden();
    terms.meters[0]!.tiers[2]!.up_to = 900000;
    const issues = validateTerms(terms, clauses);
    expect(issues.some((i) => i.message.includes("open-ended"))).toBe(true);
  });

  it("rejects a ramp that does not start at month 1", () => {
    const terms = golden();
    terms.platform_fee_phases[0]!.from_month = 2;
    const issues = validateTerms(terms, clauses);
    expect(issues.some((i) => i.message.includes("start at month 1"))).toBe(true);
  });
});
