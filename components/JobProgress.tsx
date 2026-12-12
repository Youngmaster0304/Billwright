"use client";

import { useEffect, useRef, useState } from "react";

type Job = { id: string; kind: string; status: string; error: string | null };

/**
 * Polls a background job. Extraction and simulation run in-process; the UI never
 * blocks a request on a clock advance.
 */
export function JobProgress({
  jobId,
  onFinished,
  label,
}: {
  jobId: string;
  onFinished?: (job: Job) => void;
  label: string;
}) {
  const [job, setJob] = useState<Job | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const finished = useRef(false);

  useEffect(() => {
    finished.current = false;
    setElapsed(0);
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    const poll = setInterval(async () => {
      try {
        const res = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as Job;
        setJob(data);
        if ((data.status === "done" || data.status === "failed") && !finished.current) {
          finished.current = true;
          clearInterval(poll);
          clearInterval(timer);
          onFinished?.(data);
        }
      } catch {
        // transient; keep polling
      }
    }, 2000);
    return () => {
      clearInterval(poll);
      clearInterval(timer);
    };
  }, [jobId, onFinished]);

  const status = job?.status ?? "queued";
  return (
    <div className="rounded-md border border-line bg-panel px-3 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={
            status === "failed"
              ? "h-2 w-2 rounded-full bg-danger"
              : status === "done"
                ? "h-2 w-2 rounded-full bg-success"
                : "h-2 w-2 animate-pulse rounded-full bg-accent"
          }
          aria-hidden
        />
        <span className="font-medium">{label}</span>
        <span className="text-muted">
          {status}
          {elapsed ? ` · ${elapsed}s` : ""}
        </span>
      </div>
      {status === "running" ? (
        <p className="mt-1 text-xs text-muted">
          Stripe test clocks advance asynchronously. A full simulation usually takes 3–8 minutes; this page keeps polling.
        </p>
      ) : null}
      {job?.error ? (
        <p className="mt-1 whitespace-pre-wrap text-xs text-danger" role="alert">
          {job.error}
        </p>
      ) : null}
    </div>
  );
}
