import { after } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { contracts } from "@/db/schema";
import { ApiError, jsonOk, parseJson, withRoute } from "@/lib/http";
import { createJob, processSimulation } from "@/lib/jobs";
import { SimulateSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return withRoute(async () => {
    const { id } = await ctx.params;
    const body = await parseJson(req, SimulateSchema);
    const db = getDb();
    const contract = await db.query.contracts.findFirst({ where: eq(contracts.id, id) });
    if (!contract) throw new ApiError(404, "Contract not found");
    if (!contract.pdfPath) throw new ApiError(409, "Contract has no PDF");

    const jobId = await createJob("simulate", id);
    after(() => processSimulation(jobId, id, body.injectError ?? null));
    return jsonOk({ jobId }, 202);
  });
}
