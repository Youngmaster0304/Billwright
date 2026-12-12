"use client";

import { formatCents, lineLabel } from "@/lib/format";
import { StatusBadge } from "./StatusBadge";

type Diff = {
  invoiceIndex: number;
  lineKey: string;
  expectedCents: number;
  stripeCents: number;
  clauseLabel: string | null;
  matched: boolean;
};

type InvoiceView = {
  id: string;
  status: string;
  totalCents: number;
  periodStart: string | Date | null;
  lines: Array<{ lineKey: string; description: string; amountCents: number; clauseLabel: string | null }>;
};

type Clause = { label: string; text: string; page: number };

export function DiffTable({
  diff,
  invoices,
  clauses,
}: {
  diff: Diff[];
  invoices: InvoiceView[];
  clauses: Clause[];
}) {
  const byInvoice = new Map<number, Diff[]>();
  for (const d of diff) {
    byInvoice.set(d.invoiceIndex, [...(byInvoice.get(d.invoiceIndex) ?? []), d]);
  }

  if (diff.length === 0) {
    return (
      <div className="panel p-6 text-sm text-muted">
        No diff yet. Run a simulation to compare Stripe’s invoices with the calculator.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {[...byInvoice.entries()]
        .sort(([a], [b]) => a - b)
        .map(([index, rows]) => {
          const totalRow = rows.find((r) => r.lineKey === "total");
          const invoice = invoices[index - 1];
          const blocked = rows.some((r) => !r.matched);
          return (
            <section key={index} className="panel overflow-hidden">
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold">Invoice {index}</h3>
                  <StatusBadge status={blocked ? "blocked" : "passed"} label={blocked ? "Differs" : "Matches"} />
                  {invoice ? <StatusBadge status={invoice.status} /> : null}
                </div>
                <div className="text-right text-xs text-muted">
                  Stripe total{" "}
                  <span className="money ml-1 font-medium text-ink">{formatCents(totalRow?.stripeCents ?? 0)}</span>
                </div>
              </header>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                      <th className="px-4 py-2 font-medium">Line</th>
                      <th className="px-4 py-2 text-right font-medium">Contract expects</th>
                      <th className="px-4 py-2 text-right font-medium">Stripe</th>
                      <th className="px-4 py-2 font-medium">Source</th>
                      <th className="px-4 py-2 font-medium">State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows
                      .filter((r) => r.lineKey !== "total")
                      .map((row) => (
                        <tr
                          key={row.lineKey}
                          className={row.matched ? "border-b border-line/60" : "border-b border-danger/20 bg-dangerSoft/40"}
                        >
                          <td className="px-4 py-2">
                            <div className="font-medium">{lineLabel(row.lineKey)}</div>
                            <div className="max-w-md truncate text-xs text-muted">
                              {invoice?.lines.find((l) => l.lineKey === row.lineKey)?.description ?? ""}
                            </div>
                          </td>
                          <td className="money px-4 py-2">{formatCents(row.expectedCents)}</td>
                          <td className="money px-4 py-2">{formatCents(row.stripeCents)}</td>
                          <td className="px-4 py-2">
                            {row.clauseLabel ? (
                              <span className="font-mono text-[11px] text-accent" title={quoteFor(clauses, row.clauseLabel)}>
                                {row.clauseLabel}
                              </span>
                            ) : (
                              <span className="text-xs text-muted">—</span>
                            )}
                          </td>
                          <td className="px-4 py-2">
                            {row.matched ? (
                              <span className="text-xs text-success">Match</span>
                            ) : (
                              <span className="text-xs font-medium text-danger">
                                Off by {formatCents(Math.abs(row.expectedCents - row.stripeCents))}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    <tr className="bg-surface/70">
                      <td className="px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted">Total</td>
                      <td className="money px-4 py-2 font-semibold">{formatCents(totalRow?.expectedCents ?? 0)}</td>
                      <td className="money px-4 py-2 font-semibold">{formatCents(totalRow?.stripeCents ?? 0)}</td>
                      <td className="px-4 py-2" />
                      <td className="px-4 py-2">
                        {totalRow?.matched ? (
                          <span className="text-xs text-success">Match</span>
                        ) : (
                          <span className="text-xs font-medium text-danger">Total differs</span>
                        )}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          );
        })}
    </div>
  );
}

function quoteFor(clauses: Clause[], label: string): string {
  return clauses.find((c) => c.label === label)?.text.slice(0, 240) ?? label;
}
