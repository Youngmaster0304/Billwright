"use client";

import { useState } from "react";

export type ClauseRef = { clause_label?: string | null; page?: number | null; quote?: string | null };

/**
 * A compact, auditable reference: the clause label plus the verbatim quote. Used
 * beside every extracted term and every invoice line.
 */
export function ClauseChip({
  source,
  onFocusClause,
  compact = false,
}: {
  source: ClauseRef;
  onFocusClause?: (label: string) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const label = source.clause_label ?? "No clause";
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          if (source.clause_label) onFocusClause?.(source.clause_label);
        }}
        className="inline-flex items-center gap-1 rounded border border-accent/20 bg-accentSoft px-1.5 py-0.5 font-mono text-[11px] text-accent hover:border-accent/50"
        aria-expanded={open}
        title={source.quote ?? label}
      >
        {label}
        {source.page ? <span className="text-accent/60">p.{source.page}</span> : null}
      </button>
      {open && source.quote ? (
        <span
          className={
            compact
              ? "max-w-xs text-xs text-muted"
              : "max-w-md border-l-2 border-accent/30 pl-2 text-xs italic text-muted"
          }
        >
          “{source.quote}”
        </span>
      ) : null}
    </span>
  );
}
