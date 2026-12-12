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
    if (!contract) throw new ApiError(404, "PDF not found");
    let data: Uint8Array;
    if (contract.pdfBase64) {
      data = new Uint8Array(Buffer.from(contract.pdfBase64, "base64"));
    } else if (contract.pdfPath) {
      const resolvedPath = path.isAbsolute(contract.pdfPath)
        ? contract.pdfPath
        : path.join(process.cwd(), ...contract.pdfPath.replace(/\\/g, "/").split("/"));
      data = new Uint8Array(await fs.readFile(resolvedPath));
    } else {
      throw new ApiError(404, "PDF not found");
    }
    return new Response(new Uint8Array(data), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `inline; filename="contract-${id}.pdf"`,
        "cache-control": "private, max-age=60",
      },
    });
  });
}
