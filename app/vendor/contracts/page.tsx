"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { StatusBadge } from "@/components/StatusBadge";
import { formatDateTime } from "@/lib/format";

type ContractRow = {
  id: string;
  customerName: string;
  status: string;
  createdAt: string;
  portalToken: string;
  planVersion: number | null;
  simulation: { passed: boolean; injectedError: string | null; planVersion: number; ranAt: string } | null;
};

type FilterTab = "all" | "ready" | "pending" | "failed";

export default function ContractsPage() {
  const router = useRouter();
  const [rows, setRows] = useState<ContractRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterTab>("all");
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    try {
      const res = await fetch("/api/contracts", { cache: "no-store" });
      const data = (await res.json()) as { contracts?: ContractRow[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Could not load contracts");
      setRows(data.contracts ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load contracts");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function upload(file: File) {
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/contracts", { method: "POST", body: form });
      const data = (await res.json()) as { id?: string; error?: string; detail?: string };
      if (!res.ok) throw new Error(data.detail ?? data.error ?? "Upload failed");
      router.push(`/vendor/contracts/${data.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
      setUploading(false);
    }
  }

  const stats = useMemo(() => {
    const total = rows.length;
    const ready = rows.filter((r) => r.status === "verified" || r.status === "active").length;
    const failed = rows.filter((r) => r.simulation?.passed === false || r.status === "failed").length;
    const pending = rows.filter((r) => !r.simulation && r.status !== "verified" && r.status !== "active" && r.status !== "failed").length;
    return { total, ready, failed, pending };
  }, [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === "ready" && r.status !== "verified" && r.status !== "active") return false;
      if (filter === "failed" && r.simulation?.passed !== false && r.status !== "failed") return false;
      if (filter === "pending" && (r.simulation || r.status === "verified" || r.status === "active" || r.status === "failed")) {
        return false;
      }
      if (!q) return true;
      return r.customerName.toLowerCase().includes(q) || r.id.toLowerCase().includes(q);
    });
  }, [rows, filter, query]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Vendor Billing Console</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Upload a signed B2B contract PDF. Billwright extracts terms with verbatim clause quotes, provisions Stripe
            on a test clock, and verifies every invoice line against an independent calculator before activation.
          </p>
        </div>
        <button
          type="button"
          className="btn shrink-0"
          onClick={() => void load(true)}
          disabled={refreshing}
        >
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {/* KPI Summary Strip */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Contract metrics">
        <div className="panel px-4 py-3.5">
          <p className="label">Total Contracts</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-ink">
            {loading ? "—" : stats.total}
          </p>
          <p className="mt-0.5 text-xs text-muted">Ingested agreements</p>
        </div>
        <div className="panel px-4 py-3.5">
          <p className="label">Verified / Active</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-success">
            {loading ? "—" : stats.ready}
          </p>
          <p className="mt-0.5 text-xs text-muted">Passed calculator gate</p>
        </div>
        <div className="panel px-4 py-3.5">
          <p className="label">Needs Simulation</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-warn">
            {loading ? "—" : stats.pending}
          </p>
          <p className="mt-0.5 text-xs text-muted">Awaiting test-clock run</p>
        </div>
        <div className="panel px-4 py-3.5">
          <p className="label">Gate Blocked</p>
          <p className="mt-1.5 text-2xl font-semibold tabular-nums text-danger">
            {loading ? "—" : stats.failed}
          </p>
          <p className="mt-0.5 text-xs text-muted">Line mismatch detected</p>
        </div>
      </section>

      {/* 3-Step Trust Workflow + Upload Dropzone */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div
          className={clsx(
            "panel border-dashed p-6 text-center transition-colors lg:col-span-7",
            dragOver ? "border-accent bg-accentSoft/40" : "hover:border-muted/50",
          )}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files[0];
            if (f) void upload(f);
          }}
        >
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-accentSoft text-accent">
            <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5" aria-hidden="true">
              <path
                d="M12 16V4m0 0-4 4m4-4 4 4M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <p className="mt-3 text-sm font-semibold text-ink">
            {uploading ? "Uploading PDF and starting extraction…" : "Drop a signed contract PDF here"}
          </p>
          <p className="mx-auto mt-1 max-w-md text-xs text-muted">
            PDF up to 10 MB. Try <code className="rounded bg-surface px-1 py-0.5 font-mono">samples/contract-clean.pdf</code> or{" "}
            <code className="rounded bg-surface px-1 py-0.5 font-mono">samples/contract-trap.pdf</code>.
          </p>
          <button
            type="button"
            className="btn btn-primary mt-4"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
          >
            {uploading ? "Uploading…" : "Choose PDF"}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
          />
        </div>

        <aside className="panel flex flex-col justify-between p-5 lg:col-span-5">
          <div>
            <p className="label">Trust Gate Workflow</p>
            <ol className="mt-3 space-y-2.5 text-xs">
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accentSoft font-mono text-[11px] font-semibold text-accent">
                  1
                </span>
                <div>
                  <span className="font-semibold text-ink">Extract with clause quotes</span>
                  <p className="text-muted">LLM extracts terms; verbatim quote validator rejects hallucinations.</p>
                </div>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accentSoft font-mono text-[11px] font-semibold text-accent">
                  2
                </span>
                <div>
                  <span className="font-semibold text-ink">Simulate on Stripe test clock</span>
                  <p className="text-muted">Stripe invoices are compared line by line against pure-code math.</p>
                </div>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-successSoft font-mono text-[11px] font-semibold text-success">
                  3
                </span>
                <div>
                  <span className="font-semibold text-ink">Activate &amp; share buyer portal</span>
                  <p className="text-muted">Activation stays locked until every line matches; buyers can dispute any charge.</p>
                </div>
              </li>
            </ol>
          </div>
        </aside>
      </div>

      {error ? (
        <p className="rounded-md border border-danger/20 bg-dangerSoft px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}

      {/* Contracts Table */}
      <section className="panel overflow-hidden">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-ink">Contracts</h2>
            <div className="flex items-center gap-1 rounded-md bg-surface p-0.5 text-xs">
              {(
                [
                  { key: "all", label: `All (${stats.total})` },
                  { key: "ready", label: `Verified (${stats.ready})` },
                  { key: "pending", label: `Pending (${stats.pending})` },
                  { key: "failed", label: `Blocked (${stats.failed})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setFilter(t.key)}
                  className={clsx(
                    "rounded px-2.5 py-1 font-medium transition-colors",
                    filter === t.key ? "bg-panel text-ink shadow-panel" : "text-muted hover:text-ink",
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <div className="w-full sm:w-64">
            <input
              type="search"
              className="input"
              placeholder="Search customer or ID…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search contracts"
            />
          </div>
        </header>

        {loading ? (
          <div className="space-y-2 p-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 animate-pulse rounded bg-surface" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-sm font-medium text-ink">
              {rows.length === 0 ? "No contracts yet" : "No matching contracts"}
            </p>
            <p className="mt-1 text-xs text-muted">
              {rows.length === 0
                ? "Upload a signed contract PDF above to start extraction."
                : "Try clearing your search or switching filter tabs."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-sm">
              <thead>
                <tr className="border-b border-line bg-surface/50 text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-4 py-2.5 font-medium">Customer</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Plan</th>
                  <th className="px-4 py-2.5 font-medium">Gate Check</th>
                  <th className="px-4 py-2.5 font-medium">Uploaded</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <tr key={c.id} className="border-b border-line/60 transition-colors hover:bg-surface/60">
                    <td className="px-4 py-3">
                      <Link
                        href={`/vendor/contracts/${c.id}`}
                        className="font-medium text-ink hover:text-accent hover:underline"
                      >
                        {c.customerName}
                      </Link>
                      <p className="font-mono text-[11px] text-muted">{c.id.slice(0, 8)}</p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={c.status} />
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-ink">
                      {c.planVersion ? `v${c.planVersion}` : "—"}
                    </td>
                    <td className="px-4 py-3">
                      {c.simulation ? (
                        <StatusBadge
                          status={c.simulation.passed ? "passed" : "blocked"}
                          label={c.simulation.passed ? "Passed" : "Blocked"}
                        />
                      ) : (
                        <span className="text-xs text-muted">Not run</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">{formatDateTime(c.createdAt)}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        {c.portalToken ? (
                          <Link
                            href={`/portal/${c.portalToken}`}
                            className="rounded border border-line px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
                          >
                            Buyer Portal ↗
                          </Link>
                        ) : null}
                        <Link
                          href={`/vendor/contracts/${c.id}`}
                          className="rounded border border-accent/25 bg-accentSoft/60 px-2.5 py-1 text-xs font-medium text-accent transition-colors hover:bg-accentSoft"
                        >
                          Open →
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
