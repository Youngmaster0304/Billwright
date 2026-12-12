"use client";

import { use } from "react";
import { useCallback, useEffect, useState } from "react";
import { PdfViewer } from "@/components/PdfViewer";
import { TermsEditor } from "@/components/TermsEditor";
import { DiffTable } from "@/components/DiffTable";
import { JobProgress } from "@/components/JobProgress";
import { StatusBadge } from "@/components/StatusBadge";
import { formatCents, formatDate } from "@/lib/format";
import type { Terms } from "@/lib/extract/schema";

type Clause = { id: string; label: string; page: number; text: string };
type InvoiceLine = { id: string; lineKey: string; description: string; amountCents: number; clauseLabel: string | null };
type Invoice = {
  id: string;
  stripeInvoiceId: string;
  status: string;
  totalCents: number;
  hostedUrl: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  lines: InvoiceLine[];
};
type Diff = {
  invoiceIndex: number;
  lineKey: string;
  expectedCents: number;
  stripeCents: number;
  clauseLabel: string | null;
  matched: boolean;
};
type Detail = {
  contract: {
    id: string;
    customerName: string;
    status: string;
    portalToken: string;
    stripeCustomerId: string | null;
    scheduleId: string | null;
    testClockId: string | null;
  };
  clauses: Clause[];
  latestPlan: { id: string; version: number; terms: Terms } | null;
  latestSimulation: { id: string; passed: boolean; injectedError: string | null; planVersion: number; diff: Diff[] } | null;
  invoices: Invoice[];
};

const INJECTIONS = [
  { key: null, label: "Run clean simulation" },
  { key: "tier_boundary", label: "Inject: tier boundary" },
  { key: "ramp_month", label: "Inject: ramp month" },
  { key: "credit_scope", label: "Inject: credit scope" },
] as const;

export default function ContractDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeClause, setActiveClause] = useState<string | null>(null);
  const [activeQuote, setActiveQuote] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/contracts/${id}`, { cache: "no-store" });
    const json = (await res.json()) as Detail & { error?: string };
    if (!res.ok) {
      setError(json.error ?? "Could not load contract");
      return;
    }
    setData(json);
    if (json.clauses[0]) setActiveClause((prev) => prev ?? json.clauses[0]!.label);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  function focusClause(label: string) {
    setActiveClause(label);
    const clause = data?.clauses.find((c) => c.label === label);
    if (clause) setActiveQuote(clause.text.slice(0, 400));
  }

  async function saveTerms(terms: Terms) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/contracts/${id}/terms`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ terms }),
      });
      const json = (await res.json()) as { error?: string; detail?: string };
      if (!res.ok) throw new Error(json.detail ?? json.error ?? "Save failed");
      setNotice("Saved as a new plan version. Run the simulation again before activation.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function simulate(injectError: string | null) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/contracts/${id}/simulate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ injectError }),
      });
      const json = (await res.json()) as { jobId?: string; error?: string; detail?: string };
      if (!res.ok) throw new Error(json.detail ?? json.error ?? "Could not start simulation");
      setJobId(json.jobId ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start simulation");
    } finally {
      setBusy(false);
    }
  }

  async function activate() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/contracts/${id}/activate`, { method: "POST" });
      const json = (await res.json()) as { error?: string; detail?: string };
      if (!res.ok) throw new Error(json.detail ?? json.error ?? "Activation blocked");
      setNotice("Billing activated. The buyer portal link below is now the customer-facing view.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Activation blocked");
    } finally {
      setBusy(false);
    }
  }

  async function pay(invoiceId: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/invoices/${invoiceId}/pay`, { method: "POST" });
      const json = (await res.json()) as { hostedUrl?: string; error?: string; detail?: string };
      if (!res.ok) throw new Error(json.detail ?? json.error ?? "Could not open hosted invoice page");
      if (json.hostedUrl) window.open(json.hostedUrl, "_blank", "noopener");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open hosted invoice page");
    } finally {
      setBusy(false);
    }
  }

  if (error && !data) {
    return (
      <p className="rounded-md border border-danger/20 bg-dangerSoft px-3 py-2 text-sm text-danger" role="alert">
        {error}
      </p>
    );
  }
  if (!data) return <p className="text-sm text-muted">Loading contract…</p>;

  const sim = data.latestSimulation;
  const canActivate =
    data.contract.status !== "active" &&
    !!sim &&
    sim.passed &&
    !sim.injectedError &&
    sim.planVersion === data.latestPlan?.version;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{data.contract.customerName}</h1>
          <p className="mt-1 text-xs text-muted">
            Plan v{data.latestPlan?.version ?? "—"} · Stripe customer {data.contract.stripeCustomerId ?? "not provisioned"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge status={data.contract.status} />
          <a className="btn" href={`/portal/${data.contract.portalToken}`} target="_blank" rel="noreferrer">
            Buyer portal
          </a>
        </div>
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

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <section className="panel p-4">
          <PdfViewer contractId={id} clauses={data.clauses} activeLabel={activeClause} quote={activeQuote} />
        </section>
        <section className="panel p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Extracted billing terms</h2>
            {data.latestPlan ? <span className="font-mono text-xs text-muted">v{data.latestPlan.version}</span> : null}
          </div>
          {data.latestPlan ? (
            <TermsEditor terms={data.latestPlan.terms} onFocusClause={focusClause} onSave={saveTerms} saving={busy} error={null} />
          ) : (
            <p className="text-sm text-muted">Extraction is still running, or it failed. Check the job status on the contracts list and re-upload if needed.</p>
          )}
        </section>
      </div>

      <section className="panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Test-clock simulation</h2>
            <p className="mt-0.5 max-w-2xl text-xs text-muted">
              Stripe invoices are compared line by line with the independent calculator. Injection buttons deliberately
              provision wrong Stripe terms — activation stays blocked until a clean run passes on the current plan.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {INJECTIONS.map((inj) => (
              <button
                key={inj.label}
                type="button"
                className={inj.key ? "btn" : "btn btn-primary"}
                disabled={busy || !data.latestPlan}
                onClick={() => void simulate(inj.key)}
              >
                {inj.label}
              </button>
            ))}
            <button type="button" className="btn btn-primary" disabled={busy || !canActivate} onClick={() => void activate()}>
              Activate billing
            </button>
          </div>
        </div>
        {jobId ? (
          <div className="mt-3">
            <JobProgress
              jobId={jobId}
              label="Simulation"
              onFinished={(job) => {
                void load();
                if (job.status === "failed") setError(job.error ?? "Simulation failed");
              }}
            />
          </div>
        ) : null}
        {sim ? (
          <p className="mt-3 text-xs text-muted">
            Latest simulation (plan v{sim.planVersion}
            {sim.injectedError ? `, injected: ${sim.injectedError}` : ""}):{" "}
            <strong className={sim.passed ? "text-success" : "text-danger"}>{sim.passed ? "passed" : "blocked — lines differ"}</strong>
          </p>
        ) : null}
      </section>

      {sim ? <DiffTable diff={sim.diff} invoices={data.invoices} clauses={data.clauses} /> : null}

      {data.invoices.length > 0 ? (
        <section className="panel overflow-hidden">
          <header className="border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold">Stripe invoices</h2>
          </header>
          <div className="divide-y divide-line">
            {data.invoices.map((inv, i) => (
              <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                <div>
                  <span className="font-medium">Invoice {i + 1}</span>{" "}
                  <StatusBadge status={inv.status} /> <span className="text-xs text-muted">{formatDate(inv.periodStart)} – {formatDate(inv.periodEnd)}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="money font-medium">{formatCents(inv.totalCents)}</span>
                  <button type="button" className="btn" disabled={busy} onClick={() => void pay(inv.id)}>
                    {inv.status === "draft" ? "Finalize & pay" : "Open hosted page"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
