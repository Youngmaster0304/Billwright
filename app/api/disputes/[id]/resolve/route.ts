import { ApiError, jsonOk, parseJson, withRoute } from "@/lib/http";
import { resolveDispute } from "@/lib/disputes";
import { ResolveSchema } from "@/lib/validation";

export const runtime = "nodejs";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return withRoute(async () => {
    const { id } = await ctx.params;
    const body = await parseJson(req, ResolveSchema);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError(400, "Invalid dispute id");
    const result = await resolveDispute(
      id,
      body.action === "accept" ? "accepted" : "rejected",
      body.resolution,
      "vendor",
    );
    return jsonOk(result);
  });
}
