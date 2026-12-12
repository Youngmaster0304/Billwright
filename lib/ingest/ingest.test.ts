import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { extractPdfPages, pageLines } from "./pdf";
import { splitClauses, isHeading } from "./clauses";

const pdfPath = path.join(process.cwd(), "samples", "contract-clean.pdf");

describe("pdf ingest", () => {
  it("extracts page-numbered text from the clean sample", async () => {
    const pages = await extractPdfPages(new Uint8Array(fs.readFileSync(pdfPath)));
    expect(pages.length).toBe(2);
    expect(pages[0]!.text).toContain("Northwind");
    expect(pages[1]!.text).toContain("Prepaid Commitment");
  });

  it("splits numbered clauses and tracks pages", async () => {
    const pages = await extractPdfPages(new Uint8Array(fs.readFileSync(pdfPath)));
    const { clauses, strategy } = splitClauses(pages);
    expect(strategy).toBe("headings");
    expect(clauses.map((c) => c.label)).toEqual([
      "1. Parties",
      "2. Term",
      "3. Platform Fee",
      "4. Usage Fees",
      "5. Prepaid Commitment",
      "6. Payment",
      "7. Signature",
    ]);
    expect(clauses.find((c) => c.label === "3. Platform Fee")!.page).toBe(1);
    expect(clauses.find((c) => c.label === "4. Usage Fees")!.page).toBe(2);
    expect(
      clauses.find((c) => c.label === "5. Prepaid Commitment")!.text.replace(/\s+/g, " "),
    ).toContain("applicable to metered usage only");
  });

  it("recognises heading variants", () => {
    expect(isHeading("2.1 Term")).toBe(true);
    expect(isHeading("Section 4 Usage")).toBe(true);
    expect(isHeading("Schedule A - Fees")).toBe(true);
    expect(isHeading("This is a normal sentence.")).toBe(false);
  });

  it("falls back to one clause per page when no headings exist", () => {
    const result = splitClauses([
      { page: 1, text: "Just prose here.\nMore prose." },
      { page: 2, text: "Second page prose." },
    ]);
    expect(result.strategy).toBe("pages");
    expect(result.clauses).toEqual([
      { label: "Page 1", page: 1, text: "Just prose here.\nMore prose." },
      { label: "Page 2", page: 2, text: "Second page prose." },
    ]);
  });

  it("normalises noisy whitespace in lines", () => {
    expect(pageLines("  a   b  \n\n c ")).toEqual(["a b", "c"]);
  });
});

