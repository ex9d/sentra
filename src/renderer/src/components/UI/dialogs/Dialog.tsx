import type { HTMLMotionProps } from "framer-motion";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import * as React from "react";
import { useMotionDuration } from "../../../lib/motion";
import { cn } from "../../../lib/utils";
const modalStack: (() => void)[] = [];
let openDialogs = 0;
let previousBodyOverflow = "";
const registerModal = (onClose: () => void) => {
  modalStack.push(onClose);
  return () => {
    const index = modalStack.indexOf(onClose);
    if (index > -1) {
      modalStack.splice(index, 1);
    }
  };
};
const isTopModal = (onClose: () => void) => {
  return modalStack.length > 0 && modalStack[modalStack.length - 1] === onClose;
};
export { isTopModal, registerModal };
const DialogContext = React.createContext<{
  isOpen: boolean;
  onClose: () => void;
  titleId: string;
  hasTitle: boolean;
  setHasTitle: (hasTitle: boolean) => void;
} | null>(null);
const useDialog = () => {
  const context = React.useContext(DialogContext);
  if (!context) {
    throw new Error("Dialog components must be used within a Dialog");
  }
  return context;
};
interface DialogProps {
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
  overlayClassName?: string;
}
const Dialog: React.FC<DialogProps> = ({
  isOpen,
  onClose: onCloseProp,
  children,
  overlayClassName,
}) => {
  const [isVisible, setIsVisible] = React.useState(false);
  const [hasTitle, setHasTitle] = React.useState(false);
  const titleId = React.useId();
  const motionDuration = useMotionDuration();
  const closeRef = React.useRef(onCloseProp);
  closeRef.current = onCloseProp;
  const onClose = React.useCallback(() => closeRef.current(), []);
  React.useEffect(() => {
    if (isOpen) {
      setIsVisible(true);
      return undefined;
    } else {
      const timer = setTimeout(() => setIsVisible(false), 200);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);
  React.useEffect(() => {
    if (!isOpen) return;
    if (openDialogs++ === 0)
      previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      if (--openDialogs === 0)
        document.body.style.overflow = previousBodyOverflow;
    };
  }, [isOpen]);
  React.useEffect(() => {
    if (isOpen) {
      const unregister = registerModal(onClose);
      return unregister;
    }
    return undefined;
  }, [isOpen, onClose]);
  React.useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen && isTopModal(onClose)) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    if (isOpen) {
      document.addEventListener("keydown", handleEscape);
      return () => document.removeEventListener("keydown", handleEscape);
    }
    return undefined;
  }, [isOpen, onClose]);
  if (!isVisible) return null;
  return (
    <DialogContext.Provider
      value={{ isOpen, onClose, titleId, hasTitle, setHasTitle }}
    >
      <AnimatePresence>
        {isVisible && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: isOpen ? 1 : 0, backdropFilter: "blur(8px)" }}
            exit={{ opacity: 0, backdropFilter: "blur(0px)" }}
            transition={{
              duration: motionDuration(0.25),
              ease: [0.16, 1, 0.3, 1],
            }}
            style={{
              willChange: "opacity, backdrop-filter",
              transform: "translateZ(0)",
            }}
            className={cn(
              "fixed inset-0 z-modal flex items-center justify-center p-4 bg-black/50",
              overlayClassName,
            )}
            onClick={(e) => {
              if (e.target === e.currentTarget) onClose();
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </DialogContext.Provider>
  );
};
type DialogContentProps = HTMLMotionProps<"div"> & {
  // Overrides the return to whatever was focused when the dialog opened.
  restoreFocus?: () => void;
};
const DialogContent = React.forwardRef<HTMLDivElement, DialogContentProps>(
  (
    {
      className,
      children,
      onContextMenu,
      restoreFocus,
      "aria-label": ariaLabel,
      "aria-labelledby": ariaLabelledBy,
      ...props
    },
    ref,
  ) => {
    const { isOpen, onClose, titleId, hasTitle } = useDialog();
    const motionDuration = useMotionDuration();
    const contentRef = React.useRef<HTMLDivElement>(null);
    React.useImperativeHandle(ref, () => contentRef.current!);
    React.useEffect(() => {
      if (!isOpen || !contentRef.current) return;
      const content = contentRef.current;
      const previousFocus =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      const candidates = () =>
        Array.from(
          content.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter(
          (element) =>
            !element.hidden && element.getAttribute("aria-hidden") !== "true",
        );
      const focusFirst = () => (candidates()[0] ?? content).focus();
      if (!content.contains(document.activeElement)) focusFirst();
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Tab" || !isTopModal(onClose)) return;
        const elements = candidates();
        const first = elements[0];
        const last = elements.at(-1);
        if (!first) {
          event.preventDefault();
          content.focus();
        } else if (
          event.shiftKey &&
          (document.activeElement === first ||
            document.activeElement === content)
        ) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      };
      const onFocus = (event: FocusEvent) => {
        if (
          isTopModal(onClose) &&
          event.target instanceof Node &&
          !content.contains(event.target)
        )
          focusFirst();
      };
      document.addEventListener("keydown", onKeyDown);
      document.addEventListener("focusin", onFocus);
      return () => {
        document.removeEventListener("keydown", onKeyDown);
        document.removeEventListener("focusin", onFocus);
        if (restoreFocus) restoreFocus();
        else if (previousFocus?.isConnected) previousFocus.focus();
      };
    }, [isOpen, onClose, restoreFocus]);
    return (
      <motion.div
        ref={contentRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel ?? (hasTitle ? undefined : "Sentra dialog")}
        aria-labelledby={ariaLabelledBy ?? (hasTitle ? titleId : undefined)}
        tabIndex={-1}
        initial={{ opacity: 0, scale: 0.96, y: 16 }}
        animate={{
          opacity: isOpen ? 1 : 0,
          scale: isOpen ? 1 : 0.96,
          y: isOpen ? 0 : 16,
        }}
        exit={{ opacity: 0, scale: 0.96, y: 16 }}
        transition={{
          type: "spring",
          bounce: 0,
          duration: motionDuration(0.35),
        }}
        style={{
          willChange: "transform, opacity",
          transform: "translateZ(0)",
          backfaceVisibility: "hidden",
        }}
        className={cn(
          "w-full max-w-md max-h-[calc(100dvh-2rem)] liquid-glass border border-[var(--color-border-subtle)] rounded-2xl shadow-2xl overflow-y-auto overflow-x-hidden ring-1 ring-white/5 text-[var(--color-text-primary)]",
          className,
        )}
        onContextMenu={(e) => {
          e.stopPropagation();
          onContextMenu?.(e);
        }}
        {...props}
      >
        {children}
      </motion.div>
    );
  },
);
DialogContent.displayName = "DialogContent";
const DialogHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "flex items-center justify-between p-4 border-b border-[var(--color-border)] bg-[var(--color-surface-strong)]",
      className,
    )}
    {...props}
  />
));
DialogHeader.displayName = "DialogHeader";
const DialogTitle = React.forwardRef<
  HTMLHeadingElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, id, ...props }, ref) => {
  const { titleId, setHasTitle } = useDialog();
  React.useEffect(() => {
    setHasTitle(true);
    return () => setHasTitle(false);
  }, [setHasTitle]);
  return (
    <h3
      ref={ref}
      id={id ?? titleId}
      className={cn(
        "text-xl font-semibold text-[var(--color-text-primary)] pl-2",
        className,
      )}
      {...props}
    />
  );
});
DialogTitle.displayName = "DialogTitle";
const DialogClose = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement>
>(({ className, onClick, "aria-label": ariaLabel, ...props }, ref) => {
  const { onClose } = useDialog();
  return (
    <button
      ref={ref}
      aria-label={ariaLabel ?? "Close"}
      onClick={(e) => {
        onClick?.(e);
        onClose();
      }}
      className={cn(
        "pressable p-2.5 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed",
        className,
      )}
      {...props}
    >
      <X size={20} />
    </button>
  );
});
DialogClose.displayName = "DialogClose";
const DialogBody = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("p-6", className)} {...props} />
));
DialogBody.displayName = "DialogBody";
const DialogFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("flex gap-3 mt-8", className)} {...props} />
));
DialogFooter.displayName = "DialogFooter";
export {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
};
