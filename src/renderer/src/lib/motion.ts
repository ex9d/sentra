import {
  type MotionSpeed,
  useViewPreferencesStore,
} from "../stores/useViewPreferencesStore";

/**
 * Multiplier applied to animation durations so the "Animation Speed" setting
 * affects JS-driven (framer-motion) animations, not just CSS keyframes.
 */
export const MOTION_SCALE: Record<MotionSpeed, number> = {
  none: 0,
  fast: 0.6,
  default: 1,
  slow: 1.5,
};

const scaleDuration = (base: number, scale: number) =>
  Math.round(base * scale * 1000) / 1000;

/** Non-reactive read for event handlers and non-component code. */
export function motionDuration(base: number): number {
  const speed = useViewPreferencesStore.getState().motionSpeed;
  return scaleDuration(base, MOTION_SCALE[speed] ?? 1);
}

/** Reactive scale for components that should re-time when the setting changes. */
export function useMotionScale(): number {
  return useViewPreferencesStore(
    (state) => MOTION_SCALE[state.motionSpeed] ?? 1,
  );
}

/** Reactive duration helper: `const d = useMotionDuration(); d(0.3)`. */
export function useMotionDuration(): (base: number) => number {
  const scale = useMotionScale();
  return (base: number) => scaleDuration(base, scale);
}
