import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { contracts } from "@/db/schema";
import { ApiError, withRoute } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return withRoute(async () => {
    const { id } = await ctx.params;
    const db = getDb();
    const contract = await db.query.contracts.findFirst({ where: eq(contracts.id, id) });
    if (!contract?.pdfPath) throw new ApiError(404, "PDF not found");
    const data = await fs.readFile(path.join(process.cwd(), contract.pdfPath));
    return new Response(new Uint8Array(data), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `inline; filename="contract-${id}.pdf"`,
        "cache-control": "private, max-age=60",
      },
    });
  });
}
