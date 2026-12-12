import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { invoices } from "@/db/schema";
import { ApiError, jsonOk, withRoute } from "@/lib/http";
import { audit } from "@/lib/jobs";
import { getStripe } from "@/lib/stripe/client";

export const runtime = "nodejs";

/** Finalizes a draft invoice when needed and returns its hosted payment page. */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return withRoute(async () => {
    const { id } = await ctx.params;
    const db = getDb();
    const invoice = await db.query.invoices.findFirst({ where: eq(invoices.id, id) });
    if (!invoice) throw new ApiError(404, "Invoice not found");

    const stripe = getStripe();
    let stripeInvoice = await stripe.invoices.retrieve(invoice.stripeInvoiceId);
    if (stripeInvoice.status === "draft") {
      stripeInvoice = await stripe.invoices.finalizeInvoice(stripeInvoice.id);
      await audit(invoice.contractId, "vendor", "invoice.finalized", { invoiceId: invoice.id });
    }
    await db
      .update(invoices)
      .set({
        status: stripeInvoice.status ?? invoice.status,
        totalCents: stripeInvoice.total,
        hostedUrl: stripeInvoice.hosted_invoice_url ?? invoice.hostedUrl,
      })
      .where(eq(invoices.id, invoice.id));

    const url = stripeInvoice.hosted_invoice_url ?? invoice.hostedUrl;
    if (!url) throw new ApiError(409, "Stripe did not return a hosted invoice page");
    return jsonOk({ hostedUrl: url, status: stripeInvoice.status });
  });
}
