import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ScriptPatternPreview, {
  scriptPreviewSettings,
  scriptTraceGeometry,
} from "./ScriptPatternPreview";
import { defaultBssProfile, type BssProfile } from "./types";

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@renderer/api/native", () => ({ invokeNative: native.invoke }));

type TracePoint = Parameters<typeof scriptTraceGeometry>[0][number];
const profile = (changes: Partial<BssProfile> = {}): BssProfile => ({
  ...defaultBssProfile(),
  pattern: "script",
  scriptPattern: { name: "Test route", source: "walk(1, 0)" },
  ...changes,
});
const trace: TracePoint[] = [
  { timeMs: 0, x: 10, y: 20, yaw: 0 },
  { timeMs: 300, x: 14, y: 18, yaw: 2 },
  { timeMs: 600, x: 11, y: 15, yaw: 2 },
];
const result = (changes: Record<string, unknown> = {}) => ({
  name: "Test route",
  actions: [],
  durationMs: 600,
  finalYaw: 2,
  metadata: {
    name: "Test route",
    width: 1,
    length: 1,
    repetitions: 1,
    alignment: 0,
    driftCompensation: null,
  },
  warnings: [],
  trace,
  interrupted: false,
  ...changes,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((complete, fail) => {
    resolve = complete;
    reject = fail;
  });
  return { promise, resolve, reject };
}
async function advance(milliseconds = 200) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  native.invoke.mockReset().mockResolvedValue(result());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("maps only native script settings with explicit defaults and calibrated values", () => {
  expect(scriptPreviewSettings(profile())).toEqual({
    speedStudsPerSecond: 32,
    keyDelayMs: 50,
    width: 1,
    length: 1,
    repetitions: 1,
    alignment: 0,
    iteration: 1,
    startYaw: 0,
    highAlignment: false,
    cameraTaps: true,
    interruptAfterMs: 300000,
  });
  expect(
    scriptPreviewSettings(
      profile({
        movement: { speedStudsPerSecond: 28, keyDelayMs: 70, legStuds: 9 },
        patternWidth: 2,
        patternLength: 3,
        patternRepetitions: 4,
        patternRotation: 270,
        patternInvert: true,
        scriptAlignment: 12,
        scriptStartYaw: 6,
        scriptHighAlignment: true,
        scriptCameraTaps: false,
        gatherSeconds: 1200,
      }),
    ),
  ).toEqual({
    speedStudsPerSecond: 28,
    keyDelayMs: 70,
    width: 2,
    length: 3,
    repetitions: 4,
    alignment: 12,
    iteration: 1,
    startYaw: 6,
    highAlignment: true,
    cameraTaps: false,
    interruptAfterMs: 1200000,
  });
});

it("bounds dense finite trace geometry and preserves its first and last points", () => {
  const dense: TracePoint[] = Array.from({ length: 100001 }, (_, index) => ({
    timeMs: index * 6,
    x: Math.sin(index / 100) * 1e9,
    y: Math.cos(index / 100) * 1e9,
    yaw: index % 8,
  }));
  dense[0] = { timeMs: 0, x: 0, y: 0, yaw: 0 };
  const geometry = scriptTraceGeometry(dense);
  expect(geometry.points.length).toBeLessThanOrEqual(1500);
  expect(geometry.points.length).toBeGreaterThan(1);
  expect(geometry.simplified).toBe(true);
  expect(geometry.points[0]).toEqual(dense[0]);
  expect(geometry.points.at(-1)).toEqual(dense.at(-1));
  expect(geometry.svgPoints).not.toMatch(/NaN|Infinity|undefined/);
  const coordinates = geometry.svgPoints
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  expect(coordinates.every(Number.isFinite)).toBe(true);
  expect(coordinates[0]).toBeCloseTo(geometry.origin.x, 3);
  expect(coordinates[1]).toBeCloseTo(geometry.origin.y, 3);
  expect(coordinates.at(-2)).toBeCloseTo(geometry.end.x, 3);
  expect(coordinates.at(-1)).toBeCloseTo(geometry.end.y, 3);
});

it("rejects invalid, excessive, and unbounded native trace values", () => {
  const point = trace[0];
  const invalid: TracePoint[][] = [
    [],
    [{ ...point, x: Number.NaN }],
    [{ ...point, y: Number.POSITIVE_INFINITY }],
    [{ ...point, x: 1e9 + 1 }],
    [{ ...point, y: -1e9 - 1 }],
    [{ ...point, timeMs: -1 }],
    [{ ...point, timeMs: 3660001 }],
    [{ ...point, yaw: -1 }],
    [{ ...point, yaw: 8 }],
    [{ ...point, yaw: 1.5 }],
    [
      { ...point, timeMs: 2 },
      { ...point, timeMs: 1 },
    ],
    Array.from({ length: 100002 }, () => point),
  ];
  for (const values of invalid)
    expect(() => scriptTraceGeometry(values)).toThrow();
});

it("debounces native analysis and renders its path, origin, and warnings without orientation controls", async () => {
  native.invoke.mockResolvedValue(
    result({ warnings: ["Native route drift warning"] }),
  );
  const configured = profile({ patternWidth: 2 });
  const { container } = render(<ScriptPatternPreview profile={configured} />);
  await advance(199);
  expect(native.invoke).not.toHaveBeenCalled();
  await advance(1);
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("macro_command", {
    action: "previewPattern",
    program: {
      source: "walk(1, 0)",
      settings: scriptPreviewSettings(configured),
    },
  });
  expect(
    screen.getByRole("img", { name: "Estimated script path" }),
  ).toBeTruthy();
  const geometry = scriptTraceGeometry(trace);
  expect(
    screen.getByTestId("script-pattern-trace").getAttribute("points"),
  ).toBe(geometry.svgPoints);
  const origin = screen.getByTestId("script-pattern-origin");
  expect(Number(origin.getAttribute("cx"))).toBeCloseTo(geometry.origin.x);
  expect(Number(origin.getAttribute("cy"))).toBeCloseTo(geometry.origin.y);
  expect(screen.getByText("Native route drift warning")).toBeTruthy();
  expect(container.textContent).toMatch(/estimat/i);
  expect(
    screen.queryByRole("button", { name: /rotate|mirror|farm toward/i }),
  ).toBeNull();
});

it("supplies a finite Gather deadline for checkpoint-driven scripts and includes long-period cleanup", async () => {
  const source =
    "SetName('Checkpoint loop') while not Pattern.Interrupt do Sleep(100) end Sleep(100)";
  native.invoke.mockImplementation(async (_command, args) => {
    expect(args.action).toBe("previewPattern");
    expect(args.program.source).toBe(source);
    const deadline = args.program.settings.interruptAfterMs;
    if (deadline !== 1200000)
      throw new Error("A finite Gather deadline is required");
    return result({
      durationMs: deadline + 100,
      trace: [
        { timeMs: 0, x: 0, y: 0, yaw: 0 },
        { timeMs: deadline, x: 0, y: -38400, yaw: 0 },
        { timeMs: deadline + 100, x: 0, y: -38400, yaw: 0 },
      ],
      interrupted: true,
    });
  });
  const configured = profile({
    gatherSeconds: 1200,
    scriptPattern: { name: "Checkpoint loop", source },
  });
  const view = render(<ScriptPatternPreview profile={configured} />);
  await advance();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByTestId("script-pattern-trace")).toBeTruthy();
  expect(screen.getByText("Stop reached · cleanup included")).toBeTruthy();
  expect(screen.getByText(/1200\.1s/)).toBeTruthy();

  native.invoke.mockResolvedValue(result());
  view.rerender(
    <ScriptPatternPreview profile={{ ...configured, gatherSeconds: 60 }} />,
  );
  await advance();
  expect(native.invoke).toHaveBeenLastCalledWith("macro_command", {
    action: "previewPattern",
    program: {
      source,
      settings: expect.objectContaining({ interruptAfterMs: 60000 }),
    },
  });
});

it("restarts the debounce when source or settings change before analysis starts", async () => {
  const first = profile();
  const view = render(<ScriptPatternPreview profile={first} />);
  await advance(150);
  const next = profile({
    scriptPattern: { name: "Changed route", source: "walk(2, 0)" },
    patternWidth: 3,
  });
  view.rerender(<ScriptPatternPreview profile={next} />);
  await advance(199);
  expect(native.invoke).not.toHaveBeenCalled();
  await advance(1);
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith("macro_command", {
    action: "previewPattern",
    program: { source: "walk(2, 0)", settings: scriptPreviewSettings(next) },
  });
});

it("ignores a late response from an older source after the new source preview succeeds", async () => {
  const old = deferred<ReturnType<typeof result>>();
  native.invoke
    .mockImplementationOnce(() => old.promise)
    .mockResolvedValue(result({ warnings: ["Current source preview"] }));
  const view = render(<ScriptPatternPreview profile={profile()} />);
  await advance();
  view.rerender(
    <ScriptPatternPreview
      profile={profile({
        scriptPattern: { name: "New", source: "walk(2, 0)" },
      })}
    />,
  );
  await advance();
  expect(screen.getByText("Current source preview")).toBeTruthy();
  await act(async () =>
    old.resolve(result({ warnings: ["Old source preview"] })),
  );
  expect(screen.queryByText("Old source preview")).toBeNull();
  expect(screen.getByText("Current source preview")).toBeTruthy();
});

it("ignores a late settings error after a newer calibrated preview succeeds", async () => {
  const old = deferred<ReturnType<typeof result>>();
  native.invoke
    .mockImplementationOnce(() => old.promise)
    .mockResolvedValue(result({ warnings: ["Current settings preview"] }));
  const view = render(<ScriptPatternPreview profile={profile()} />);
  await advance();
  view.rerender(
    <ScriptPatternPreview
      profile={profile({ scriptStartYaw: 3, scriptAlignment: 9 })}
    />,
  );
  await advance();
  await act(async () => old.reject(new Error("Old calibration error")));
  expect(screen.queryByText("Old calibration error")).toBeNull();
  expect(screen.getByText("Current settings preview")).toBeTruthy();
});

it("invalidates pending results immediately when an identical profile object is replaced", async () => {
  const old = deferred<ReturnType<typeof result>>();
  native.invoke
    .mockImplementationOnce(() => old.promise)
    .mockResolvedValue(result());
  const first = profile();
  const view = render(<ScriptPatternPreview profile={first} />);
  await advance();
  view.rerender(<ScriptPatternPreview profile={structuredClone(first)} />);
  await act(async () =>
    old.resolve(result({ warnings: ["Previous account preview"] })),
  );
  expect(screen.queryByText("Previous account preview")).toBeNull();
  await advance();
  expect(native.invoke).toHaveBeenCalledTimes(2);
});

it("prevents disabled or cancelled debounce timers from sending native requests", async () => {
  const configured = profile();
  const view = render(<ScriptPatternPreview profile={configured} disabled />);
  await advance(1000);
  expect(native.invoke).not.toHaveBeenCalled();
  expect(
    (
      screen.getByRole("button", {
        name: "Refresh script preview",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  view.rerender(<ScriptPatternPreview profile={configured} />);
  await advance(150);
  view.rerender(<ScriptPatternPreview profile={configured} disabled />);
  await advance(1000);
  expect(native.invoke).not.toHaveBeenCalled();
  view.rerender(<ScriptPatternPreview profile={configured} />);
  await advance();
  expect(native.invoke).toHaveBeenCalledTimes(1);
});

it("shows native validation errors and lets the user refresh a corrected preview", async () => {
  native.invoke
    .mockRejectedValueOnce(new Error("Unsupported script command at line 3"))
    .mockResolvedValue(result());
  render(<ScriptPatternPreview profile={profile()} />);
  await advance();
  expect(screen.getByText("Unsupported script command at line 3")).toBeTruthy();
  expect(screen.queryByTestId("script-pattern-trace")).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Refresh script preview" }),
  );
  await advance();
  expect(native.invoke).toHaveBeenCalledTimes(2);
  expect(
    screen.getByRole("img", { name: "Estimated script path" }),
  ).toBeTruthy();
  expect(screen.queryByText("Unsupported script command at line 3")).toBeNull();
});

it("discards pending preview failures after unmount and cancels future analysis", async () => {
  const pending = deferred<ReturnType<typeof result>>();
  native.invoke.mockReturnValue(pending.promise);
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const view = render(<ScriptPatternPreview profile={profile()} />);
  await advance();
  view.unmount();
  await act(async () => pending.reject(new Error("No longer mounted")));
  await advance(1000);
  expect(native.invoke).toHaveBeenCalledTimes(1);
  expect(error).not.toHaveBeenCalled();
  expect(screen.queryByText("No longer mounted")).toBeNull();
});

it("reports malformed native geometry instead of rendering nonfinite SVG coordinates", async () => {
  native.invoke.mockResolvedValue(
    result({ trace: [{ ...trace[0], x: Number.NaN }] }),
  );
  const { container } = render(<ScriptPatternPreview profile={profile()} />);
  await advance();
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(screen.queryByTestId("script-pattern-trace")).toBeNull();
  for (const element of container.querySelectorAll("svg *"))
    for (const attribute of element.attributes)
      expect(attribute.value).not.toMatch(/NaN|Infinity|undefined/);
});
