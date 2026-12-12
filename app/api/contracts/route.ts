import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { after } from "next/server";
import { desc } from "drizzle-orm";
import { getDb } from "@/db/client";
import { billingPlans, contracts, simulations, vendors } from "@/db/schema";
import { ApiError, jsonOk, withRoute } from "@/lib/http";
import { createJob, processExtraction } from "@/lib/jobs";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_BYTES = 10 * 1024 * 1024;

export async function GET() {
  return withRoute(async () => {
    const db = getDb();
    const rows = await db.select().from(contracts).orderBy(desc(contracts.createdAt));
    const plans = await db.select().from(billingPlans);
    const sims = await db.select().from(simulations);
    const result = rows.map((c) => {
      const plan = plans
        .filter((p) => p.contractId === c.id)
        .sort((a, b) => b.version - a.version)[0];
      const sim = sims
        .filter((s) => s.contractId === c.id)
        .sort((a, b) => b.ranAt.getTime() - a.ranAt.getTime())[0];
      return {
        id: c.id,
        customerName: c.customerName,
        status: c.status,
        createdAt: c.createdAt,
        portalToken: c.portalToken,
        planVersion: plan?.version ?? null,
        simulation: sim
          ? { passed: sim.passed, injectedError: sim.injectedError, planVersion: sim.planVersion, ranAt: sim.ranAt }
          : null,
      };
    });
    return jsonOk({ contracts: result });
  });
}

export async function POST(req: Request) {
  return withRoute(async () => {
    const form = await req.formData().catch(() => null);
    if (!form) throw new ApiError(400, "Expected multipart/form-data with a PDF file");
    const file = form.get("file");
    if (!(file instanceof File)) throw new ApiError(400, "Missing PDF file field 'file'");
    if (file.size === 0) throw new ApiError(400, "Uploaded file is empty");
    if (file.size > MAX_BYTES) throw new ApiError(413, "PDF exceeds the 10 MB limit");

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.subarray(0, 4).toString("ascii") !== "%PDF") {
      throw new ApiError(400, "Uploaded file is not a PDF");
    }

    const db = getDb();
    const id = crypto.randomUUID();
    const isVercel = Boolean(process.env.VERCEL);
    const pdfDir = isVercel
      ? path.join(os.tmpdir(), "billwright-pdfs")
      : path.join(process.cwd(), "storage", "pdfs");
    const pdfDiskPath = path.join(pdfDir, `${id}.pdf`);
    const pdfPath = isVercel ? pdfDiskPath : path.join("storage", "pdfs", `${id}.pdf`);
    if (!isVercel) {
      await fs.mkdir(pdfDir, { recursive: true });
      await fs.writeFile(pdfDiskPath, buffer);
    }

    const [vendor] = await db
      .insert(vendors)
      .values({ name: "Northwind Analytics, Inc." })
      .returning();

    const [contract] = await db
      .insert(contracts)
      .values({
        id,
        vendorId: vendor!.id,
        customerName: "Pending extraction",
        status: "uploaded",
        pdfPath,
        pdfBase64: buffer.toString("base64"),
        portalToken: randomBytes(16).toString("hex"),
      })
      .returning();

    const jobId = await createJob("extract", contract!.id);
    after(() => processExtraction(jobId, contract!.id));

    return jsonOk({ id: contract!.id, jobId }, 201);
  });
}
