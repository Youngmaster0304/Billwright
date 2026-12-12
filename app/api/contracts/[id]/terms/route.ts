import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { billingPlans, contracts } from "@/db/schema";
import { TermsSchema, assertValidTerms, TermsValidationError } from "@/lib/extract/schema";
import { ApiError, jsonOk, parseJson, withRoute } from "@/lib/http";
import { clausesFor, audit } from "@/lib/jobs";
import { TermsPatchSchema } from "@/lib/validation";

export const runtime = "nodejs";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return withRoute(async () => {
    const { id } = await ctx.params;
    const body = await parseJson(req, TermsPatchSchema);
    const db = getDb();
    const contract = await db.query.contracts.findFirst({ where: eq(contracts.id, id) });
    if (!contract) throw new ApiError(404, "Contract not found");
    if (contract.status === "active") {
      throw new ApiError(409, "Active billing cannot be edited. Deactivate or create a new contract.");
    }

    let terms;
    try {
      terms = TermsSchema.parse(body.terms);
      assertValidTerms(terms, await clausesFor(id));
    } catch (err) {
      if (err instanceof TermsValidationError) {
        throw new ApiError(400, "Edited terms failed validation", err.issues.map((i) => `${i.path}: ${i.message}`).join("; "));
      }
      throw err;
    }

    const [last] = await db
      .select({ version: billingPlans.version })
      .from(billingPlans)
      .where(eq(billingPlans.contractId, id))
      .orderBy(desc(billingPlans.version))
      .limit(1);
    const version = (last?.version ?? 0) + 1;

    const [plan] = await db
      .insert(billingPlans)
      .values({ contractId: id, version, terms, extractorModel: "manual-edit" })
      .returning();

    await db.update(contracts).set({ status: "extracted" }).where(eq(contracts.id, id));
    await audit(id, "vendor", "terms.edited", { version, planId: plan!.id });

    return jsonOk({ plan: { id: plan!.id, version, terms } });
  });
}
