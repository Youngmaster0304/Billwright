import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { contracts } from "@/db/schema";
import { ApiError, jsonOk, withRoute } from "@/lib/http";
import { audit, latestPlan, latestSimulation } from "@/lib/jobs";

export const runtime = "nodejs";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return withRoute(async () => {
    const { id } = await ctx.params;
    const db = getDb();
    const contract = await db.query.contracts.findFirst({ where: eq(contracts.id, id) });
    if (!contract) throw new ApiError(404, "Contract not found");

    const plan = await latestPlan(id);
    if (!plan) throw new ApiError(409, "No extracted plan to activate");

    const sim = await latestSimulation(id, plan.version);
    if (!sim || !sim.passed) {
      throw new ApiError(
        409,
        "Activation blocked",
        "The latest plan version has no passing simulation. Run the simulation and fix every diff first.",
      );
    }
    if (sim.injectedError) {
      throw new ApiError(409, "Activation blocked", "The passing simulation was run with an injected error, which is impossible.");
    }
    if (!contract.stripeCustomerId || !contract.scheduleId) {
      throw new ApiError(409, "Activation blocked", "Simulation did not retain Stripe billing objects.");
    }

    await db.update(contracts).set({ status: "active" }).where(eq(contracts.id, id));
    await audit(id, "vendor", "billing.activated", {
      planVersion: plan.version,
      simulationId: sim.id,
      customerId: contract.stripeCustomerId,
      scheduleId: contract.scheduleId,
    });

    return jsonOk({ status: "active", planVersion: plan.version, simulationId: sim.id });
  });
}
