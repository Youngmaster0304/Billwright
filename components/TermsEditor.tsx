"use client";

import { useState } from "react";
import type { Terms } from "@/lib/extract/schema";
import { ClauseChip } from "./ClauseChip";

type Props = {
  terms: Terms;
  onFocusClause: (label: string) => void;
  onSave: (terms: Terms) => Promise<void>;
  saving: boolean;
  error: string | null;
};

function toDollars(cents: number): string {
  return (cents / 100).toFixed(2);
}

function parseDollars(value: string): number {
  const n = Number(value.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

function unitToDollars(centsDecimal: string): string {
  const n = Number(centsDecimal) / 100;
  return Number.isFinite(n) ? String(Number(n.toFixed(6))) : "0";
}

function dollarsToUnit(value: string): string {
  const n = Number(value.replace(/[$,\s]/g, "")) * 100;
  if (!Number.isFinite(n) || n <= 0) return "0";
  return String(Number(n.toFixed(6)));
}

export function TermsEditor({ terms, onFocusClause, onSave, saving, error }: Props) {
  const [draft, setDraft] = useState<Terms>(() => structuredClone(terms));
  const [dirty, setDirty] = useState(false);

  function update(fn: (t: Terms) => void) {
    const next = structuredClone(draft);
    fn(next);
    setDraft(next);
    setDirty(true);
  }

  return (
    <div className="flex min-h-0 flex-col gap-5">
      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Parties and term</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="label">Customer</span>
            <input
              className="input"
              value={draft.customer_name}
              onChange={(e) => update((t) => void (t.customer_name = e.target.value))}
            />
          </label>
          <label className="space-y-1">
            <span className="label">Vendor</span>
            <input
              className="input"
              value={draft.vendor_name}
              onChange={(e) => update((t) => void (t.vendor_name = e.target.value))}
            />
          </label>
          <label className="space-y-1">
            <span className="label">Start date</span>
            <input
              type="date"
              className="input"
              value={draft.start_date}
              onChange={(e) => update((t) => void (t.start_date = e.target.value))}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="label">Term (months)</span>
              <input
                type="number"
                min={1}
                className="input"
                value={draft.term_months}
                onChange={(e) => update((t) => void (t.term_months = Number(e.target.value)))}
              />
            </label>
            <label className="space-y-1">
              <span className="label">Net days</span>
              <input
                type="number"
                min={0}
                className="input"
                value={draft.payment_terms_days}
                onChange={(e) => update((t) => void (t.payment_terms_days = Number(e.target.value)))}
              />
            </label>
          </div>
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-baseline justify-between">
          <h3 className="text-sm font-semibold">Platform fee (billed in advance)</h3>
          <button
            type="button"
            className="text-xs text-accent hover:underline"
            onClick={() =>
              update((t) => {
                const last = t.platform_fee_phases[t.platform_fee_phases.length - 1];
                const nextFrom = last ? (last.to_month ?? last.from_month) + 1 : 1;
                t.platform_fee_phases.push({
                  from_month: nextFrom,
                  to_month: null,
                  monthly_cents: last?.monthly_cents ?? 0,
                  source: last?.source ?? { clause_label: "", page: 1, quote: "" },
                });
                if (last) last.to_month = nextFrom - 1;
              })
            }
          >
            Add phase
          </button>
        </div>
        {draft.platform_fee_phases.map((phase, i) => (
          <div key={i} className="rounded-md border border-line p-2.5">
            <div className="flex flex-wrap items-end gap-2">
              <label className="w-20 space-y-1">
                <span className="label">From</span>
                <input
                  type="number"
                  min={1}
                  className="input"
                  value={phase.from_month}
                  onChange={(e) => update((t) => void (t.platform_fee_phases[i]!.from_month = Number(e.target.value)))}
                />
              </label>
              <label className="w-24 space-y-1">
                <span className="label">To (blank = open)</span>
                <input
                  type="number"
                  min={1}
                  className="input"
                  value={phase.to_month ?? ""}
                  onChange={(e) =>
                    update(
                      (t) =>
                        void (t.platform_fee_phases[i]!.to_month = e.target.value === "" ? null : Number(e.target.value)),
                    )
                  }
                />
              </label>
              <label className="w-36 space-y-1">
                <span className="label">Monthly USD</span>
                <input
                  className="input money"
                  value={toDollars(phase.monthly_cents)}
                  onChange={(e) =>
                    update((t) => void (t.platform_fee_phases[i]!.monthly_cents = parseDollars(e.target.value)))
                  }
                />
              </label>
              <div className="pb-1">
                <ClauseChip
                  source={{ clause_label: phase.source.clause_label, page: phase.source.page, quote: phase.source.quote }}
                  onFocusClause={onFocusClause}
                />
              </div>
            </div>
          </div>
        ))}
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Metered usage (billed in arrears, graduated)</h3>
        {draft.meters.map((meter, mi) => (
          <div key={mi} className="space-y-2 rounded-md border border-line p-2.5">
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="label">Key</span>
                <input
                  className="input font-mono text-xs"
                  value={meter.key}
                  onChange={(e) => update((t) => void (t.meters[mi]!.key = e.target.value))}
                />
              </label>
              <label className="space-y-1">
                <span className="label">Display name</span>
                <input
                  className="input"
                  value={meter.display_name}
                  onChange={(e) => update((t) => void (t.meters[mi]!.display_name = e.target.value))}
                />
              </label>
              <label className="space-y-1">
                <span className="label">Unit label</span>
                <input
                  className="input"
                  value={meter.unit_label}
                  onChange={(e) => update((t) => void (t.meters[mi]!.unit_label = e.target.value))}
                />
              </label>
              <div className="flex items-end pb-1">
                <ClauseChip source={meter.source} onFocusClause={onFocusClause} />
              </div>
            </div>
            <div className="space-y-1.5">
              {meter.tiers.map((tier, ti) => (
                <div key={ti} className="flex flex-wrap items-end gap-2">
                  <label className="w-28 space-y-1">
                    <span className="label">Up to</span>
                    <input
                      type="number"
                      min={1}
                      className="input"
                      placeholder="open-ended"
                      value={tier.up_to ?? ""}
                      onChange={(e) =>
                        update(
                          (t) =>
                            void (t.meters[mi]!.tiers[ti]!.up_to = e.target.value === "" ? null : Number(e.target.value)),
                        )
                      }
                    />
                  </label>
                  <label className="w-32 space-y-1">
                    <span className="label">USD / unit</span>
                    <input
                      className="input money"
                      value={unitToDollars(tier.unit_price_cents_decimal)}
                      onChange={(e) =>
                        update(
                          (t) => void (t.meters[mi]!.tiers[ti]!.unit_price_cents_decimal = dollarsToUnit(e.target.value)),
                        )
                      }
                    />
                  </label>
                  <div className="pb-1">
                    <ClauseChip source={tier.source} onFocusClause={onFocusClause} compact />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Prepaid commitment</h3>
        {draft.prepaid_commit ? (
          <div className="grid grid-cols-1 gap-2 rounded-md border border-line p-2.5 sm:grid-cols-3">
            <label className="space-y-1">
              <span className="label">Amount USD</span>
              <input
                className="input money"
                value={toDollars(draft.prepaid_commit.amount_cents)}
                onChange={(e) =>
                  update((t) => void (t.prepaid_commit!.amount_cents = parseDollars(e.target.value)))
                }
              />
            </label>
            <label className="space-y-1">
              <span className="label">Valid from</span>
              <input
                type="date"
                className="input"
                value={draft.prepaid_commit.valid_from}
                onChange={(e) => update((t) => void (t.prepaid_commit!.valid_from = e.target.value))}
              />
            </label>
            <label className="space-y-1">
              <span className="label">Valid to</span>
              <input
                type="date"
                className="input"
                value={draft.prepaid_commit.valid_to}
                onChange={(e) => update((t) => void (t.prepaid_commit!.valid_to = e.target.value))}
              />
            </label>
            <div className="sm:col-span-3">
              <ClauseChip source={draft.prepaid_commit.source} onFocusClause={onFocusClause} />
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted">No prepaid credit in this contract.</p>
        )}
      </section>

      {error ? (
        <p className="rounded-md border border-danger/20 bg-dangerSoft px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}

      <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center justify-between gap-2 border-t border-line bg-panel/95 px-1 py-3">
        <span className="text-xs text-muted">
          {dirty ? "Unsaved changes create a new plan version." : "No unsaved changes."}
        </span>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!dirty || saving}
          onClick={async () => {
            await onSave(draft);
            setDirty(false);
          }}
        >
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>
    </div>
  );
}
