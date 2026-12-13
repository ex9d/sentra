import { expect, it, vi } from "vitest";
import { z } from "zod";
import { callApi } from "./call";
const mocks = vi.hoisted(() => ({ native: vi.fn(), local: vi.fn() }));
vi.mock("./nativeOperations", () => ({
  nativeOperations: { authenticate: mocks.native },
}));
vi.mock("./roblox/operations", () => ({
  operations: {
    authenticate: {
      execute: mocks.local,
      schema: { parse: (value: unknown) => value },
    },
  },
}));
it("native credential handling takes precedence over legacy transformations", async () => {
  mocks.native.mockResolvedValue("sentra-session:opaque");
  expect(await callApi("authenticate", z.string(), "challenge")).toBe(
    "sentra-session:opaque",
  );
  expect(mocks.native).toHaveBeenCalledWith("challenge");
  expect(mocks.local).not.toHaveBeenCalled();
});
it("rejects malformed native responses rather than presenting success", async () => {
  mocks.native.mockResolvedValue({ success: "not-a-boolean" });
  await expect(
    callApi("authenticate", z.object({ success: z.boolean() })),
  ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
