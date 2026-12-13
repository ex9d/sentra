import { expect, it } from "vitest";
import { readMacroFile } from "./api";
import { decodeBgra } from "./CapturePanel";
import { parseActionJson } from "./MacroEditor";

it("preserves recorder timing, distinct key edges, and image conditions", () => {
  const actions = [
    { kind: "keyDown", key: 26, delayMs: 23 },
    { kind: "keyUp", key: 26, delayMs: 250 },
    {
      kind: "ifImage",
      templateId: 17,
      threshold: 0.9,
      skipCount: 2,
      invert: true,
    },
  ];
  expect(parseActionJson(JSON.stringify(actions))).toEqual(actions);
  expect(() => parseActionJson('[{"kind":"keyDown","key":999}]')).toThrow();
  expect(() => parseActionJson('[{"kind":"wait","durationMs":-1}]')).toThrow();
});

it("rejects malformed capture dimensions and truncated BGRA before rendering", () => {
  expect(
    decodeBgra({
      width: 1,
      height: 1,
      bgra: btoa("\x10\x20\x30\xff"),
      timestamp: 1,
    }),
  ).toEqual(new Uint8Array([16, 32, 48, 255]));
  expect(() =>
    decodeBgra({ width: 2, height: 2, bgra: btoa("short"), timestamp: 1 }),
  ).toThrow("incomplete image");
  expect(() =>
    decodeBgra({ width: -1, height: 2, bgra: "", timestamp: 1 }),
  ).toThrow("invalid image dimensions");
});

it("bounds imported files before reading and forwards legacy data for native migration", async () => {
  let read = false;
  await expect(
    readMacroFile({
      size: 33 * 1024 * 1024,
      text: async () => {
        read = true;
        return "{}";
      },
    } as File),
  ).rejects.toThrow("32 MiB");
  expect(read).toBe(false);
  const legacy = {
    id: "old",
    name: "Legacy",
    events: [{ type: "keyboard", action: "keydown", key: "w", timestamp: 25 }],
  };
  await expect(
    readMacroFile({
      size: 100,
      text: async () => JSON.stringify(legacy),
    } as File),
  ).resolves.toEqual(legacy);
});
