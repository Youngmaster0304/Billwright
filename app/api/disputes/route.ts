import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { invoiceLines, invoices } from "@/db/schema";
import { ApiError, jsonOk, parseJson, withRoute } from "@/lib/http";
import { listOpenDisputes, openDispute } from "@/lib/disputes";
import { DisputeSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return withRoute(async () => {
    const rows = await listOpenDisputes();
    return jsonOk({ disputes: rows });
  });
}

export async function POST(req: Request) {
  return withRoute(async () => {
    const body = await parseJson(req, DisputeSchema);
    const db = getDb();
    const line = await db.query.invoiceLines.findFirst({ where: eq(invoiceLines.id, body.invoiceLineId) });
    if (!line) throw new ApiError(404, "Invoice line not found");
    const invoice = await db.query.invoices.findFirst({ where: eq(invoices.id, line.invoiceId) });
    if (!invoice) throw new ApiError(404, "Invoice not found");
    const { contracts } = await import("@/db/schema");
    const contract = await db.query.contracts.findFirst({ where: eq(contracts.id, invoice.contractId) });
    if (!contract || contract.portalToken !== body.token) {
      throw new ApiError(403, "This portal link cannot dispute that invoice line");
    }
    const dispute = await openDispute(body.invoiceLineId, body.reason, "buyer");
    return jsonOk({ dispute }, 201);
  });
}
