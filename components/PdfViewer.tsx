"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type Clause = { id: string; label: string; page: number; text: string };

/**
 * Split-view PDF reader: the PDF is framed at the cited page, while the clause
 * transcript below highlights the verbatim quote the term is based on.
 */
export function PdfViewer({
  contractId,
  clauses,
  activeLabel,
  quote,
}: {
  contractId: string;
  clauses: Clause[];
  activeLabel: string | null;
  quote: string | null;
}) {
  const active = clauses.find((c) => c.label === activeLabel) ?? clauses[0];
  const [page, setPage] = useState(active?.page ?? 1);
  const frameKey = useRef(0);

  useEffect(() => {
    if (active) {
      setPage(active.page);
      frameKey.current += 1;
    }
  }, [active?.label, active]);

  const highlighted = useMemo(() => {
    if (!active) return null;
    const text = active.text.replace(/\s+/g, " ");
    if (!quote) return { before: text, mark: "", after: "" };
    const normalizedQuote = quote.replace(/\s+/g, " ");
    const idx = text.toLowerCase().indexOf(normalizedQuote.toLowerCase());
    if (idx === -1) return { before: text, mark: "", after: "" };
    return {
      before: text.slice(0, idx),
      mark: text.slice(idx, idx + normalizedQuote.length),
      after: text.slice(idx + normalizedQuote.length),
    };
  }, [active, quote]);

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="label">Source contract</span>
        <span className="text-xs text-muted">Page {page}</span>
      </div>
      <iframe
        key={`${contractId}-${page}-${frameKey.current}`}
        src={`/api/contracts/${contractId}/pdf#page=${page}&zoom=page-width&toolbar=0`}
        title="Contract PDF"
        className="h-[380px] w-full rounded-md border border-line bg-white"
      />
      {active ? (
        <div className="min-h-[120px] rounded-md border border-line bg-panel p-3">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-mono text-xs text-accent">{active.label}</span>
            <span className="text-[11px] text-muted">page {active.page}</span>
          </div>
          <p className="text-sm leading-relaxed text-ink">
            {highlighted?.before}
            {highlighted?.mark ? (
              <mark className="rounded bg-[#fff1b8] px-0.5 text-ink">{highlighted.mark}</mark>
            ) : null}
            {highlighted?.after}
          </p>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        {clauses.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => {
              setPage(c.page);
              frameKey.current += 1;
            }}
            className={
              c.label === active?.label
                ? "rounded border border-accent bg-accentSoft px-2 py-0.5 text-xs text-accent"
                : "rounded border border-line px-2 py-0.5 text-xs text-muted hover:border-accent/40 hover:text-ink"
            }
          >
            {c.label}
          </button>
        ))}
      </div>
    </div>
  );
}
