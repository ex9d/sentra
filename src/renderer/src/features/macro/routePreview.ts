import { useEffect, useMemo, useState } from "react";
import { macroCommand } from "./api";

export interface NavigationRouteContext {
  enabled: boolean;
  hiveSlot: number;
  beeCount: number;
  moveMethod: "walk" | "cannon";
  moveSpeed: number;
  keyDelayMs: number;
  fastPineReturn?: boolean;
}

interface RoutePreviewResult {
  file: string;
  stepCount: number;
  usesCannon: boolean;
  usesRamp: boolean;
  estimatedSeconds: number;
  walkSeconds: number;
  cannonSeconds: number;
  points: Array<{ x: number; y: number; cannon: boolean }>;
}

type PreviewKind = "field" | "return" | "collect";

export const isPineTreeReturn = (kind: PreviewKind, name: string) =>
  kind === "return" && ["pine tree", "pinetree"].includes(name.toLowerCase());

export function useSentraRoutePreview(
  kind: PreviewKind,
  name: string,
  navigation?: NavigationRouteContext,
) {
  const { enabled, hiveSlot, beeCount, moveSpeed, keyDelayMs, fastPineReturn } =
    navigation ?? {};
  // Mirror native selected_route_context. The compiled route still applies
  // the bee-count gate, just as it does during playback.
  const moveMethod =
    isPineTreeReturn(kind, name) && !fastPineReturn
      ? "walk"
      : navigation?.moveMethod;
  const request = useMemo(
    () =>
      enabled && name.trim()
        ? {
            kind,
            name,
            hiveSlot,
            hiveBees: beeCount,
            moveMethod,
            moveSpeed,
            keyDelayMs,
          }
        : undefined,
    [
      kind,
      name,
      enabled,
      hiveSlot,
      beeCount,
      moveMethod,
      moveSpeed,
      keyDelayMs,
    ],
  );
  const [response, setResponse] = useState<{
    request: NonNullable<typeof request>;
    route: RoutePreviewResult | null;
  }>();

  useEffect(() => {
    if (!request) return;
    let active = true;
    const finish = (route: RoutePreviewResult | null) => {
      if (active) setResponse({ request, route });
    };
    void macroCommand<RoutePreviewResult>({
      action: "routePreview",
      program: request,
    }).then(
      (result) => finish(Array.isArray(result?.points) ? result : null),
      () => finish(null),
    );
    return () => {
      active = false;
    };
  }, [request]);

  // Mask old geometry on the render that changes context, not after paint.
  const settled = response?.request === request;
  return {
    route: settled ? (response?.route ?? null) : null,
    loading: !!request && !settled,
  };
}
