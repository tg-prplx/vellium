import type { ReactNode } from "react";

/** One labelled 0..1 (or -1..1) value. Signed values grow from the centre line. */
export function StateBar({ label, value, min = 0, max = 1, marker, trailing, tone = "accent" }: {
  label: ReactNode;
  value: number;
  min?: number;
  max?: number;
  /** Resting/baseline value, drawn as a tick. */
  marker?: number;
  trailing?: ReactNode;
  tone?: "accent" | "danger" | "muted";
}) {
  const span = max - min || 1;
  const toPct = (v: number) => Math.max(0, Math.min(100, ((v - min) / span) * 100));
  const signed = min < 0;
  const zero = toPct(0);
  const at = toPct(value);
  const left = signed ? Math.min(zero, at) : 0;
  const width = signed ? Math.abs(at - zero) : at;
  const fill = tone === "danger" ? "bg-danger" : tone === "muted" ? "bg-text-tertiary" : "bg-accent";
  return (
    <div className="ce-state-bar flex items-center gap-2 text-[11px]">
      <span className="w-24 shrink-0 truncate text-text-secondary">{label}</span>
      <div className="relative h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-bg-tertiary" role="meter" aria-valuemin={min} aria-valuemax={max} aria-valuenow={Number(value.toFixed(2))}>
        {signed && <span className="absolute inset-y-0 w-px bg-border" style={{ left: `${zero}%` }} />}
        <span className={`absolute inset-y-0 rounded-full ${fill}`} style={{ left: `${left}%`, width: `${width}%` }} />
        {marker !== undefined && <span className="absolute -top-0.5 h-2.5 w-0.5 rounded bg-text-primary/60" style={{ left: `${toPct(marker)}%` }} />}
      </div>
      {trailing}
    </div>
  );
}
