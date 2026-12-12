"use client";

import { use, useCallback, useEffect, useState } from "react";
import { StatusBadge } from "@/components/StatusBadge";
import { ClauseChip } from "@/components/ClauseChip";
import { formatCents, formatDate, lineLabel } from "@/lib/format";

type Line = {
  id: string;
  description: string;
  amountCents: number;
  lineKey: string;
  clauseLabel: string | null;
  clauseQuote: string | null;
  disputes: Array<{ id: string; status: string; resolution: string | null }>;
};
type Invoice = {
  id: string;
  status: string;
  totalCents: number;
  hostedUrl: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  lines: Line[];
};
type UpcomingLine = { description: string; amountCents: number; lineKey: string; clauseLabel: string | null; clauseQuote: string | null };
type Data = {
  contract: { customerName: string; status: string };
  invoices: Invoice[];
  upcoming: { totalCents: number; lines: UpcomingLine[] } | null;
};

export default function PortalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/preview/${token}`, { cache: "no-store" });
    const json = (await res.json()) as Data & { error?: string };
    if (!res.ok) {
      setError(json.error ?? "Portal link not found");
      return;
    }
    setData(json);
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function dispute(lineId: string) {
    const reason = reasons[lineId]?.trim();
    if (!reason || reason.length < 5) {
      setError("Please describe the issue in a few words (at least 5 characters).");
      return;
    }
    setBusy(lineId);
    setError(null);
    try {
      const res = await fetch("/api/disputes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, invoiceLineId: lineId, reason }),
      });
      const json = (await res.json()) as { error?: string; detail?: string };
      if (!res.ok) throw new Error(json.detail ?? json.error ?? "Could not raise dispute");
      setNotice("Dispute raised. The vendor will recheck this line against the contract and reply here.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not raise dispute");
    } finally {
      setBusy(null);
    }
  }

  if (error && !data) {
    return (
      <p className="rounded-md border border-danger/20 bg-dangerSoft px-3 py-2 text-sm text-danger" role="alert">
        {error}
      </p>
    );
  }
  if (!data) return <p className="text-sm text-muted">Loading your billing portal…</p>;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Billing portal — {data.contract.customerName}</h1>
        <p className="mt-1 text-sm text-muted">
          Every line shows the contract clause it comes from. If a line looks wrong, dispute it and we recheck it
          against the clause before issuing any credit.
        </p>
      </div>

      {notice ? (
        <p className="rounded-md border border-success/20 bg-successSoft px-3 py-2 text-sm text-success" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="rounded-md border border-danger/20 bg-dangerSoft px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}

      {data.upcoming ? (
        <section className="panel p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Upcoming invoice (preview)</h2>
            <span className="money font-medium">{formatCents(data.upcoming.totalCents)}</span>
          </div>
          <ul className="mt-2 divide-y divide-line/60 text-sm">
            {data.upcoming.lines.map((l, i) => (
              <li key={i} className="flex items-center justify-between gap-3 py-2">
                <span>
                  <span className="font-medium">{lineLabel(l.lineKey)}</span>{" "}
                  <span className="text-xs text-muted">{l.description}</span>
                </span>
                <span className="money">{formatCents(l.amountCents)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data.invoices.length === 0 ? (
        <div className="panel p-6 text-sm text-muted">No invoices yet.</div>
      ) : (
        data.invoices.map((inv, idx) => (
          <section key={inv.id} className="panel overflow-hidden">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold">Invoice {idx + 1}</h2>
                <StatusBadge status={inv.status} />
                <span className="text-xs text-muted">
                  {formatDate(inv.periodStart)} – {formatDate(inv.periodEnd)}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="money font-medium">{formatCents(inv.totalCents)}</span>
                {inv.hostedUrl ? (
                  <a className="btn" href={inv.hostedUrl} target="_blank" rel="noreferrer">
                    Pay in Stripe
                  </a>
                ) : null}
              </div>
            </header>
            <div className="divide-y divide-line/60">
              {inv.lines.map((line) => (
                <div key={line.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="font-medium">{lineLabel(line.lineKey)}</span>
                    <span className="money">{formatCents(line.amountCents)}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted">{line.description}</p>
                  <div className="mt-1.5">
                    <ClauseChip
                      source={{ clause_label: line.clauseLabel, quote: line.clauseQuote }}
                      compact
                    />
                  </div>
                  {line.disputes.length > 0 ? (
                    <div className="mt-2 space-y-1">
                      {line.disputes.map((d) => (
                        <p key={d.id} className="text-xs">
                          <StatusBadge status={d.status} />{" "}
                          <span className="text-muted">{d.resolution ?? "Under review by the vendor."}</span>
                        </p>
                      ))}
                    </div>
                  ) : (
                    <div className="mt-2 flex flex-wrap items-end gap-2">
                      <label className="min-w-[220px] flex-1 space-y-1">
                        <span className="label">Dispute this line</span>
                        <input
                          className="input"
                          placeholder="e.g. Usage looks higher than our dashboard"
                          value={reasons[line.id] ?? ""}
                          onChange={(e) => setReasons((r) => ({ ...r, [line.id]: e.target.value }))}
                        />
                      </label>
                      <button type="button" className="btn" disabled={busy === line.id} onClick={() => void dispute(line.id)}>
                        {busy === line.id ? "Sending…" : "Raise dispute"}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
