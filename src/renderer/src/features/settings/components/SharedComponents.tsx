import React from "react";
import CustomCheckbox from "../../../components/UI/buttons/CustomCheckbox";
import { cn } from "../../../lib/utils";
export const Section: React.FC<{
  title: string;
  description?: string;
  children: React.ReactNode;
}> = ({ title, description, children }) => (
  <div className="space-y-4">
    <div>
      <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-1">
        {title}
      </h3>
      {description && (
        <p className="text-sm text-[var(--color-text-secondary)]">
          {description}
        </p>
      )}
    </div>
    <div className="space-y-4">{children}</div>
  </div>
);
export const SettingsCard: React.FC<{
  title: string;
  description?: string;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, description, icon, actions, children }) => (
  <div className="p-4 bg-[var(--color-surface-strong)] rounded-[var(--radius-xl)] border border-[var(--color-border)]/50 hover:border-[var(--color-border-strong)]/50 transition-colors space-y-3 [--card-radius:var(--radius-xl)] [--card-gap:0.5rem] [--control-radius:calc(var(--card-radius)_-_var(--card-gap))]">
    <div className="flex items-start justify-between gap-3">
      <div className="flex items-start gap-3">
        {icon && (
          <div className="p-2 rounded-lg bg-[var(--accent-color)]/10 text-[var(--accent-color-text)]">
            {icon}
          </div>
        )}
        <div>
          <h4 className="text-sm font-medium text-[var(--color-text-primary)]">
            {title}
          </h4>
          {description && (
            <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
              {description}
            </p>
          )}
        </div>
      </div>
      {actions}
    </div>
    <div className="space-y-3">{children}</div>
  </div>
);
export const ToggleRow: React.FC<{
  title: string;
  description: React.ReactNode;
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  icon?: React.ReactNode;
  hint?: React.ReactNode;
}> = ({ title, description, checked, onChange, disabled, icon, hint }) => (
  <div className="flex items-start gap-3 p-4 bg-[var(--color-surface-muted)] rounded-[var(--control-radius)] border border-[var(--color-border)]/50 hover:border-[var(--color-border-strong)]/50 transition-colors">
    <div className="mt-1">
      <CustomCheckbox
        checked={checked}
        onChange={onChange}
        disabled={disabled}
      />
    </div>
    <div className="space-y-1">
      <div className="flex items-center gap-2 text-sm font-medium text-[var(--color-text-secondary)]">
        {icon}
        <span>{title}</span>
      </div>
      <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
        {description}
      </p>
      {hint}
    </div>
  </div>
);
export function SectionHeading({ label }: { label: string }) {
  return (
    <h3 className="col-span-full mt-3 flex items-center gap-3 text-sm font-semibold text-[var(--color-text-primary)] first:mt-0">
      {label}
      <span
        aria-hidden="true"
        className="h-px flex-1 bg-[var(--color-border)]"
      />
    </h3>
  );
}
export interface BentoCardProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  children?: React.ReactNode;
  colSpan?: 1 | 2;
  className?: string;
  disabled?: boolean;
  accent?: "default" | "warning" | "danger";
}
export function BentoCard({
  icon,
  title,
  description,
  action,
  children,
  colSpan = 1,
  className,
  disabled,
  accent = "default",
}: BentoCardProps) {
  const content = React.Children.toArray(children);
  const borderCls =
    accent === "danger"
      ? "border-red-500/25"
      : accent === "warning"
        ? "border-amber-500/25"
        : "border-[var(--color-border)]";
  const iconCls =
    accent === "danger"
      ? "bg-red-500/10 text-red-400"
      : accent === "warning"
        ? "bg-amber-500/10 text-amber-400"
        : "bg-[var(--color-surface-muted)] text-[var(--color-text-secondary)]";
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-[var(--radius-xl)] border bg-[var(--color-surface-strong)] p-4 focus-within:border-[var(--color-border-strong)]",
        borderCls,
        colSpan === 2 ? "col-span-full" : "col-span-1",
        disabled && "opacity-50 pointer-events-none",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-[min(100%,16rem)] flex-1 items-start gap-3">
          <div
            aria-hidden="true"
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-[var(--radius-lg)]",
              iconCls,
            )}
          >
            {icon}
          </div>
          <div className="min-w-0 pt-0.5">
            <h4 className="text-sm font-semibold text-[var(--color-text-primary)]">
              {title}
            </h4>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--color-text-secondary)]">
              {description}
            </p>
          </div>
        </div>
        {action}
      </div>

      {content.length > 0 && (
        <div className="mt-auto border-t border-[var(--color-border)] pt-3">
          {content}
        </div>
      )}
    </div>
  );
}
export function BentoToggle({
  checked,
  onChange,
  disabled,
  label,
  ariaLabel,
}: {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  label?: string;
  ariaLabel?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      {label && (
        <span className="text-xs text-[var(--color-text-secondary)]">
          {label}
        </span>
      )}
      <button
        type="button"
        onClick={onChange}
        disabled={disabled}
        aria-checked={checked}
        aria-label={ariaLabel || label || "Toggle setting"}
        role="switch"
        className={cn(
          "relative h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50",
          checked
            ? "bg-[var(--accent-color)] border-[var(--accent-color)]"
            : "bg-[var(--color-surface-hover)] border-[var(--color-border)]",
        )}
      >
        <div
          className={cn(
            "absolute left-0.5 top-0.5 h-[18px] w-[18px] rounded-full bg-white shadow-sm transition-transform",
            checked ? "translate-x-5" : "translate-x-0",
          )}
        />
      </button>
    </div>
  );
}
