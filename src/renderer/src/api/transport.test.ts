import { Buffer } from "buffer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { nativeFetch } from "./transport";
const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("./native", () => ({ invokeNative: mocks.invoke }));
afterEach(() => vi.unstubAllGlobals());
const imageBytes = Uint8Array.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 255, 128,
]);
beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.invoke.mockResolvedValue({
    status: 200,
    statusText: "OK",
    headers: { "content-type": "image/png" },
    body: Buffer.from(imageBytes).toString("base64"),
  });
});
it("requests binary transport and preserves non-UTF8 avatar texture bytes", async () => {
  const response = await nativeFetch("https://t0.rbxcdn.com/fixture.png");
  expect(mocks.invoke).toHaveBeenCalledWith("roblox_http", {
    request: expect.objectContaining({ binary: true }),
  });
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(imageBytes);
});
it("keeps the texture MIME type when creating a blob", async () => {
  const response = await nativeFetch("https://t0.rbxcdn.com/fixture.png");
  const blob = await response.blob();
  expect(blob.type).toBe("image/png");
  expect(blob.size).toBe(imageBytes.length);
});
it("still decodes JSON and text through the binary transport", async () => {
  const text = JSON.stringify({ displayName: "Avatar Żółty" });
  mocks.invoke.mockImplementation(async (_command, { request }) => ({
    status: 200,
    statusText: "OK",
    headers: { "content-type": "application/json" },
    body: request.binary ? Buffer.from(text).toString("base64") : text,
  }));
  expect(
    await (await nativeFetch("https://t0.rbxcdn.com/manifest")).json(),
  ).toEqual({
    displayName: "Avatar Żółty",
  });
});
it("retains HEAD semantics when passed a Request", async () => {
  await nativeFetch(
    new Request("https://t0.rbxcdn.com/fixture.png", { method: "HEAD" }),
  );
  expect(mocks.invoke).toHaveBeenCalledWith("roblox_http", {
    request: expect.objectContaining({ method: "HEAD" }),
  });
});
it("does not make a request when its Request signal is already aborted", async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(
    nativeFetch(
      new Request("https://t0.rbxcdn.com/fixture.png", {
        signal: controller.signal,
      }),
    ),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(mocks.invoke).not.toHaveBeenCalled();
});
it("extracts session references before browser Request can remove forbidden headers", async () => {
  const OriginalRequest = Request;
  vi.stubGlobal(
    "Request",
    class extends OriginalRequest {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        super(input, init);
        this.headers.delete("cookie");
        this.headers.delete("user-agent");
      }
    },
  );
  await nativeFetch("https://accountsettings.roblox.com/v1/privacy", {
    method: "POST",
    headers: {
      Cookie: ".ROBLOSECURITY=sentra-account:fixture",
      "User-Agent": "ignored",
    },
    body: "{}",
  });
  expect(mocks.invoke).toHaveBeenCalledWith("roblox_http", {
    request: expect.objectContaining({
      credential: "sentra-account:fixture",
      csrf: true,
      body: "{}",
      headers: { "content-type": "text/plain;charset=UTF-8" },
    }),
  });
});
it("does not request CSRF negotiation for reads or anonymous mutations", async () => {
  await nativeFetch("https://www.roblox.com/my/settings/json", {
    headers: { cookie: ".ROBLOSECURITY=sentra-account:fixture" },
  });
  await nativeFetch("https://users.roblox.com/v1/usernames/users", {
    method: "POST",
    body: "{}",
  });
  for (const [, { request }] of mocks.invoke.mock.calls)
    expect(request.csrf).toBe(false);
});
