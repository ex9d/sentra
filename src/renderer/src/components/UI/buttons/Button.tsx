import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "../../../lib/utils";
const buttonVariants = cva(
  "pressable inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--control-radius)] text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-app-bg)] disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
  {
    variants: {
      variant: {
        default:
          "bg-[var(--accent-color)] text-[var(--accent-color-foreground)] border border-transparent shadow-[var(--shadow-accent-soft),inset_0_1px_0_rgba(255,255,255,0.18)] hover:-translate-y-px hover:brightness-110 hover:shadow-[0_12px_28px_-12px_var(--accent-color-glow),inset_0_1px_0_rgba(255,255,255,0.22)] active:brightness-95",
        destructive:
          "bg-red-500 text-[var(--color-text-primary)] border border-red-500/60 hover:-translate-y-px hover:bg-red-600 hover:shadow-[0_10px_24px_-12px_rgba(239,68,68,0.6)] focus-visible:ring-red-400/50",
        outline:
          "border border-[var(--color-border-strong)] bg-[var(--color-surface-muted)] text-[var(--color-text-primary)] shadow-sm hover:-translate-y-px hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)] hover:shadow-md",
        secondary:
          "bg-[var(--color-surface-hover)] text-[var(--color-text-primary)] border border-[var(--color-border-strong)] shadow-sm hover:-translate-y-px hover:bg-[var(--color-surface-muted)] hover:shadow-md",
        ghost:
          "text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]",
        link: "text-[var(--accent-color-text)] underline-offset-4 hover:underline",
        filter:
          "text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] data-[state=open]:bg-[var(--color-surface-hover)] data-[state=open]:text-[var(--color-text-primary)]",
        filterItem:
          "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] justify-start !font-medium",
        filterItemActive:
          "bg-[var(--accent-color)] text-[var(--accent-color-foreground)] justify-start !font-medium shadow-[var(--shadow-accent-soft),inset_0_1px_0_rgba(255,255,255,0.18)]",
      },
      size: {
        default: "h-10 px-4 py-2.5",
        sm: "h-9 px-3",
        lg: "h-11 px-8",
        icon: "h-10 w-10 p-2.5",
        iconSm: "h-8 w-8 p-1.5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);
export interface ButtonProps
  extends
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}
const mergeRefs = <T,>(
  first: React.Ref<T> | undefined,
  second: React.Ref<T> | undefined,
) => {
  return (node: T | null) => {
    for (const ref of [first, second]) {
      if (!ref) continue;
      if (typeof ref === "function") ref(node);
      else (ref as React.MutableRefObject<T | null>).current = node;
    }
  };
};
const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, children, ...props }, ref) => {
    const classes = cn(buttonVariants({ variant, size, className }));
    // `asChild` renders the single child element with the button styling and
    // props merged in, so links/anchors can be used without losing semantics.
    if (asChild && React.isValidElement(children)) {
      const child = children as React.ReactElement<any>;
      return React.cloneElement(child, {
        ...props,
        ...child.props,
        ref: mergeRefs(ref, child.props.ref as React.Ref<any>),
        className: cn(classes, child.props.className),
      });
    }
    return (
      <button className={classes} ref={ref} {...props}>
        {children}
      </button>
    );
  },
);
Button.displayName = "Button";
export { Button, buttonVariants };
