import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db/client";
import {
  auditLog,
  billingPlans,
  clauses as clausesTable,
  contracts,
  diffLines,
  invoices as invoicesTable,
  invoiceLines,
  jobs,
  simulations,
  stripeObjects,
  usageEvents,
  vendors,
} from "@/db/schema";
import { extractPdfPages } from "@/lib/ingest/pdf";
import { splitClauses } from "@/lib/ingest/clauses";
import { extractTerms } from "@/lib/extract/extractor";
import { TermsSchema, assertValidTerms, type ClauseLike, type Terms } from "@/lib/extract/schema";
import { stripeObjectRows } from "@/lib/stripe/provision";
import { simulateContract, type InjectedError } from "@/lib/stripe/simulate";
import type { UsageByMonth } from "@/lib/calc/invoice";

export type JobKind = "extract" | "simulate";

export async function createJob(kind: JobKind, contractId: string): Promise<string> {
  const db = getDb();
  const [row] = await db.insert(jobs).values({ kind, contractId, status: "queued" }).returning();
  return row!.id;
}

async function setJob(jobId: string, status: string, error: string | null = null) {
  const db = getDb();
  await db.update(jobs).set({ status, error }).where(eq(jobs.id, jobId));
}

export async function audit(contractId: string | null, actor: string, action: string, detail: unknown) {
  const db = getDb();
  await db.insert(auditLog).values({ contractId, actor, action, detail: detail as object });
}

/** Fire-and-forget in-process runner. The UI polls /api/jobs/[id]. */
export function runJob(jobId: string, fn: () => Promise<void>): void {
  void (async () => {
    await setJob(jobId, "running");
    try {
      await fn();
      await setJob(jobId, "done");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await setJob(jobId, "failed", message.slice(0, 2000));
    }
  })();
}

export async function processExtraction(jobId: string, contractId: string): Promise<void> {
  await runJob(jobId, async () => {
    const db = getDb();
    const contract = await db.query.contracts.findFirst({ where: eq(contracts.id, contractId) });
    if (!contract) throw new Error("Contract not found");
    let pdfBytes: Uint8Array;
    if (contract.pdfBase64) {
      pdfBytes = new Uint8Array(Buffer.from(contract.pdfBase64, "base64"));
    } else if (contract.pdfPath) {
      const pdfPath = path.isAbsolute(contract.pdfPath)
        ? contract.pdfPath
        : path.join(process.cwd(), ...contract.pdfPath.replace(/\\/g, "/").split("/"));
      pdfBytes = new Uint8Array(await fs.readFile(pdfPath));
    } else {
      throw new Error("Contract has no PDF");
    }

    const pages = await extractPdfPages(pdfBytes);
    if (pages.length === 0) throw new Error("PDF contains no readable text");
    const { clauses: rawClauses, strategy } = splitClauses(pages);
    if (rawClauses.length === 0) throw new Error("No clauses could be derived from the PDF");

    const clauseRows: ClauseLike[] = rawClauses.map((c) => ({
      label: c.label,
      page: c.page,
      text: c.text,
    }));

    const { terms, model } = await extractTerms(clauseRows);
    const issues = assertValidTermsSafe(terms, clauseRows);
    if (issues) throw new Error(issues);

    const [planVersionRow] = await db
      .select({ version: billingPlans.version })
      .from(billingPlans)
      .where(eq(billingPlans.contractId, contractId))
      .orderBy(desc(billingPlans.version))
      .limit(1);
    const nextVersion = (planVersionRow?.version ?? 0) + 1;

    await db.delete(clausesTable).where(eq(clausesTable.contractId, contractId));
    await db.insert(clausesTable).values(
      clauseRows.map((c) => ({ contractId, label: c.label, page: c.page, text: c.text })),
    );
    const [plan] = await db
      .insert(billingPlans)
      .values({ contractId, version: nextVersion, terms, extractorModel: model })
      .returning();

    let vendorId = contract.vendorId;
    if (!vendorId) {
      const [vendor] = await db.insert(vendors).values({ name: terms.vendor_name }).returning();
      vendorId = vendor!.id;
    } else {
      await db.update(vendors).set({ name: terms.vendor_name }).where(eq(vendors.id, vendorId));
    }

    await db
      .update(contracts)
      .set({ status: "extracted", customerName: terms.customer_name, vendorId })
      .where(eq(contracts.id, contractId));

    await audit(contractId, "extractor", "terms.extracted", {
      planId: plan!.id,
      version: nextVersion,
      model,
      strategy,
      clauses: clauseRows.length,
    });
  });
}

function assertValidTermsSafe(terms: Terms, clauses: ClauseLike[]): string | null {
  try {
    assertValidTerms(terms, clauses);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "Terms validation failed";
  }
}

export async function latestPlan(contractId: string) {
  const db = getDb();
  const plan = await db.query.billingPlans.findFirst({
    where: eq(billingPlans.contractId, contractId),
    orderBy: [desc(billingPlans.version)],
  });
  if (!plan) return null;
  return { ...plan, terms: TermsSchema.parse(plan.terms) };
}

export async function clausesFor(contractId: string): Promise<ClauseLike[]> {
  const db = getDb();
  const rows = await db.select().from(clausesTable).where(eq(clausesTable.contractId, contractId));
  return rows.map((r) => ({ label: r.label, page: r.page, text: r.text }));
}

/** Demo usage: the golden fixture mapped onto the plan's first meter. */
export function demoUsage(terms: Terms): UsageByMonth {
  const key = terms.meters[0]!.key;
  return {
    1: { [key]: 80000 },
    2: { [key]: 150000 },
    3: { [key]: 620000 },
  };
}

export async function usageForContract(contractId: string, terms: Terms): Promise<UsageByMonth> {
  const db = getDb();
  const rows = await db.select().from(usageEvents).where(eq(usageEvents.contractId, contractId));
  if (rows.length === 0) return demoUsage(terms);
  const byMonth: UsageByMonth = {};
  const start = new Date(`${terms.start_date}T00:00:00Z`);
  for (const row of rows) {
    const month =
      (row.ts.getUTCFullYear() - start.getUTCFullYear()) * 12 + (row.ts.getUTCMonth() - start.getUTCMonth()) + 1;
    if (month < 1) continue;
    byMonth[month] = { ...(byMonth[month] ?? {}), [row.meterKey]: (byMonth[month]?.[row.meterKey] ?? 0) + row.value };
  }
  return byMonth;
}

export async function processSimulation(
  jobId: string,
  contractId: string,
  injectError: InjectedError | null,
): Promise<void> {
  await runJob(jobId, async () => {
    const db = getDb();
    const contract = await db.query.contracts.findFirst({ where: eq(contracts.id, contractId) });
    if (!contract) throw new Error("Contract not found");
    const plan = await latestPlan(contractId);
    if (!plan) throw new Error("No extracted plan to simulate. Upload and extract a contract first.");

    const usage = await usageForContract(contractId, plan.terms);
    const months = Math.max(3, ...Object.keys(usage).map((k) => Number(k)));
    const planId = plan.id;

    const result = await simulateContract({
      contractId,
      planVersion: plan.version,
      terms: plan.terms,
      usageByMonth: usage,
      months,
      injectError,
      onProgress: (message) => audit(contractId, "simulator", "simulation.progress", { message }),
    });

    const [sim] = await db
      .insert(simulations)
      .values({
        contractId,
        planVersion: plan.version,
        months,
        passed: result.passed,
        injectedError: result.injectedError,
      })
      .returning();

    await db.insert(diffLines).values(
      result.diff.map((d) => ({
        simulationId: sim!.id,
        invoiceIndex: d.invoiceIndex,
        lineKey: d.lineKey,
        expectedCents: d.expectedCents,
        stripeCents: d.stripeCents,
        clauseLabel: d.clauseLabel,
        matched: d.matched,
      })),
    );

    // Replace prior invoices; their clocks are gone or superseded.
    await db.delete(invoicesTable).where(eq(invoicesTable.contractId, contractId));
    for (const inv of result.invoices) {
      const [row] = await db
        .insert(invoicesTable)
        .values({
          contractId,
          stripeInvoiceId: inv.stripeInvoiceId,
          status: inv.status,
          totalCents: inv.totalCents,
          hostedUrl: inv.hostedUrl,
          periodStart: inv.periodStart,
          periodEnd: inv.periodEnd,
        })
        .returning();
      if (inv.lines.length > 0) {
        await db.insert(invoiceLines).values(
          inv.lines.map((l) => ({
            invoiceId: row!.id,
            stripeLineId: l.stripeLineId,
            description: l.description,
            amountCents: l.amountCents,
            clauseLabel: l.clauseLabel,
            lineKey: l.lineKey,
          })),
        );
      }
    }

    await db.delete(usageEvents).where(eq(usageEvents.contractId, contractId));
    const start = new Date(`${plan.terms.start_date}T00:00:00Z`);
    const usageRows: Array<typeof usageEvents.$inferInsert> = [];
    for (const [month, meters] of Object.entries(usage)) {
      const m = Number(month);
      const ts = new Date(start);
      ts.setUTCMonth(ts.getUTCMonth() + (m - 1));
      for (const [meterKey, value] of Object.entries(meters)) {
        usageRows.push({
          contractId,
          meterKey,
          value,
          ts,
          stripeIdentifier: `${contractId.slice(0, 12)}-${plan.version}-${meterKey}-${m}`,
        });
      }
    }
    if (usageRows.length > 0) await db.insert(usageEvents).values(usageRows);

    if (result.keepClock) {
      await db.delete(stripeObjects).where(eq(stripeObjects.planId, planId));
      await db.insert(stripeObjects).values(stripeObjectRows(planId, plan.terms, result.provisioned));
      await db
        .update(contracts)
        .set({
          stripeCustomerId: result.provisioned.customerId,
          scheduleId: result.provisioned.scheduleId,
          testClockId: result.testClockId,
        })
        .where(eq(contracts.id, contractId));
    }

    await db
      .update(contracts)
      .set({ status: result.passed ? "verified" : "extracted" })
      .where(eq(contracts.id, contractId));

    await audit(contractId, "simulator", "simulation.completed", {
      simulationId: sim!.id,
      passed: result.passed,
      injectedError: result.injectedError,
      invoices: result.invoices.length,
      notes: result.notes.slice(-10),
    });

    if (!result.passed) {
      const mismatches = result.diff.filter((d) => !d.matched).length;
      throw new Error(`Activation blocked: ${mismatches} line(s) differ between Stripe and the calculator.`);
    }
  });
}

export async function latestSimulation(contractId: string, planVersion?: number) {
  const db = getDb();
  const where = planVersion === undefined
    ? eq(simulations.contractId, contractId)
    : and(eq(simulations.contractId, contractId), eq(simulations.planVersion, planVersion));
  return db.query.simulations.findFirst({
    where,
    orderBy: [desc(simulations.ranAt)],
  });
}

export async function markJobFailed(jobId: string, message: string) {
  await setJob(jobId, "failed", message);
}

export async function invoicesForContract(contractId: string) {
  const db = getDb();
  const invs = await db
    .select()
    .from(invoicesTable)
    .where(eq(invoicesTable.contractId, contractId))
    .orderBy(invoicesTable.periodStart);
  if (invs.length === 0) return [];
  const lines = await db
    .select()
    .from(invoiceLines)
    .where(inArray(invoiceLines.invoiceId, invs.map((i) => i.id)));
  return invs.map((inv) => ({ ...inv, lines: lines.filter((l) => l.invoiceId === inv.id) }));
}
