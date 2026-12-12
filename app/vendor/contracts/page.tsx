"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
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

export default function ContractsPage() {
  const router = useRouter();
  const [rows, setRows] = useState<ContractRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/contracts", { cache: "no-store" });
      const data = (await res.json()) as { contracts?: ContractRow[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Could not load contracts");
      setRows(data.contracts ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load contracts");
    } finally {
      setLoading(false);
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Contracts</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Upload a signed contract PDF. Billwright extracts the billing terms with clause quotes, provisions Stripe
          billing in test mode, then proves every invoice line against an independent calculator before activation.
        </p>
      </div>

      <div
        className={
          dragOver
            ? "panel border-dashed border-accent bg-accentSoft/40 p-8 text-center"
            : "panel border-dashed p-8 text-center"
        }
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
        <p className="text-sm font-medium">{uploading ? "Uploading and starting extraction…" : "Drop a contract PDF here"}</p>
        <p className="mt-1 text-xs text-muted">PDF up to 10 MB. Try the samples in the repo: samples/contract-clean.pdf and samples/contract-trap.pdf.</p>
        <button type="button" className="btn btn-primary mt-4" disabled={uploading} onClick={() => fileRef.current?.click()}>
          Choose PDF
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

      {error ? (
        <p className="rounded-md border border-danger/20 bg-dangerSoft px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}

      <section className="panel overflow-hidden">
        <header className="border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">All contracts</h2>
        </header>
        {loading ? (
          <p className="px-4 py-6 text-sm text-muted">Loading contracts…</p>
        ) : rows.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted">No contracts yet. Upload the first PDF above.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-4 py-2 font-medium">Customer</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Plan</th>
                  <th className="px-4 py-2 font-medium">Simulation</th>
                  <th className="px-4 py-2 font-medium">Uploaded</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} className="border-b border-line/60 hover:bg-surface/60">
                    <td className="px-4 py-2.5 font-medium">{c.customerName}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={c.status} />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">{c.planVersion ? `v${c.planVersion}` : "—"}</td>
                    <td className="px-4 py-2.5">
                      {c.simulation ? (
                        <StatusBadge status={c.simulation.passed ? "passed" : "blocked"} label={c.simulation.passed ? "Passed" : "Failed"} />
                      ) : (
                        <span className="text-xs text-muted">Not run</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted">{formatDateTime(c.createdAt)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <a href={`/vendor/contracts/${c.id}`} className="text-sm font-medium text-accent hover:underline">
                        Open
                      </a>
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
