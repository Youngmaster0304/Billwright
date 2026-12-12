import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { TermsSchema } from "../lib/extract/schema";
import { simulateContract, type InjectedError } from "../lib/stripe/simulate";
import type { UsageByMonth } from "../lib/calc/invoice";

async function main() {
  const injection = process.argv[2] as InjectedError | undefined;
  const terms = TermsSchema.parse(
    JSON.parse(fs.readFileSync(path.join(process.cwd(), "fixtures", "extraction-clean.json"), "utf8")),
  );
  const usage = JSON.parse(fs.readFileSync(path.join(process.cwd(), "samples", "usage.json"), "utf8")) as UsageByMonth;

  const result = await simulateContract({
    contractId: crypto.randomUUID(),
    planVersion: 1,
    terms,
    usageByMonth: usage,
    months: 3,
    injectError: injection ?? null,
    onProgress: (m) => console.log("·", m),
  });

  console.log("\nPASSED:", result.passed);
  for (const inv of result.invoices) {
    console.log(
      `invoice ${inv.index} ${inv.status} total=${inv.totalCents}`,
      inv.lines.map((l) => `${l.lineKey}=${l.amountCents}`).join(" "),
    );
  }
  for (const d of result.diff.filter((x) => !x.matched)) {
    console.log(`DIFF inv ${d.invoiceIndex} ${d.lineKey}: expected ${d.expectedCents} stripe ${d.stripeCents} (${d.clauseLabel})`);
  }
  console.log("notes:", result.notes.slice(-6));
}

main().catch((e) => {
  console.error("SIM FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
