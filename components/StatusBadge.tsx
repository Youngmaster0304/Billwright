import clsx from "clsx";

const STYLES: Record<string, string> = {
  uploaded: "bg-surface text-muted border-line",
  extracted: "bg-warnSoft text-warn border-warn/20",
  verified: "bg-accentSoft text-accent border-accent/20",
  active: "bg-successSoft text-success border-success/20",
  failed: "bg-dangerSoft text-danger border-danger/20",
  draft: "bg-surface text-muted border-line",
  open: "bg-warnSoft text-warn border-warn/20",
  paid: "bg-successSoft text-success border-success/20",
  simulated: "bg-accentSoft text-accent border-accent/20",
  accepted: "bg-successSoft text-success border-success/20",
  rejected: "bg-surface text-muted border-line",
  running: "bg-accentSoft text-accent border-accent/20",
  queued: "bg-surface text-muted border-line",
  done: "bg-successSoft text-success border-success/20",
  passed: "bg-successSoft text-success border-success/20",
  blocked: "bg-dangerSoft text-danger border-danger/20",
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize",
        STYLES[status] ?? "bg-surface text-muted border-line",
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" aria-hidden />
      {label ?? status}
    </span>
  );
}
