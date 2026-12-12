import { and, asc, like, gt } from "drizzle-orm";
import { getDb } from "@/db/client";
import { auditLog, webhookEvents } from "@/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server-Sent Events feed of webhook + reconciliation effects. The UI opens an
 * EventSource so a webhook's effect is visible while the demo runs.
 */
export async function GET(req: Request) {
  const db = getDb();
  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: unknown, event = "message") => {
        if (closed) return;
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      const recent = await db.select().from(webhookEvents).limit(20);
      send(
        {
          kind: "snapshot",
          events: recent.map((e) => ({ id: e.stripeEventId, type: e.type, processedAt: e.processedAt })),
        },
        "snapshot",
      );

      let lastTs = new Date(Date.now() - 1000);
      let lastId: string | null = null;
      const started = Date.now();

      const tick = async () => {
        if (closed) return;
        const rows = await db
          .select()
          .from(auditLog)
          .where(and(like(auditLog.action, "webhook.%"), gt(auditLog.ts, lastTs)))
          .orderBy(asc(auditLog.ts))
          .limit(50);
        for (const row of rows) {
          if (lastId === row.id) continue;
          lastId = row.id;
          lastTs = row.ts;
          send({
            kind: "effect",
            id: row.id,
            action: row.action,
            effect: (row.detail as { effect?: string })?.effect ?? row.action,
            ts: row.ts,
          });
        }
        if (Date.now() - started > 15 * 60_000) {
          closed = true;
          controller.close();
        }
      };

      await tick();
      const interval = setInterval(() => {
        void tick().catch(() => {
          closed = true;
          clearInterval(interval);
          try {
            controller.close();
          } catch {
            // already closed
          }
        });
      }, 2000);

      req.signal.addEventListener("abort", () => {
        closed = true;
        clearInterval(interval);
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    },
  });
}
