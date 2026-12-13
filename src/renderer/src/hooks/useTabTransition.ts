import { useCallback } from "react";
import { flushSync } from "react-dom";
import { useActiveTab, useSetActiveTab } from "../stores/useUIStore";
import { useMotionSpeed } from "../stores/useViewPreferencesStore";
import { TabId } from "../types";
type TransitionRoot =
  | Document
  | (HTMLElement & {
      startViewTransition?: Document["startViewTransition"];
    });
const isViewTransitionCapable = (
  el: HTMLElement,
): el is HTMLElement & {
  startViewTransition?: Document["startViewTransition"];
} => "startViewTransition" in el;
const prefersReducedMotion = () => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function")
    return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
};
const getTransitionRoot = (): TransitionRoot | null => {
  if (typeof document === "undefined") return null;
  const scopedSurface = document.querySelector<HTMLElement>(
    ".tab-transition-surface",
  );
  if (scopedSurface && isViewTransitionCapable(scopedSurface)) {
    return scopedSurface;
  }
  return document;
};
const getStartTransition = () => {
  const root = getTransitionRoot();
  const scopedStart = root ? (root as any).startViewTransition : undefined;
  if (typeof scopedStart === "function") {
    return scopedStart.bind(root);
  }
  const docStart =
    typeof document !== "undefined"
      ? (document as any).startViewTransition
      : undefined;
  if (typeof docStart === "function") {
    return docStart.bind(document);
  }
  return null;
};
export const useTabTransition = () => {
  const activeTab = useActiveTab();
  const setActiveTab = useSetActiveTab();
  const motionSpeed = useMotionSpeed();
  return useCallback(
    (nextTab: TabId) => {
      if (nextTab === activeTab) return;
      const applyTabChange = () => {
        flushSync(() => {
          setActiveTab(nextTab);
        });
      };
      if (motionSpeed === "none" || prefersReducedMotion()) {
        applyTabChange();
        return;
      }
      const startTransition = getStartTransition();
      if (typeof startTransition !== "function") {
        applyTabChange();
        return;
      }
      try {
        document.documentElement.style.setProperty(
          "--tab-transition-duration",
          motionSpeed === "fast"
            ? "100ms"
            : motionSpeed === "slow"
              ? "400ms"
              : "200ms",
        );
        startTransition(() => {
          applyTabChange();
        });
      } catch {
        applyTabChange();
      }
    },
    [activeTab, setActiveTab, motionSpeed],
  );
};
