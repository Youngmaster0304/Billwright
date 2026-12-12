import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import {
  clauses,
  contracts,
  creditNotes,
  disputes,
  invoiceLines,
  invoices,
} from "@/db/schema";
import { ApiError, jsonOk, withRoute } from "@/lib/http";
import { latestPlan } from "@/lib/jobs";
import { getStripe } from "@/lib/stripe/client";
import { groupInvoiceLines, priceMapping } from "@/lib/stripe/lines";
import { isStripeConfigured } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  return withRoute(async () => {
    const { token } = await ctx.params;
    const db = getDb();
    const contract = await db.query.contracts.findFirst({ where: eq(contracts.portalToken, token) });
    if (!contract) throw new ApiError(404, "Portal link not found");

    const plan = await latestPlan(contract.id);
    const clauseRows = await db.select().from(clauses).where(eq(clauses.contractId, contract.id));
    const invoiceRows = await db
      .select()
      .from(invoices)
      .where(eq(invoices.contractId, contract.id))
      .orderBy(invoices.periodStart);
    const lineRows = invoiceRows.length
      ? await db.select().from(invoiceLines)
      : [];
    const disputeRows = await db.select().from(disputes);
    const noteRows = await db.select().from(creditNotes);

    const invoiceViews = invoiceRows.map((inv) => {
      const lines = lineRows.filter((l) => l.invoiceId === inv.id);
      return {
        id: inv.id,
        stripeInvoiceId: inv.stripeInvoiceId,
        status: inv.status,
        totalCents: inv.totalCents,
        hostedUrl: inv.hostedUrl,
        periodStart: inv.periodStart,
        periodEnd: inv.periodEnd,
        lines: lines.map((l) => ({
          id: l.id,
          description: l.description,
          amountCents: l.amountCents,
          lineKey: l.lineKey,
          clauseLabel: l.clauseLabel,
          clauseQuote: clauseRows.find((c) => c.label === l.clauseLabel)?.text ?? null,
          disputes: disputeRows
            .filter((d) => d.invoiceLineId === l.id)
            .map((d) => ({ id: d.id, reason: d.reason, status: d.status, resolution: d.resolution })),
        })),
      };
    });

    let upcoming: {
      totalCents: number;
      lines: Array<{ description: string; amountCents: number; lineKey: string; clauseLabel: string | null; clauseQuote: string | null }>;
    } | null = null;

    if (isStripeConfigured() && contract.stripeCustomerId && contract.scheduleId && plan) {
      try {
        const stripe = getStripe();
        const schedule = await stripe.subscriptionSchedules.retrieve(contract.scheduleId);
        const subId = typeof schedule.subscription === "string" ? schedule.subscription : schedule.subscription?.id;
        if (subId) {
          const preview = await stripe.invoices.createPreview({
            customer: contract.stripeCustomerId,
            subscription: subId,
          });
          const mapping = await priceMapping(contract.id);
          const grouped = groupInvoiceLines(preview.lines.data, mapping);
          upcoming = {
            totalCents: preview.total,
            lines: grouped.map((g) => ({
              description: g.description,
              amountCents: g.amountCents,
              lineKey: g.lineKey,
              clauseLabel: g.clauseLabel,
              clauseQuote: clauseRows.find((c) => c.label === g.clauseLabel)?.text ?? null,
            })),
          };
        }
      } catch {
        upcoming = null;
      }
    }

    return jsonOk({
      contract: {
        id: contract.id,
        customerName: contract.customerName,
        status: contract.status,
        createdAt: contract.createdAt,
      },
      terms: plan?.terms ?? null,
      clients: clauseRows,
      invoices: invoiceViews,
      creditNotes: noteRows,
      upcoming,
    });
  });
}
