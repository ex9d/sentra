import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ModelPanel, { type ModelManifest } from "./ModelPanel";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@renderer/api/native", () => ({ invokeNative: mocks.invoke }));
afterEach(cleanup);
const model: ModelManifest = {
  path: "/models/verified.onnx",
  name: "User trained tokens",
  version: "1",
  sha256: "a".repeat(64),
  inputWidth: 640,
  inputHeight: 640,
  classes: ["token"],
  objectness: false,
  confidence: 0.5,
  nmsThreshold: 0.45,
  license: "User-owned training data",
};

it("keeps loading and detection disabled when ONNX Runtime is unavailable", async () => {
  mocks.invoke
    .mockReset()
    .mockResolvedValue({ available: false, models: [model] });
  render(
    <ModelPanel sessionId="client-one" captureReady reportError={vi.fn()} />,
  );
  await screen.findByText(/ONNX unavailable/);
  fireEvent.change(screen.getByLabelText("Detection model"), {
    target: { value: model.sha256 },
  });
  expect(
    (
      screen.getByRole("button", {
        name: "Verify and load",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(
    (
      screen.getByRole("button", {
        name: "Detect current frame",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(
    mocks.invoke.mock.calls.every(([, args]) => args.action === "modelsStatus"),
  ).toBe(true);
});

it("requires successful native integrity verification before enabling detection", async () => {
  const error = new Error("Model integrity verification failed");
  const reportError = vi.fn();
  mocks.invoke.mockReset().mockImplementation(async (_command, args) => {
    if (args.action === "loadModel") throw error;
    return { available: true, models: [model] };
  });
  render(
    <ModelPanel
      sessionId="client-one"
      captureReady
      reportError={reportError}
    />,
  );
  await screen.findByRole("option", { name: "User trained tokens · 1" });
  fireEvent.change(screen.getByLabelText("Detection model"), {
    target: { value: model.sha256 },
  });
  fireEvent.click(screen.getByRole("button", { name: "Verify and load" }));
  await waitFor(() => expect(reportError).toHaveBeenCalledWith(error));
  expect(
    (
      screen.getByRole("button", {
        name: "Detect current frame",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(screen.queryByText("Loaded after integrity verification")).toBeNull();
});
