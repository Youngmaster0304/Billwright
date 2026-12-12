import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { billingPlans, clauses, contracts, diffLines, simulations } from "@/db/schema";
import { ApiError, jsonOk, withRoute } from "@/lib/http";
import { invoicesForContract, latestPlan } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return withRoute(async () => {
    const { id } = await ctx.params;
    const db = getDb();
    const contract = await db.query.contracts.findFirst({ where: eq(contracts.id, id) });
    if (!contract) throw new ApiError(404, "Contract not found");

    const clauseRows = await db.select().from(clauses).where(eq(clauses.contractId, id));
    const plans = await db
      .select()
      .from(billingPlans)
      .where(eq(billingPlans.contractId, id))
      .orderBy(desc(billingPlans.version));
    const plan = await latestPlan(id);

    const sim = await db.query.simulations.findFirst({
      where: eq(simulations.contractId, id),
      orderBy: [desc(simulations.ranAt)],
    });
    const diffs = sim ? await db.select().from(diffLines).where(eq(diffLines.simulationId, sim.id)) : [];
    const invoices = await invoicesForContract(id);

    return jsonOk({
      contract,
      clauses: clauseRows,
      plans: plans.map((p) => ({
        id: p.id,
        version: p.version,
        extractorModel: p.extractorModel,
        createdAt: p.createdAt,
      })),
      latestPlan: plan ? { id: plan.id, version: plan.version, terms: plan.terms } : null,
      latestSimulation: sim ? { ...sim, diff: diffs } : null,
      invoices,
    });
  });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return withRoute(async () => {
    const { id } = await ctx.params;
    const db = getDb();
    await db.delete(contracts).where(eq(contracts.id, id));
    return jsonOk({ deleted: true });
  });
}
