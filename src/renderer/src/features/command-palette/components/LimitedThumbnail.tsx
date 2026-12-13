import { cn } from "@renderer/lib/utils";
import { Boxes } from "lucide-react";
import React, { memo, useEffect, useRef, useState } from "react";
import { thumbnailLoader } from "../utils/thumbnailLoader";
const observerCallbacks = new Map<Element, () => void>();
let sharedObserver: IntersectionObserver | null = null;
function getSharedObserver(): IntersectionObserver {
  if (!sharedObserver) {
    sharedObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const callback = observerCallbacks.get(entry.target);
            if (callback) {
              callback();
              observerCallbacks.delete(entry.target);
              sharedObserver?.unobserve(entry.target);
            }
          }
        });
      },
      { rootMargin: "100px", threshold: 0 },
    );
  }
  return sharedObserver;
}
interface LimitedThumbnailProps {
  assetId: number;
  name: string;
  className?: string;
}
export const LimitedThumbnail: React.FC<LimitedThumbnailProps> = memo(
  ({ assetId, name, className }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [imageUrl, setImageUrl] = useState<string | null>(() =>
      thumbnailLoader.getCached(assetId),
    );
    const [hasError, setHasError] = useState(false);
    const [hasTriggered, setHasTriggered] = useState(false);
    useEffect(() => {
      if (imageUrl || hasTriggered || hasError) return;
      const element = containerRef.current;
      if (!element) return;
      if (typeof IntersectionObserver === "undefined") {
        setHasTriggered(true);
        return;
      }
      const observer = getSharedObserver();
      observerCallbacks.set(element, () => {
        setHasTriggered(true);
      });
      observer.observe(element);
      return () => {
        observerCallbacks.delete(element);
        observer.unobserve(element);
      };
    }, [imageUrl, hasTriggered, hasError]);
    useEffect(() => {
      if (!hasTriggered || imageUrl || hasError) return;
      const cleanup = thumbnailLoader.request(assetId, (url) => {
        if (url) {
          setImageUrl(url);
        } else {
          setHasError(true);
        }
      });
      return cleanup;
    }, [assetId, hasTriggered, imageUrl, hasError]);
    if (hasError) {
      return (
        <div
          ref={containerRef}
          className={cn(
            "flex items-center justify-center bg-[var(--color-surface-hover)] text-[var(--color-text-muted)]",
            className,
          )}
        >
          <Boxes size={18} />
        </div>
      );
    }
    if (!imageUrl) {
      return (
        <div
          ref={containerRef}
          className={cn(
            "bg-[var(--color-surface-hover)]",
            hasTriggered && "animate-pulse",
            className,
          )}
        />
      );
    }
    return (
      <img
        loading="lazy"
        decoding="async"
        ref={containerRef as React.RefObject<HTMLImageElement>}
        src={imageUrl}
        alt={name}
        onError={() => setHasError(true)}
        className={cn(
          "object-cover bg-[var(--color-surface-hover)]",
          className,
        )}
      />
    );
  },
);
LimitedThumbnail.displayName = "LimitedThumbnail";
