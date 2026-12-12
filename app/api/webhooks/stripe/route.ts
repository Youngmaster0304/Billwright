import { eq } from "drizzle-orm";
import type Stripe from "stripe";
import { getDb } from "@/db/client";
import { contracts, invoices, invoiceLines, webhookEvents } from "@/db/schema";
import { jsonError, jsonOk } from "@/lib/http";
import { audit } from "@/lib/jobs";
import { getStripe } from "@/lib/stripe/client";
import { priceIdOf, priceMapping } from "@/lib/stripe/lines";
import { getEnv } from "@/lib/env";

export const runtime = "nodejs";

const HANDLED = new Set([
  "invoice.created",
  "invoice.finalized",
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.updated",
  "credit_note.created",
  "test_helpers.test_clock.ready",
]);

export async function POST(req: Request) {
  const raw = await req.text();
  const signature = req.headers.get("stripe-signature");
  const secret = getEnv().STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    return jsonError(400, "Webhook secret not configured", "Set STRIPE_WEBHOOK_SECRET from `stripe listen`.");
  }
  if (!signature) return jsonError(400, "Missing stripe-signature header");

  const stripe = getStripe();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(raw, signature, secret);
  } catch {
    return jsonError(400, "Invalid webhook signature");
  }

  const db = getDb();
  const inserted = await db
    .insert(webhookEvents)
    .values({ stripeEventId: event.id, type: event.type, payload: event as unknown as object })
    .onConflictDoNothing({ target: webhookEvents.stripeEventId })
    .returning();

  if (inserted.length === 0) {
    return jsonOk({ received: true, duplicate: true });
  }

  let effect = `${event.type} received`;
  try {
    if (HANDLED.has(event.type)) {
      effect = await handleEvent(stripe, event);
    }
    await db
      .update(webhookEvents)
      .set({ processedAt: new Date() })
      .where(eq(webhookEvents.stripeEventId, event.id));
  } catch (err) {
    effect = `${event.type} recorded; handler failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`;
  }

  await audit(null, "stripe-webhook", `webhook.${event.type}`, { effect, eventId: event.id });
  return jsonOk({ received: true, effect });
}

async function handleEvent(stripe: Stripe, event: Stripe.Event): Promise<string> {
  const db = getDb();

  if (event.type === "credit_note.created") {
    const note = event.data.object as Stripe.CreditNote;
    const invoiceId = typeof note.invoice === "string" ? note.invoice : note.invoice?.id;
    const invoiceRow = invoiceId
      ? await db.query.invoices.findFirst({ where: eq(invoices.stripeInvoiceId, invoiceId) })
      : null;
    if (invoiceRow) await db.update(invoices).set({ status: invoiceRow.status }).where(eq(invoices.id, invoiceRow.id));
    return `credit_note.created: credit note ${note.id} for ${formatMoney(note.amount)}`;
  }

  if (event.type === "test_helpers.test_clock.ready") {
    const clock = event.data.object as { id: string; status: string };
    return `test_clock.ready: clock ${clock.id} is ${clock.status}`;
  }

  if (!event.type.startsWith("invoice.")) return `${event.type} recorded`;

  const invoice = event.data.object as Stripe.Invoice;
  const customerId = typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
  const contract = customerId
    ? await db.query.contracts.findFirst({ where: eq(contracts.stripeCustomerId, customerId) })
    : null;
  if (!contract) return `${event.type}: no local contract for customer ${customerId ?? "unknown"}`;

  const existing = await db.query.invoices.findFirst({
    where: eq(invoices.stripeInvoiceId, invoice.id),
  });

  let dbInvoiceId = existing?.id;
  if (existing) {
    await db
      .update(invoices)
      .set({
        status: invoice.status ?? existing.status,
        totalCents: invoice.total,
        hostedUrl: invoice.hosted_invoice_url ?? existing.hostedUrl,
        periodStart: invoice.period_start ? new Date(invoice.period_start * 1000) : existing.periodStart,
        periodEnd: invoice.period_end ? new Date(invoice.period_end * 1000) : existing.periodEnd,
      })
      .where(eq(invoices.id, existing.id));
  } else {
    const [row] = await db
      .insert(invoices)
      .values({
        contractId: contract.id,
        stripeInvoiceId: invoice.id,
        status: invoice.status ?? "unknown",
        totalCents: invoice.total,
        hostedUrl: invoice.hosted_invoice_url ?? null,
        periodStart: invoice.period_start ? new Date(invoice.period_start * 1000) : null,
        periodEnd: invoice.period_end ? new Date(invoice.period_end * 1000) : null,
      })
      .returning();
    dbInvoiceId = row!.id;
  }

  const full = await stripe.invoices.retrieve(invoice.id, { expand: ["lines"] });
  const mapping = await priceMapping(contract.id);
  const existingLines = await db
    .select()
    .from(invoiceLines)
    .where(eq(invoiceLines.invoiceId, dbInvoiceId!));

  for (const line of full.lines.data) {
    const priceId = priceIdOf(line);
    const mapped = priceId ? mapping.get(priceId) : undefined;
    const lineKey = mapped?.key ?? (line.amount === 0 ? "zero" : `other:${line.id}`);
    const prior = existingLines.find((l) => l.stripeLineId === line.id && l.lineKey === lineKey);
    if (prior) continue;
    await db.insert(invoiceLines).values({
      invoiceId: dbInvoiceId!,
      stripeLineId: line.id,
      description: line.description ?? lineKey,
      amountCents: line.amount,
      clauseLabel: mapped?.clauseLabel ?? null,
      lineKey,
    });
  }

  const number = invoice.number ?? invoice.id;
  switch (event.type) {
    case "invoice.created":
      return `invoice.created: invoice ${number} drafted (${formatMoney(invoice.total)})`;
    case "invoice.finalized":
      return `invoice.finalized: invoice ${number} finalized (${formatMoney(invoice.total)})`;
    case "invoice.paid":
      return `invoice.paid: invoice ${number} marked paid (${formatMoney(invoice.total)})`;
    case "invoice.payment_failed":
      return `invoice.payment_failed: invoice ${number} payment failed`;
    case "invoice.updated":
      return `invoice.updated: invoice ${number} now ${formatMoney(invoice.total)}`;
    default:
      return `${event.type}: invoice ${number}`;
  }
}

function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}
