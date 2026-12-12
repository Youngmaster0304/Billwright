"use client";

import { useEffect, useRef, useState } from "react";
import { formatDateTime } from "@/lib/format";

type FeedItem = { id: string; action: string; effect: string; ts: string };

export function EventFeed() {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [state, setState] = useState<"connecting" | "live" | "error">("connecting");
  const seen = useRef(new Set<string>());

  useEffect(() => {
    const source = new EventSource("/api/events");
    source.onopen = () => setState("live");
    source.onerror = () => setState("error");
    source.addEventListener("snapshot", (event) => {
      try {
        const data = JSON.parse((event as MessageEvent).data) as {
          events: Array<{ id: string; type: string; processedAt: string | null }>;
        };
        const snapshot: FeedItem[] = data.events.map((e) => ({
          id: e.id,
          action: e.type,
          effect: `${e.type} recorded`,
          ts: e.processedAt ?? new Date().toISOString(),
        }));
        setItems((prev) => {
          const merged = [...prev];
          for (const item of snapshot) {
            if (!seen.current.has(item.id)) {
              seen.current.add(item.id);
              merged.push(item);
            }
          }
          return merged.slice(0, 100);
        });
      } catch {
        // ignore malformed snapshot
      }
    });
    source.addEventListener("message", (event) => {
      try {
        const data = JSON.parse((event as MessageEvent).data) as { kind: string; id?: string; action?: string; effect?: string; ts?: string };
        if (data.kind !== "effect" || !data.id || seen.current.has(data.id)) return;
        seen.current.add(data.id);
        setItems((prev) => [
          { id: data.id!, action: data.action ?? "webhook", effect: data.effect ?? "", ts: data.ts ?? new Date().toISOString() },
          ...prev,
        ].slice(0, 100));
      } catch {
        // ignore malformed event
      }
    });
    return () => source.close();
  }, []);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-sm">
        <span
          className={
            state === "live"
              ? "h-2 w-2 rounded-full bg-success"
              : state === "error"
                ? "h-2 w-2 rounded-full bg-danger"
                : "h-2 w-2 animate-pulse rounded-full bg-warn"
          }
          aria-hidden
        />
        <span className="text-muted">
          {state === "live" ? "Listening for webhooks" : state === "error" ? "Stream disconnected — reconnecting" : "Connecting…"}
        </span>
      </div>
      {items.length === 0 ? (
        <div className="panel p-6 text-sm text-muted">
          No webhooks yet. Start <code className="font-mono text-xs">npm run stripe:listen</code>, then pay an invoice with
          test card 4242 4242 4242 4242 to see events here.
        </div>
      ) : (
        <ol className="panel divide-y divide-line">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm">
              <span className="text-ink">{item.effect}</span>
              <span className="font-mono text-[11px] text-muted">{formatDateTime(item.ts)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
