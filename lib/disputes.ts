import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { creditNotes, disputes, invoiceLines, invoices, contracts } from "@/db/schema";
import { expectedInvoices } from "@/lib/calc/invoice";
import type { Terms } from "@/lib/extract/schema";
import { latestPlan, usageForContract, audit } from "@/lib/jobs";
import { getStripe } from "@/lib/stripe/client";

export type Recheck = {
  lineKey: string;
  expectedCents: number | null;
  stripeCents: number;
  clauseLabel: string | null;
  clauseQuote: string | null;
  explanation: string;
};

export async function recheckLine(invoiceLineId: string): Promise<{
  recheck: Recheck;
  invoice: typeof invoices.$inferSelect;
  line: typeof invoiceLines.$inferSelect;
  contractId: string;
}> {
  const db = getDb();
  const line = await db.query.invoiceLines.findFirst({ where: eq(invoiceLines.id, invoiceLineId) });
  if (!line) throw new Error("Invoice line not found");
  const invoice = await db.query.invoices.findFirst({ where: eq(invoices.id, line.invoiceId) });
  if (!invoice) throw new Error("Invoice not found");

  const plan = await latestPlan(invoice.contractId);
  if (!plan) throw new Error("No billing plan for this contract");

  const usage = await usageForContract(invoice.contractId, plan.terms);
  const all = await db
    .select()
    .from(invoices)
    .where(eq(invoices.contractId, invoice.contractId))
    .orderBy(invoices.periodStart);
  const index = all.findIndex((i) => i.id === invoice.id) + 1;
  const expected = expectedInvoices(plan.terms, usage, Math.max(index, 1))[index - 1];
  const expectedLine = expected?.lines.find((l) => l.key === line.lineKey);

  const clause = line.clauseLabel
    ? findSource(plan.terms, line.clauseLabel)
    : null;

  return {
    contractId: invoice.contractId,
    invoice,
    line,
    recheck: {
      lineKey: line.lineKey,
      expectedCents: expectedLine?.amount_cents ?? null,
      stripeCents: line.amountCents,
      clauseLabel: line.clauseLabel,
      clauseQuote: clause,
      explanation:
        expectedLine === undefined
          ? "The calculator has no expected amount for this line; it may be a Stripe-only adjustment."
          : expectedLine.amount_cents === line.amountCents
            ? "The calculator agrees with the invoiced amount; the contract supports this line."
            : `The calculator expects ${(expectedLine.amount_cents / 100).toFixed(2)} USD for this line.`,
    },
  };
}

export function findSource(terms: Awaited<ReturnType<typeof latestPlan>> extends infer _ ? never : never, _label: string): null;
export function findSource(terms: import("@/lib/extract/schema").Terms, label: string): string | null;
export function findSource(terms: Terms, label: string): string | null {
  const sources = [
    ...terms.platform_fee_phases.map((p) => p.source),
    ...terms.meters.map((m) => m.source),
    ...terms.meters.flatMap((m) => m.tiers.map((t) => t.source)),
    ...(terms.prepaid_commit ? [terms.prepaid_commit.source] : []),
  ];
  return sources.find((s) => s.clause_label === label)?.quote ?? null;
}

export async function openDispute(invoiceLineId: string, reason: string, actor: string) {
  const db = getDb();
  const { invoice, line, contractId } = await recheckLine(invoiceLineId);
  const [row] = await db.insert(disputes).values({ invoiceLineId, reason, status: "open" }).returning();
  await audit(contractId, actor, "dispute.opened", {
    disputeId: row!.id,
    invoiceId: invoice.id,
    lineKey: line.lineKey,
    reason,
  });
  return row!;
}

export type Resolution = "accepted" | "rejected";

export async function resolveDispute(
  disputeId: string,
  action: Resolution,
  resolution: string,
  actor: string,
) {
  const db = getDb();
  const dispute = await db.query.disputes.findFirst({ where: eq(disputes.id, disputeId) });
  if (!dispute) throw new Error("Dispute not found");
  if (dispute.status !== "open") throw new Error("Dispute is already resolved");

  const { invoice, line, contractId, recheck } = await recheckLine(dispute.invoiceLineId);

  if (action === "rejected") {
    const [updated] = await db
      .update(disputes)
      .set({ status: "rejected", resolution, resolvedAt: new Date() })
      .where(eq(disputes.id, disputeId))
      .returning();
    await audit(contractId, actor, "dispute.rejected", { disputeId, resolution, recheck });
    return { dispute: updated!, creditNoteId: null, applied: "none" as const };
  }

  const amount = Math.abs(line.amountCents);
  if (amount === 0) throw new Error("This line has no amount to correct");

  const stripe = getStripe();
  const contract = await db.query.contracts.findFirst({ where: eq(contracts.id, contractId) });

  if (invoice.status === "draft") {
    await stripe.invoiceItems.create(
      {
        customer: contract?.stripeCustomerId ?? "",
        invoice: invoice.stripeInvoiceId,
        amount: -amount,
        currency: "usd",
        description: `Correction accepted: ${line.description}`,
        metadata: { billwright_dispute_id: disputeId, billwright_line_key: line.lineKey },
      },
      { idempotencyKey: `billwright:dispute:${disputeId}:item` },
    );
    const refreshed = await stripe.invoices.retrieve(invoice.stripeInvoiceId);
    await db
      .update(invoices)
      .set({ totalCents: refreshed.total })
      .where(eq(invoices.id, invoice.id));
    const [updated] = await db
      .update(disputes)
      .set({ status: "accepted", resolution, resolvedAt: new Date() })
      .where(eq(disputes.id, disputeId))
      .returning();
    await audit(contractId, actor, "dispute.accepted.draft_correction", {
      disputeId,
      invoiceId: invoice.id,
      amountCents: amount,
      newTotal: refreshed.total,
    });
    return { dispute: updated!, creditNoteId: null, applied: "draft_correction" as const };
  }

  // Finalized invoices cannot be edited; issue a credit note.
  const creditNote = await stripe.creditNotes.create(
    {
      invoice: invoice.stripeInvoiceId,
      amount: amount,
      reason: "order_change",
      memo: `Billwright dispute ${disputeId}: ${line.description}`,
      metadata: { billwright_dispute_id: disputeId, billwright_line_key: line.lineKey },
    },
    { idempotencyKey: `billwright:dispute:${disputeId}:credit_note` },
  );

  await db.insert(creditNotes).values({
    disputeId,
    stripeCreditNoteId: creditNote.id ?? "unknown",
    amountCents: amount,
  });
  const [updated] = await db
    .update(disputes)
    .set({ status: "accepted", resolution, resolvedAt: new Date() })
    .where(eq(disputes.id, disputeId))
    .returning();
  await audit(contractId, actor, "dispute.accepted.credit_note", {
    disputeId,
    invoiceId: invoice.id,
    creditNoteId: creditNote.id,
    amountCents: amount,
  });
  return { dispute: updated!, creditNoteId: creditNote.id, applied: "credit_note" as const };
}

export async function listOpenDisputes() {
  const db = getDb();
  const rows = await db.select().from(disputes).orderBy(desc(disputes.createdAt));
  const result = [];
  for (const d of rows) {
    const line = await db.query.invoiceLines.findFirst({ where: eq(invoiceLines.id, d.invoiceLineId) });
    const invoice = line ? await db.query.invoices.findFirst({ where: eq(invoices.id, line.invoiceId) }) : null;
    const recheck = line ? (await recheckLine(line.id)).recheck : null;
    result.push({ dispute: d, line, invoice, recheck });
  }
  return result;
}



