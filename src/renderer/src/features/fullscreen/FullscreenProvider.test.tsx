import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FullscreenGateExit } from "./FullscreenExit";
import FullscreenProvider, { useFullscreen } from "./FullscreenProvider";

const mocks = vi.hoisted(() => ({
  isDesktop: vi.fn(),
  isMain: vi.fn(),
  isFullscreen: vi.fn(),
  setFullscreen: vi.fn(),
  onResized: vi.fn(),
  unlisten: vi.fn(),
}));
vi.mock("@renderer/api/native", () => ({ isDesktop: mocks.isDesktop }));
vi.mock("@renderer/api/window", () => ({ desktopWindow: mocks }));

let fullscreen: boolean;
let resize: () => void;

beforeEach(() => {
  vi.resetAllMocks();
  fullscreen = false;
  mocks.isDesktop.mockReturnValue(true);
  mocks.isMain.mockReturnValue(true);
  mocks.isFullscreen.mockImplementation(async () => fullscreen);
  mocks.setFullscreen.mockImplementation(async (next) => {
    fullscreen = next;
  });
  mocks.onResized.mockImplementation(async (handler) => {
    resize = handler;
    return mocks.unlisten;
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function DisplayControls() {
  const view = useFullscreen();
  return view ? (
    <>
      <p>{view.active ? "Fullscreen" : "Desktop"}</p>
      {view.pending && <p>Switching</p>}
      {view.error && <p role="alert">{view.error}</p>}
      <button onClick={() => void view.setActive(true)}>Enter</button>
      <button onClick={() => void view.setActive(false)}>Exit</button>
    </>
  ) : (
    <p>Unavailable</p>
  );
}

const display = (gated = false) => (
  <FullscreenProvider>
    {gated ? <FullscreenGateExit /> : <DisplayControls />}
  </FullscreenProvider>
);

const mount = () => render(display());

const click = (name: "Enter" | "Exit") =>
  fireEvent.click(screen.getByRole("button", { name }));

const advance = (ms: number) =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

it("starts in desktop mode without adopting an existing OS fullscreen state", () => {
  fullscreen = true;
  mount();
  expect(screen.getByText("Desktop")).toBeTruthy();
  expect(mocks.setFullscreen).not.toHaveBeenCalled();
  expect(mocks.isFullscreen).not.toHaveBeenCalled();
  expect(mocks.onResized).not.toHaveBeenCalled();
});

it.each(["isDesktop", "isMain"] as const)(
  "requires %s for fullscreen",
  (check) => {
    mocks[check].mockReturnValue(false);
    mount();
    expect(screen.getByText("Unavailable")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Enter" })).toBeNull();
    expect(mocks.setFullscreen).not.toHaveBeenCalled();
    expect(mocks.isFullscreen).not.toHaveBeenCalled();
  },
);

it("waits for native readback and ignores duplicate or opposing requests while changing", async () => {
  vi.useFakeTimers();
  mocks.setFullscreen.mockResolvedValue(undefined);
  mount();
  await act(async () => {
    click("Enter");
    click("Enter");
    click("Exit");
  });
  expect(mocks.setFullscreen.mock.calls).toEqual([[true]]);
  expect(screen.getByText("Desktop")).toBeTruthy();
  expect(screen.getByText("Switching")).toBeTruthy();
  fullscreen = true;
  await advance(100);
  expect(screen.getByText("Fullscreen")).toBeTruthy();
  expect(screen.queryByText("Switching")).toBeNull();
  await act(async () => {
    click("Exit");
    click("Exit");
    click("Enter");
  });
  expect(mocks.setFullscreen.mock.calls).toEqual([[true], [false]]);
  expect(screen.getByText("Fullscreen")).toBeTruthy();
  fullscreen = false;
  await advance(100);
  expect(screen.getByText("Desktop")).toBeTruthy();
  expect(mocks.unlisten).toHaveBeenCalledTimes(1);
});

it("shows an error for unconfirmed entry and allows retry and recovery after a rejected exit", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  mocks.setFullscreen.mockResolvedValueOnce(undefined);
  mount();
  await act(async () => void click("Enter"));
  await advance(4000);
  expect(screen.getByText("Desktop")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("Could not enter");
  await act(async () => void click("Enter"));
  expect(screen.getByText("Fullscreen")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  mocks.setFullscreen.mockRejectedValueOnce(new Error("Window is busy"));
  await act(async () => void click("Exit"));
  expect(screen.getByText("Fullscreen")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("Could not exit");
  await act(async () => void click("Exit"));
  expect(screen.getByText("Desktop")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("discards a stale resize readback and returns to desktop on a fresh native exit", async () => {
  vi.useFakeTimers();
  mount();
  await act(async () => void click("Enter"));
  let complete!: (fullscreen: boolean) => void;
  mocks.isFullscreen.mockImplementationOnce(
    () =>
      new Promise<boolean>((resolve) => {
        complete = resolve;
      }),
  );
  act(() => resize());
  await advance(180);
  // A newer event invalidates the in-flight read even before its own read starts.
  await act(async () => {
    fireEvent(window, new Event("focus"));
    complete(false);
  });
  expect(screen.getByText("Fullscreen")).toBeTruthy();
  await advance(180);
  fullscreen = false;
  act(() => resize());
  await advance(180);
  expect(screen.getByText("Desktop")).toBeTruthy();
  expect(mocks.setFullscreen.mock.calls).toEqual([[true]]);
  expect(mocks.unlisten).toHaveBeenCalledTimes(1);
});

it("finishes a native entry in flight by exiting even if the gate clears first", async () => {
  vi.useFakeTimers();
  mocks.setFullscreen.mockResolvedValueOnce(undefined);
  const view = mount();
  await act(async () => void click("Enter"));
  view.rerender(display(true));
  view.rerender(display());
  expect(mocks.setFullscreen.mock.calls).toEqual([[true]]);
  expect(screen.getByText("Desktop")).toBeTruthy();

  fullscreen = true;
  await advance(100);
  expect(mocks.setFullscreen.mock.calls).toEqual([[true], [false]]);
  expect(screen.getByText("Desktop")).toBeTruthy();
  expect(screen.queryByText("Switching")).toBeNull();
});
