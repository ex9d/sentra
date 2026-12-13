import type { ReactNode } from "react";
import { Info } from "lucide-react";

export const inputClass =
  "w-full min-w-0 h-8 px-2.5 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] text-xs text-[var(--color-text-primary)] transition-[border-color,background-color,box-shadow] duration-150 hover:border-[var(--color-border-strong)] focus:border-[var(--accent-color-border)] focus:bg-[var(--color-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)] disabled:opacity-50";

export function Help({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <details
      className="relative shrink-0"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          event.currentTarget.open = false;
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary
        aria-label={`About ${label}`}
        title={`About ${label}`}
        onClick={(event) => event.currentTarget.focus()}
        className="grid h-6 w-6 cursor-pointer list-none place-items-center rounded-[var(--control-radius)] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] [&::-webkit-details-marker]:hidden"
      >
        <Info size={14} />
      </summary>
      <div className="absolute right-0 top-7 z-30 w-72 max-w-[calc(100vw-4rem)] rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-xs leading-relaxed text-[var(--color-text-secondary)] shadow-lg animate-panel-in">
        {children}
      </div>
    </details>
  );
}

export function Panel({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const help = description && <Help label={title}>{description}</Help>;
  return (
    <section className="min-w-0 rounded-[var(--content-radius)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3 space-y-3 shadow-[var(--hairline-top)]">
      <div
        className={`flex min-h-6 items-center justify-between gap-2${actions ? " flex-wrap" : ""}`}
      >
        <h3 className="text-xs font-semibold text-[var(--color-text-primary)]">
          {title}
        </h3>
        {actions ? (
          <div className="flex flex-wrap items-center gap-2">
            {help}
            {actions}
          </div>
        ) : (
          help
        )}
      </div>
      {children}
    </section>
  );
}

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--color-text-secondary)]">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Metric({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0 rounded-[var(--control-radius)] border border-[var(--color-border-subtle)] bg-[var(--color-surface-muted)] px-2.5 py-2 shadow-[var(--hairline-top)]">
      <dt className="text-3xs uppercase tracking-wide text-[var(--color-text-muted)]">
        {label}
      </dt>
      <dd className="mt-1 text-sm font-medium tabular-nums text-[var(--color-text-primary)] break-words">
        {value}
      </dd>
    </div>
  );
}
