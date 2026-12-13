import { cn } from "@renderer/lib/utils";
import React from "react";
type SpinnerSize = "xs" | "sm" | "md" | "lg" | "xl";
type SpinnerVariant = "default" | "emerald" | "accent" | "white";
interface LoadingSpinnerProps {
  size?: SpinnerSize;
  variant?: SpinnerVariant;
  className?: string;
  label?: string;
}
const sizeStyles: Record<SpinnerSize, string> = {
  xs: "w-4 h-4 border",
  sm: "w-5 h-5 border-2",
  md: "w-6 h-6 border-2",
  lg: "w-8 h-8 border-2",
  xl: "w-12 h-12 border-[3px]",
};
const variantStyles: Record<SpinnerVariant, string> = {
  default: "border-[var(--color-border-strong)] border-t-transparent",
  emerald: "border-emerald-500 border-t-transparent",
  accent:
    "border-[var(--accent-color)] border-t-transparent shadow-[0_0_12px_var(--accent-color-glow)]",
  white: "border-white border-t-transparent",
};
export const LoadingSpinner: React.FC<LoadingSpinnerProps> = ({
  size = "md",
  variant = "default",
  className,
  label,
}) => {
  return (
    <div className={cn("flex flex-col items-center gap-3", className)}>
      <div
        className={cn(
          "rounded-full animate-spin",
          sizeStyles[size],
          variantStyles[variant],
          variant === "accent" && "animate-glow-pulse",
        )}
      />
      {label && (
        <span className="text-sm text-[var(--color-text-muted)]">{label}</span>
      )}
    </div>
  );
};
export const LoadingSpinnerFullPage: React.FC<{
  label?: string;
  variant?: SpinnerVariant;
}> = ({ label = "Loading...", variant = "default" }) => (
  <div className="flex h-full w-full items-center justify-center">
    <LoadingSpinner size="lg" variant={variant} label={label} />
  </div>
);
export const LoadingSpinnerInline: React.FC<{
  size?: SpinnerSize;
  variant?: SpinnerVariant;
  className?: string;
}> = ({ size = "sm", variant = "default", className }) => (
  <div
    className={cn(
      "rounded-full animate-spin",
      sizeStyles[size],
      variantStyles[variant],
      className,
    )}
  />
);
export default LoadingSpinner;
