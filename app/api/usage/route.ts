import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { getDb } from "@/db/client";
import { contracts, usageEvents } from "@/db/schema";
import { ApiError, jsonOk, parseJson, withRoute } from "@/lib/http";
import { latestPlan } from "@/lib/jobs";
import { getStripe } from "@/lib/stripe/client";
import { meterEventName } from "@/lib/stripe/provision";
import { UsageSchema } from "@/lib/validation";

export const runtime = "nodejs";

export async function POST(req: Request) {
  return withRoute(async () => {
    const body = await parseJson(req, UsageSchema);
    const db = getDb();
    const contract = await db.query.contracts.findFirst({ where: eq(contracts.id, body.contractId) });
    if (!contract) throw new ApiError(404, "Contract not found");
    if (contract.status !== "active") throw new ApiError(409, "Contract is not active yet");
    if (!contract.stripeCustomerId) throw new ApiError(409, "Contract has no Stripe customer");

    const plan = await latestPlan(body.contractId);
    if (!plan) throw new ApiError(409, "Contract has no billing plan");
    const meter = body.meterKey
      ? plan.terms.meters.find((m) => m.key === body.meterKey)
      : plan.terms.meters[0];
    if (!meter) throw new ApiError(400, "Unknown meter key");

    const eventName = meterEventName(body.contractId, plan.version, meter.key, contract.testClockId ?? undefined);
    const ts = body.ts ? new Date(body.ts) : new Date(Date.now() - 60_000);
    const identifier = `app-${randomUUID()}`;

    const stripe = getStripe();
    const event = await stripe.billing.meterEvents.create({
      event_name: eventName,
      identifier,
      payload: { value: String(body.value), stripe_customer_id: contract.stripeCustomerId },
      timestamp: Math.floor(ts.getTime() / 1000),
    });

    await db.insert(usageEvents).values({
      contractId: body.contractId,
      meterKey: meter.key,
      value: body.value,
      ts,
      stripeIdentifier: event.identifier,
    });

    return jsonOk({ received: true, identifier: event.identifier, meterKey: meter.key }, 202);
  });
}
