import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { TermsSchema } from "../lib/extract/schema";
import { extractPdfPages } from "../lib/ingest/pdf";
import { splitClauses } from "../lib/ingest/clauses";
import { getDb } from "./client";
import { billingPlans, clauses, contracts, vendors } from "./schema";

/**
 * Seeds the demo contract (Helios Retail GmbH / Northwind Analytics) from the
 * checked-in sample PDF and recorded extraction fixture. Run the clean
 * simulation from the contract page to provision real Stripe test-mode billing
 * and store the verified invoices.
 */
async function main() {
  const db = getDb();
  const pdfPath = path.join("samples", "contract-clean.pdf");
  const pages = await extractPdfPages(new Uint8Array(await fs.readFile(path.join(process.cwd(), pdfPath))));
  const { clauses: rows } = splitClauses(pages);
  const terms = TermsSchema.parse(
    JSON.parse(await fs.readFile(path.join(process.cwd(), "fixtures", "extraction-clean.json"), "utf8")),
  );

  const [vendor] = await db.insert(vendors).values({ name: terms.vendor_name }).returning();
  const [contract] = await db
    .insert(contracts)
    .values({
      vendorId: vendor!.id,
      customerName: terms.customer_name,
      status: "extracted",
      pdfPath,
      portalToken: randomBytes(16).toString("hex"),
    })
    .returning();

  await db.insert(clauses).values(
    rows.map((c) => ({ contractId: contract!.id, label: c.label, page: c.page, text: c.text })),
  );
  const [plan] = await db
    .insert(billingPlans)
    .values({ contractId: contract!.id, version: 1, terms, extractorModel: "seed-fixture" })
    .returning();

  console.log(`Seeded contract ${contract!.id} plan v${plan!.version}`);
  console.log(`Vendor UI:  /vendor/contracts/${contract!.id}`);
  console.log(`Buyer portal: /portal/${contract!.portalToken}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
