import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import WindowControls from "./WindowControls";

const mocks = vi.hoisted(() => ({
  isWindows: true,
  minimize: vi.fn(),
  toggleMaximize: vi.fn(),
  close: vi.fn(),
  isMaximized: vi.fn(),
  onResized: vi.fn(),
  stop: vi.fn(),
}));
vi.mock("@renderer/api/platform", () => ({
  platform: {
    get isWindows() {
      return mocks.isWindows;
    },
  },
}));
vi.mock("@renderer/api/window", () => ({ desktopWindow: mocks }));
beforeEach(() => {
  mocks.isWindows = true;
  mocks.minimize.mockReset().mockResolvedValue(undefined);
  mocks.toggleMaximize.mockReset().mockResolvedValue(undefined);
  mocks.close.mockReset().mockResolvedValue(undefined);
  mocks.isMaximized.mockReset().mockResolvedValue(false);
  mocks.onResized.mockReset().mockResolvedValue(mocks.stop);
  mocks.stop.mockReset();
});
afterEach(cleanup);

it("uses native window actions and cleans up its resize listener", async () => {
  const view = render(<WindowControls />);
  await waitFor(() => expect(mocks.onResized).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Minimize window" }));
  expect(mocks.minimize).toHaveBeenCalledOnce();
  mocks.isMaximized.mockResolvedValue(true);
  fireEvent.click(screen.getByRole("button", { name: "Maximize window" }));
  await screen.findByRole("button", { name: "Restore window" });
  expect(mocks.toggleMaximize).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Close window" }));
  expect(mocks.close).toHaveBeenCalledOnce();
  view.unmount();
  expect(mocks.stop).toHaveBeenCalledOnce();
});

it("leaves macOS traffic lights to the native window", () => {
  mocks.isWindows = false;
  render(<WindowControls />);
  expect(screen.queryByLabelText("Window controls")).toBeNull();
  expect(mocks.onResized).not.toHaveBeenCalled();
});

it("reports a failed caption action instead of silently ignoring it", async () => {
  mocks.minimize.mockRejectedValue(new Error("Window unavailable"));
  render(<WindowControls />);
  fireEvent.click(screen.getByRole("button", { name: "Minimize window" }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Window unavailable",
  );
});
