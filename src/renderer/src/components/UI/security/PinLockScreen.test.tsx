import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { bootstrapFixture } from "@renderer/tests/fixtures";
import PinLockScreen from "./PinLockScreen";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("uses the original six-digit screen and submits exactly once on completion", () => {
  const unlock = vi.fn().mockResolvedValue(undefined);
  render(
    <PinLockScreen
      status={bootstrapFixture("locked").storage}
      busy={false}
      error={null}
      onUnlock={unlock}
    />,
  );
  expect(screen.getByRole("heading", { name: "Enter PIN" })).toBeTruthy();
  for (const [index, digit] of [..."12345"].entries()) {
    fireEvent.change(screen.getByLabelText(`PIN digit ${index + 1}`), {
      target: { value: digit },
    });
  }
  expect(unlock).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("PIN digit 6"), {
    target: { value: "6" },
  });
  expect(unlock).toHaveBeenCalledExactlyOnceWith("123456");
  expect(screen.queryByRole("button", { name: "Unlock" })).toBeNull();
});

it("supports paste and backspace without allowing nonnumeric PINs", () => {
  const unlock = vi.fn().mockResolvedValue(undefined);
  render(<PinLockScreen busy={false} error={null} onUnlock={unlock} />);
  const first = screen.getByLabelText("PIN digit 1") as HTMLInputElement;
  fireEvent.change(first, { target: { value: "x" } });
  expect(first.value).toBe("");
  fireEvent.paste(first, { clipboardData: { getData: () => "123" } });
  fireEvent.keyDown(screen.getByLabelText("PIN digit 4"), { key: "Backspace" });
  expect((screen.getByLabelText("PIN digit 3") as HTMLInputElement).value).toBe(
    "",
  );
  fireEvent.paste(first, { clipboardData: { getData: () => "654321" } });
  expect(unlock).toHaveBeenCalledExactlyOnceWith("654321");
});

it("obeys native lockout and busy state rather than granting renderer access", () => {
  const unlock = vi.fn();
  const status = {
    ...bootstrapFixture("locked").storage,
    lockoutSeconds: 60,
    remainingAttempts: 0,
  };
  const view = render(
    <PinLockScreen
      status={status}
      busy={false}
      error={null}
      onUnlock={unlock}
    />,
  );
  expect(screen.getByRole("heading", { name: "Account Locked" })).toBeTruthy();
  expect(screen.getByText(/Try again in 1:00/)).toBeTruthy();
  expect(
    (screen.getByLabelText("PIN digit 1") as HTMLInputElement).disabled,
  ).toBe(true);
  view.rerender(
    <PinLockScreen
      status={bootstrapFixture("locked").storage}
      busy
      error={null}
      onUnlock={unlock}
    />,
  );
  expect(
    (screen.getByLabelText("PIN digit 1") as HTMLInputElement).disabled,
  ).toBe(true);
  expect(unlock).not.toHaveBeenCalled();
});

it("clears a rejected PIN before allowing another attempt", async () => {
  vi.useFakeTimers();
  const unlock = vi.fn().mockResolvedValue(undefined);
  const view = render(
    <PinLockScreen busy={false} error={null} onUnlock={unlock} />,
  );
  fireEvent.paste(screen.getByLabelText("PIN digit 1"), {
    clipboardData: { getData: () => "123456" },
  });
  view.rerender(
    <PinLockScreen busy={false} error="Incorrect PIN" onUnlock={unlock} />,
  );
  await act(() => vi.advanceTimersByTimeAsync(501));
  expect((screen.getByLabelText("PIN digit 1") as HTMLInputElement).value).toBe(
    "",
  );
  fireEvent.paste(screen.getByLabelText("PIN digit 1"), {
    clipboardData: { getData: () => "654321" },
  });
  expect(unlock).toHaveBeenLastCalledWith("654321");
});
