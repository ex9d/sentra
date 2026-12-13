import { useLayoutEffect } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import FieldPathPreview, {
  previewGatherGeometry,
  previewPath,
} from "./FieldPathPreview";
import { defaultBssProfile, type BssProfile } from "./types";

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@renderer/api/native", () => ({ invokeNative: native.invoke }));

const automaticRoute = {
  enabled: true,
  hiveSlot: 3,
  beeCount: 35,
  moveMethod: "cannon" as const,
  moveSpeed: 32,
  keyDelayMs: 50,
};

const simulatedRoute = (file: string) => ({
  file,
  stepCount: 3,
  usesCannon: false,
  usesRamp: false,
  estimatedSeconds: 25,
  walkSeconds: 25,
  cannonSeconds: 15,
  points: [
    { x: 0, y: 0, cannon: false },
    { x: 5, y: 0, cannon: false },
  ],
});

afterEach(() => {
  cleanup();
  native.invoke.mockReset();
});

const profile = (changes: Partial<BssProfile> = {}): BssProfile => ({
  ...defaultBssProfile(),
  patternWidth: 2,
  patternLength: 3,
  ...changes,
});

const bounds = (points: ReturnType<typeof previewPath>) => ({
  minX: Math.min(...points.map(({ x }) => x)),
  maxX: Math.max(...points.map(({ x }) => x)),
  minY: Math.min(...points.map(({ y }) => y)),
  maxY: Math.max(...points.map(({ y }) => y)),
});

it("previews the native rectangle's scaled right/forward/left/back closed path", () => {
  const points = previewPath(profile());
  expect(points).toEqual([
    { x: 0, y: 0 },
    { x: 2, y: 0 },
    { x: 2, y: -3 },
    { x: 0, y: -3 },
    { x: 0, y: 0 },
  ]);
  expect(bounds(points)).toEqual({ minX: 0, maxX: 2, minY: -3, maxY: 0 });
});

it.each([1, 2, 3, 4, 20])(
  "closes a %i-row snake within its scaled field bounds",
  (rows) => {
    const points = previewPath(profile({ pattern: "snake", rows }));
    const minY = rows === 1 ? 0 : -3 * (rows - 1);
    expect(points[0]).toEqual({ x: 0, y: 0 });
    expect(points.at(-1)).toEqual(points[0]);
    expect(bounds(points)).toEqual({
      minX: 0,
      maxX: 2,
      minY,
      maxY: 0,
    });
    // Odd rows end on the right and need a closing horizontal leg before
    // returning down the left side; even rows already end on the left.
    const returnPath = points.slice(-rows);
    expect(returnPath[0]).toEqual({ x: 0, y: minY });
    expect(returnPath.every(({ x }) => x === 0)).toBe(true);
  },
);

it.each([
  { rotation: 0, invert: false, keys: [7, 26, 4, 22] },
  { rotation: 90, invert: false, keys: [22, 7, 26, 4] },
  { rotation: 180, invert: false, keys: [4, 22, 7, 26] },
  { rotation: 270, invert: false, keys: [26, 4, 22, 7] },
  { rotation: 0, invert: true, keys: [4, 26, 7, 22] },
  { rotation: 90, invert: true, keys: [26, 7, 22, 4] },
  { rotation: 180, invert: true, keys: [7, 22, 4, 26] },
  { rotation: 270, invert: true, keys: [22, 4, 26, 7] },
])(
  "matches native physical headings at $rotation degrees, mirror=$invert",
  ({ rotation, invert, keys }) => {
    const points = previewPath(
      profile({ patternRotation: rotation, patternInvert: invert }),
    );
    const directions = points.slice(1).map((point, index) => {
      const previous = points[index];
      const dx = point.x - previous.x;
      const dy = point.y - previous.y;
      // Native USB HID usages: D=7, W=26, A=4, S=22. Screen Y increases down.
      return dx > 0 ? 7 : dx < 0 ? 4 : dy < 0 ? 26 : 22;
    });
    const distances = points.slice(1).map((point, index) => {
      const previous = points[index];
      return Math.abs(point.x - previous.x) + Math.abs(point.y - previous.y);
    });
    expect(directions).toEqual(keys);
    expect(distances).toEqual([2, 3, 2, 3]);
    expect(points.at(-1)).toEqual({ x: 0, y: 0 });
  },
);

it.each([NaN, Infinity, -Infinity, undefined, "", null])(
  "keeps path coordinates finite while numeric fields are temporarily %s",
  (value) => {
    const editing = {
      ...profile({ pattern: "snake" }),
      patternWidth: value,
      patternLength: value,
      rows: value,
      patternRotation: value,
    } as unknown as BssProfile;
    const points = previewPath(editing);
    expect(points.length).toBeGreaterThan(1);
    expect(
      points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)),
    ).toBe(true);
    expect(points.at(-1)).toEqual({ x: 0, y: 0 });
    const { container } = render(
      <FieldPathPreview
        profile={editing}
        onChange={vi.fn()}
        disabled={false}
      />,
    );
    for (const element of container.querySelectorAll("svg *")) {
      for (const attribute of element.attributes) {
        expect(attribute.value).not.toMatch(/NaN|Infinity|undefined/);
      }
    }
  },
);

it("uses native defaults when older profiles omit optional pattern controls", () => {
  expect(
    previewPath({
      ...defaultBssProfile(),
      patternWidth: undefined,
      patternLength: undefined,
      patternRotation: undefined,
      patternInvert: undefined,
    }),
  ).toEqual([
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: -1 },
    { x: 0, y: -1 },
    { x: 0, y: 0 },
  ]);
});

it.each([
  ["topLeft", -8, -8],
  ["top", 0, -8],
  ["topRight", 8, -8],
  ["left", -8, 0],
  ["right", 8, 0],
  ["bottomLeft", -8, 8],
  ["bottom", 0, 8],
  ["bottomRight", 8, 8],
] as const)(
  "plots %s from the arrival camera in studs per axis",
  (fieldPosition, x, y) => {
    const { placement, points } = previewGatherGeometry(
      profile({
        pattern: "stationary",
        fieldPosition,
        fieldOffsetStuds: undefined,
      }),
      true,
    );
    expect(placement).toEqual({ x, y, studs: 8 });
    expect(points).toEqual([{ x, y }]);
  },
);

it("rotates and mirrors the calibrated pattern without moving the offset marker", () => {
  const card = profile({
    fieldPosition: "topRight",
    fieldOffsetStuds: 13,
    movement: { speedStudsPerSecond: 24, keyDelayMs: 50, legStuds: 12 },
  });
  const original = previewGatherGeometry(card, true);
  const rotated = previewGatherGeometry(
    { ...card, patternRotation: 90, patternInvert: true },
    true,
  );
  expect(original.points).toEqual([
    { x: 13, y: -13 },
    { x: 37, y: -13 },
    { x: 37, y: -49 },
    { x: 13, y: -49 },
    { x: 13, y: -13 },
  ]);
  expect(rotated.points[1]).toEqual({ x: 13, y: -37 });
  expect(rotated.points.at(-1)).toEqual(original.points[0]);
  expect(rotated.placement).toEqual(original.placement);
  expect(rotated.scale).toBe(original.scale);
});

it.each<Partial<BssProfile>>([
  { fieldPosition: "center" },
  { fieldPosition: undefined },
  { pattern: "script" },
  { fieldOffsetStuds: 0 },
  { fieldOffsetStuds: 17 },
  { fieldOffsetStuds: 1.5 },
  { fieldOffsetStuds: Infinity },
])(
  "keeps the original preview geometry for inactive placement: %o",
  (settings) => {
    const card = profile({
      fieldPosition: "bottomRight",
      ...settings,
    });
    const { placement, points } = previewGatherGeometry(card, true);
    expect(placement).toBeUndefined();
    expect(points).toEqual(previewPath(card));
  },
);

it.each(["rectangle", "snake", "stationary"] as const)(
  "labels the %s out-and-back overlay without writing or fetching a route",
  (pattern) => {
    const onChange = vi.fn();
    render(
      <FieldPathPreview
        profile={profile({
          fieldPosition: "topRight",
          fieldOffsetStuds: 16,
          pattern,
          rows: 2,
        })}
        navigation={automaticRoute}
        onChange={onChange}
        disabled={false}
      />,
    );
    const svg = screen.getByRole("img", {
      name: /with placement offset forward and right/,
    });
    const walk = svg.querySelector("line[stroke-dasharray]")!;
    expect(walk.getAttribute("x1")).toBe("128");
    expect(walk.getAttribute("y1")).toBe("128");
    expect(Number(walk.getAttribute("x2"))).toBeGreaterThan(128);
    expect(Number(walk.getAttribute("y2"))).toBeLessThan(128);
    expect(screen.getByText("Route endpoint")).toBeTruthy();
    expect(screen.getByText("Gather start")).toBeTruthy();
    expect(
      screen.getByText("Dashed: 16 studs per axis out and back."),
    ).toBeTruthy();
    expect(Boolean(screen.queryByText("No pattern movement"))).toBe(
      pattern === "stationary",
    );
    expect(onChange).not.toHaveBeenCalled();
    expect(native.invoke).not.toHaveBeenCalled();
  },
);

it("keeps an extreme snake in bounds and explains an offset too small to draw separately", () => {
  const card = profile({
    fieldPosition: "top",
    fieldOffsetStuds: 1,
    pattern: "snake",
    patternWidth: 10,
    patternLength: 10,
    rows: 20,
    movement: { speedStudsPerSecond: 100, keyDelayMs: 50, legStuds: 200 },
  });
  const { points, scale } = previewGatherGeometry(card, true);
  expect(points).toHaveLength(59);
  for (const { x, y } of points)
    expect(Math.max(Math.abs(x), Math.abs(y)) * scale).toBeLessThan(78.01);
  const { container } = render(
    <FieldPathPreview
      profile={card}
      navigation={automaticRoute}
      onChange={vi.fn()}
      disabled={false}
    />,
  );
  expect(
    screen.getByText(/Route endpoint and Gather start overlap at this scale/),
  ).toBeTruthy();
  expect(screen.getByText("1 stud per axis out and back.")).toBeTruthy();
  expect(container.querySelector("svg line[stroke-dasharray]")).toBeNull();
});

it.each([
  { corner: "top-right", rotation: 0, x: 1, y: -1 },
  { corner: "bottom-right", rotation: 90, x: 1, y: 1 },
  { corner: "bottom-left", rotation: 180, x: -1, y: 1 },
  { corner: "top-left", rotation: 270, x: -1, y: -1 },
])(
  "makes the $corner button update only the existing native orientation fields",
  ({ corner, rotation, x, y }) => {
    const onChange = vi.fn();
    const original = profile({
      patternRotation: 180,
      patternInvert: true,
      patternRepetitions: 3,
      rows: 5,
    });
    const { rerender } = render(
      <FieldPathPreview
        profile={original}
        onChange={onChange}
        disabled={false}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: `Farm toward ${corner}` }),
    );
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      patternRotation: rotation,
      patternInvert: false,
    });
    const changed = { ...original, ...onChange.mock.calls[0][0] };
    const pathBounds = bounds(previewPath(changed));
    expect(Math.sign(pathBounds.minX + pathBounds.maxX)).toBe(x);
    expect(Math.sign(pathBounds.minY + pathBounds.maxY)).toBe(y);
    rerender(
      <FieldPathPreview
        profile={changed}
        onChange={onChange}
        disabled={false}
      />,
    );
    expect(
      screen
        .getByRole("button", { name: `Farm toward ${corner}` })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen
        .getAllByRole("button", { pressed: true })
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual([`Farm toward ${corner}`]);
  },
);

it("rotates by one quarter turn and wraps without changing mirror or dimensions", () => {
  const onChange = vi.fn();
  render(
    <FieldPathPreview
      profile={profile({ patternRotation: 270, patternInvert: true })}
      onChange={onChange}
      disabled={false}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Rotate farming path" }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ patternRotation: 0 });
});

it("keeps a deterministic selected corner for a one-row snake", () => {
  const { rerender } = render(
    <FieldPathPreview
      profile={profile({ pattern: "snake", rows: 1 })}
      onChange={vi.fn()}
      disabled={false}
    />,
  );
  expect(
    screen
      .getByRole("button", { name: /^Farm toward/, pressed: true })
      .getAttribute("aria-label"),
  ).toBe("Farm toward top-right");
  rerender(
    <FieldPathPreview
      profile={profile({ pattern: "snake", rows: 1, patternInvert: true })}
      onChange={vi.fn()}
      disabled={false}
    />,
  );
  expect(
    screen
      .getByRole("button", { name: /^Farm toward/, pressed: true })
      .getAttribute("aria-label"),
  ).toBe("Farm toward top-left");
});

it("mirrors the native local horizontal axis without changing rotation", () => {
  const onChange = vi.fn();
  render(
    <FieldPathPreview
      profile={profile({ patternRotation: 90, patternInvert: true })}
      onChange={onChange}
      disabled={false}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Mirror farming path" }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ patternInvert: false });
});

it.each([
  { pattern: "rectangle" as const, disabled: true },
  { pattern: "stationary" as const, disabled: false },
])(
  "prevents edits for $pattern with disabled=$disabled",
  ({ pattern, disabled }) => {
    const onChange = vi.fn();
    render(
      <FieldPathPreview
        profile={profile({ pattern })}
        onChange={onChange}
        disabled={disabled}
      />,
    );
    for (const button of screen.getAllByRole("button")) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(button);
    }
    expect(onChange).not.toHaveBeenCalled();
  },
);

it("shows only the anchor and explains stationary gathering", () => {
  const stationary = profile({ pattern: "stationary" });
  expect(previewPath(stationary)).toEqual([{ x: 0, y: 0 }]);
  render(
    <FieldPathPreview
      profile={stationary}
      onChange={vi.fn()}
      disabled={false}
    />,
  );
  expect(
    screen.getByRole("img", {
      name: "Stationary gathering at the starting point",
    }),
  ).toBeTruthy();
  expect(screen.getByText("No movement")).toBeTruthy();
  expect(screen.queryByRole("button", { pressed: true })).toBeNull();
});

it("previews Sentra Lua travel paths and Walk vs Cannon timing when automatic travel is enabled", async () => {
  native.invoke.mockResolvedValue({
    file: "paths/fields/pine_tree.lua",
    stepCount: 19,
    usesCannon: true,
    usesRamp: true,
    estimatedSeconds: 11.8,
    walkSeconds: 26.4,
    cannonSeconds: 11.8,
    points: [
      { x: 0, y: 0, cannon: false },
      { x: 5, y: 0, cannon: false },
      { x: 35, y: -42, cannon: true },
    ],
  });
  render(
    <FieldPathPreview
      profile={profile({ field: "Pine Tree" })}
      onChange={vi.fn()}
      disabled={false}
      navigation={{
        enabled: true,
        hiveSlot: 3,
        beeCount: 35,
        moveMethod: "cannon",
        moveSpeed: 32,
        keyDelayMs: 50,
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "To field" }));
  expect(await screen.findByText("paths/fields/pine_tree.lua")).toBeTruthy();
  expect(
    screen.getByText(/~11\.8s · Walk 26\.4s \/ Cannon 11\.8s/),
  ).toBeTruthy();
  expect(native.invoke).toHaveBeenCalledWith("macro_command", {
    action: "routePreview",
    program: {
      kind: "field",
      name: "Pine Tree",
      hiveSlot: 3,
      hiveBees: 35,
      moveMethod: "cannon",
      moveSpeed: 32,
      keyDelayMs: 50,
    },
  });
});

it("uses the walk branch for Pine Tree returns when Fast Pine is off", async () => {
  native.invoke.mockResolvedValue(simulatedRoute("pine-return.lua"));
  const onChange = vi.fn();
  render(
    <FieldPathPreview
      profile={profile({ field: "Pine Tree" })}
      navigation={{ ...automaticRoute, fastPineReturn: false }}
      onChange={onChange}
      disabled={false}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Return" }));
  expect(await screen.findByText("pine-return.lua")).toBeTruthy();
  expect(screen.getByText("Pine Tree walk return")).toBeTruthy();
  expect(native.invoke).toHaveBeenCalledExactlyOnceWith(
    "macro_command",
    expect.objectContaining({
      action: "routePreview",
      program: expect.objectContaining({ kind: "return", moveMethod: "walk" }),
    }),
  );
  expect(onChange).not.toHaveBeenCalled();
});

it.each([
  ["Pine Tree", 25, "Fast Pine return"],
  ["Pine Tree", 24, "Pine Tree walk return"],
  ["Clover", 35, undefined],
] as const)(
  "keeps native Cannon context for %s with %i bees and Fast Pine enabled",
  async (field, beeCount, label) => {
    native.invoke.mockResolvedValue(simulatedRoute("return.lua"));
    render(
      <FieldPathPreview
        profile={profile({ field })}
        navigation={{ ...automaticRoute, beeCount, fastPineReturn: true }}
        onChange={vi.fn()}
        disabled={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Return" }));
    expect(await screen.findByText("return.lua")).toBeTruthy();
    if (label) expect(screen.getByText(label)).toBeTruthy();
    else expect(screen.queryByText("Fast Pine return")).toBeNull();
    expect(native.invoke).toHaveBeenCalledExactlyOnceWith(
      "macro_command",
      expect.objectContaining({
        program: expect.objectContaining({
          kind: "return",
          name: field,
          hiveBees: beeCount,
          moveMethod: "cannon",
        }),
      }),
    );
  },
);

it("previews another hive in both directions and ignores a late preferred-hive response", async () => {
  let completePreferred!: (result: unknown) => void;
  let completeAlternate!: (result: unknown) => void;
  native.invoke
    .mockReturnValueOnce(
      new Promise((resolve) => {
        completePreferred = resolve;
      }),
    )
    .mockReturnValueOnce(
      new Promise((resolve) => {
        completeAlternate = resolve;
      }),
    )
    .mockResolvedValueOnce(simulatedRoute("alternate-return.lua"))
    .mockResolvedValueOnce(simulatedRoute("preferred-return.lua"));
  const onChange = vi.fn();
  render(
    <FieldPathPreview
      profile={profile({ field: "Pine Tree" })}
      navigation={automaticRoute}
      onChange={onChange}
      disabled={false}
    />,
  );
  expect(screen.queryByLabelText("Preview hive slot")).toBeNull();
  expect(native.invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "To field" }));
  const slot = screen.getByLabelText("Preview hive slot");
  expect(slot).toHaveProperty("value", "");
  fireEvent.change(slot, { target: { value: "6" } });
  await act(async () =>
    completePreferred(simulatedRoute("stale-outbound.lua")),
  );
  expect(screen.queryByText("stale-outbound.lua")).toBeNull();
  expect(screen.getByText("Simulating Sentra Lua route…")).toBeTruthy();
  await act(async () =>
    completeAlternate(simulatedRoute("alternate-outbound.lua")),
  );
  expect(screen.getByText("alternate-outbound.lua")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Return" }));
  expect(await screen.findByText("alternate-return.lua")).toBeTruthy();
  expect(slot).toHaveProperty("value", "6");
  fireEvent.change(slot, { target: { value: "" } });
  expect(await screen.findByText("preferred-return.lua")).toBeTruthy();
  expect(
    native.invoke.mock.calls.map(([command, { action, program }]) => [
      command,
      action,
      program.kind,
      program.hiveSlot,
      program.moveMethod,
    ]),
  ).toEqual([
    ["macro_command", "routePreview", "field", 3, "cannon"],
    ["macro_command", "routePreview", "field", 6, "cannon"],
    ["macro_command", "routePreview", "return", 6, "walk"],
    ["macro_command", "routePreview", "return", 3, "walk"],
  ]);
  expect(onChange).not.toHaveBeenCalled();
});

it("never paints a completed trace under the next field's preview heading", async () => {
  native.invoke
    .mockResolvedValueOnce(simulatedRoute("old-field.lua"))
    .mockReturnValueOnce(new Promise(() => {}));
  const traceAtCommit = vi.fn();
  function Harness({ field }: { field: string }) {
    useLayoutEffect(() => {
      traceAtCommit(screen.queryByText("old-field.lua") !== null);
    }, [field]);
    return (
      <FieldPathPreview
        profile={profile({ field })}
        navigation={automaticRoute}
        onChange={vi.fn()}
        disabled={false}
      />
    );
  }
  const { rerender } = render(<Harness field="Clover" />);
  fireEvent.click(screen.getByRole("button", { name: "To field" }));
  expect(await screen.findByText("old-field.lua")).toBeTruthy();
  rerender(<Harness field="Bamboo" />);
  expect(traceAtCommit).toHaveBeenLastCalledWith(false);
  expect(screen.getByText("Simulating Sentra Lua route…")).toBeTruthy();
  expect(native.invoke).toHaveBeenCalledTimes(2);
});

it("falls back to Gather when saved travel changes during a return preview", async () => {
  let resolve!: (value: unknown) => void;
  native.invoke.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const onChange = vi.fn();
  const preview = (enabled: boolean) => (
    <FieldPathPreview
      profile={profile({ automaticNavigation: enabled, field: "Pine Tree" })}
      onChange={onChange}
      disabled={false}
      navigation={{
        enabled,
        hiveSlot: 3,
        beeCount: 35,
        moveMethod: "cannon",
        moveSpeed: 32,
        keyDelayMs: 50,
      }}
    />
  );
  const { rerender } = render(preview(true));
  fireEvent.click(screen.getByRole("button", { name: "Return" }));
  expect(screen.getByText("Sentra route · Return")).toBeTruthy();
  rerender(preview(false));
  await act(async () => {
    resolve({
      file: "old-return.lua",
      points: [{ x: 0, y: 0, cannon: false }],
    });
  });
  expect(screen.getByText("Farming path")).toBeTruthy();
  expect(screen.queryByText("Route preview unavailable")).toBeNull();
  expect(screen.queryByText("old-return.lua")).toBeNull();
  expect(screen.queryByRole("button", { name: "Return" })).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
  expect(native.invoke).toHaveBeenCalledTimes(1);
});
