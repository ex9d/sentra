import * as React from "react";
import { cn } from "../../../lib/utils";
const Avatar = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full bg-[var(--color-surface-hover)] border border-[var(--color-border)]",
      className,
    )}
    {...props}
  />
));
Avatar.displayName = "Avatar";
const AvatarImage = React.forwardRef<
  HTMLImageElement,
  React.ImgHTMLAttributes<HTMLImageElement>
>(({ className, src, onLoad, ...props }, ref) => {
  const [isLoaded, setIsLoaded] = React.useState(false);
  const internalRef = React.useRef<HTMLImageElement | null>(null);
  const setRefs = (node: HTMLImageElement | null) => {
    internalRef.current = node;
    if (!ref) return;
    if (typeof ref === "function") {
      ref(node);
    } else {
      (ref as React.MutableRefObject<HTMLImageElement | null>).current = node;
    }
  };
  React.useEffect(() => {
    setIsLoaded(false);
  }, [src]);
  React.useEffect(() => {
    if (!src) return;
    const img = internalRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setIsLoaded(true);
    }
  }, [src]);
  if (!src) return null;
  return (
    <img
      loading="lazy"
      decoding="async"
      ref={setRefs}
      src={src}
      onLoad={(event) => {
        setIsLoaded(true);
        onLoad?.(event);
      }}
      className={cn(
        "aspect-square h-full w-full object-cover opacity-0 transition-opacity duration-300 ease-in-out",
        isLoaded && "opacity-100",
        className,
      )}
      {...props}
    />
  );
});
AvatarImage.displayName = "AvatarImage";
const AvatarFallback = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      "flex h-full w-full items-center justify-center rounded-full bg-[var(--color-surface-muted)] text-[var(--color-text-muted)]",
      className,
    )}
    {...props}
  />
));
AvatarFallback.displayName = "AvatarFallback";
export { Avatar, AvatarFallback, AvatarImage };
