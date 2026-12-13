import { isDesktop } from "@renderer/api/native";
import { desktopWindow } from "@renderer/api/window";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

interface FullscreenState {
  active: boolean;
  pending: boolean;
  error: string | null;
  setActive: (next: boolean) => Promise<void>;
  exitForGate: () => void;
}

const FullscreenContext = createContext<FullscreenState | null>(null);

export const useFullscreen = () => useContext(FullscreenContext);
const available = () => isDesktop() && desktopWindow.isMain();

async function confirmFullscreen(expected: boolean) {
  // The macOS Space animation can outlast the IPC that requests it.
  const deadline = performance.now() + 4000;
  do {
    if ((await desktopWindow.isFullscreen()) === expected) return;
    await new Promise((resolve) => window.setTimeout(resolve, 100));
  } while (performance.now() < deadline);
  throw new Error("The window did not enter the requested fullscreen state.");
}

export default function FullscreenProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [active, setActive] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changing = useRef(false);
  const activeRef = useRef(false);
  const exitAfterEntry = useRef(false);
  const revision = useRef(0);
  const updateActive = useCallback((next: boolean) => {
    activeRef.current = next;
    setActive(next);
  }, []);

  const change = useCallback(
    async function changeFullscreen(next: boolean) {
      if (!available() || changing.current || next === activeRef.current)
        return;
      changing.current = true;
      revision.current += 1;
      setPending(true);
      setError(null);
      try {
        await desktopWindow.setFullscreen(next);
        await confirmFullscreen(next);
        updateActive(next);
      } catch {
        setError(
          next
            ? "Could not enter fullscreen. Try again."
            : "Could not exit fullscreen. Try again.",
        );
      } finally {
        changing.current = false;
        setPending(false);
        if (exitAfterEntry.current) {
          exitAfterEntry.current = false;
          if (activeRef.current) void changeFullscreen(false);
        }
      }
    },
    [updateActive],
  );

  const exitForGate = useCallback(() => {
    // A native transition may still be running when the workspace disappears.
    if (changing.current && !activeRef.current) exitAfterEntry.current = true;
    else void change(false);
  }, [change]);

  useEffect(() => {
    if (!active || pending) return;
    let observing = true;
    let stop: (() => void) | undefined;
    let timer: number | undefined;
    let lastRead = 0;
    function syncNativeExit() {
      const read = ++lastRead;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!observing || changing.current) return;
        const request = revision.current;
        void desktopWindow
          .isFullscreen()
          .then((fullscreen) => {
            if (
              observing &&
              !changing.current &&
              request === revision.current &&
              read === lastRead &&
              !fullscreen
            ) {
              setError(null);
              updateActive(false);
            }
          })
          .catch(() => {});
      }, 180);
    }
    window.addEventListener("resize", syncNativeExit);
    window.addEventListener("focus", syncNativeExit);
    void desktopWindow
      .onResized(syncNativeExit)
      .then((unlisten) => {
        if (observing) stop = unlisten;
        else unlisten();
      })
      .catch(() => {});
    syncNativeExit();
    return () => {
      observing = false;
      window.clearTimeout(timer);
      stop?.();
      window.removeEventListener("resize", syncNativeExit);
      window.removeEventListener("focus", syncNativeExit);
    };
  }, [active, pending, updateActive]);

  return (
    <FullscreenContext.Provider
      value={
        available()
          ? { active, pending, error, setActive: change, exitForGate }
          : null
      }
    >
      {children}
    </FullscreenContext.Provider>
  );
}
