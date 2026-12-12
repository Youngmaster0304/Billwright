"use client";

import { useCallback, useEffect, useState } from "react";
import { StatusBadge } from "@/components/StatusBadge";
import { formatCents, lineLabel } from "@/lib/format";

type Recheck = {
  lineKey: string;
  expectedCents: number | null;
  stripeCents: number;
  clauseLabel: string | null;
  clauseQuote: string | null;
  explanation: string;
};
type Row = {
  dispute: { id: string; reason: string; status: string; resolution: string | null; createdAt: string };
  line: { id: string; description: string; amountCents: number; lineKey: string } | null;
  recheck: Recheck | null;
};

export default function DisputesPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/disputes", { cache: "no-store" });
      const data = (await res.json()) as { disputes?: Row[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Could not load disputes");
      setRows(data.disputes ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load disputes");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function resolve(id: string, action: "accept" | "reject") {
    const resolution = resolutions[id]?.trim();
    if (!resolution) {
      setError("Write a resolution note before resolving.");
      return;
    }
    setBusy(id);
    setError(null);
    try {
      const res = await fetch(`/api/disputes/${id}/resolve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, resolution }),
      });
      const data = (await res.json()) as { applied?: string; error?: string; detail?: string };
      if (!res.ok) throw new Error(data.detail ?? data.error ?? "Resolve failed");
      setError(null);
      await load();
      if (data.applied === "credit_note") alert("Accepted — a Stripe credit note was issued for this invoice.");
      if (data.applied === "draft_correction") alert("Accepted — corrected on the draft invoice.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Resolve failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Disputes</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Each buyer dispute is rechecked against the contract clause and the calculator before you resolve it.
          Accepting a dispute on a finalized invoice issues a Stripe credit note; on a draft it posts a correcting item.
        </p>
      </div>
      {error ? (
        <p className="rounded-md border border-danger/20 bg-dangerSoft px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      {loading ? (
        <p className="text-sm text-muted">Loading disputes…</p>
      ) : rows.length === 0 ? (
        <div className="panel p-6 text-sm text-muted">No disputes yet. Buyers raise them from their portal link.</div>
      ) : (
        <div className="space-y-4">
          {rows.map((row) => (
            <article key={row.dispute.id} className="panel p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">
                  {row.line ? lineLabel(row.line.lineKey) : "Invoice line"} — {row.line ? formatCents(row.line.amountCents) : ""}
                </h2>
                <StatusBadge status={row.dispute.status} />
              </div>
              <p className="mt-2 text-sm text-ink">“{row.dispute.reason}”</p>
              {row.line ? <p className="mt-1 text-xs text-muted">{row.line.description}</p> : null}
              {row.recheck ? (
                <div className="mt-3 rounded-md bg-surface p-3 text-sm">
                  <p>
                    <span className="text-muted">Calculator expects:</span>{" "}
                    <strong>{row.recheck.expectedCents === null ? "—" : formatCents(row.recheck.expectedCents)}</strong>
                    {" · "}
                    <span className="text-muted">Stripe charged:</span>{" "}
                    <strong>{formatCents(row.recheck.stripeCents)}</strong>
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {row.recheck.clauseLabel ? `${row.recheck.clauseLabel}: ` : ""}
                    {row.recheck.clauseQuote ?? row.recheck.explanation}
                  </p>
                </div>
              ) : null}
              {row.dispute.status === "open" ? (
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  <label className="min-w-[260px] flex-1 space-y-1">
                    <span className="label">Resolution note</span>
                    <input
                      className="input"
                      placeholder="e.g. Contract clause 4 caps this tier — credit issued."
                      value={resolutions[row.dispute.id] ?? ""}
                      onChange={(e) => setResolutions((r) => ({ ...r, [row.dispute.id]: e.target.value }))}
                    />
                  </label>
                  <button type="button" className="btn btn-danger" disabled={busy === row.dispute.id} onClick={() => void resolve(row.dispute.id, "accept")}>
                    Accept & credit
                  </button>
                  <button type="button" className="btn" disabled={busy === row.dispute.id} onClick={() => void resolve(row.dispute.id, "reject")}>
                    Reject with explanation
                  </button>
                </div>
              ) : row.dispute.resolution ? (
                <p className="mt-2 text-xs text-muted">Resolution: {row.dispute.resolution}</p>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
