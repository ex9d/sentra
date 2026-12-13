import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
const native = vi.hoisted(() => ({ command: vi.fn() }));
vi.mock("./api", () => ({ macroCommand: native.command }));
import PolicyInspector from "./PolicyInspector";

beforeEach(() => native.command.mockReset());
afterEach(cleanup);
test("invalid observation JSON cannot invoke a native policy request", async () => {
  render(<PolicyInspector />);
  fireEvent.change(screen.getByLabelText("Captured observation batch"), {
    target: { value: "invalid json" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Inspect decisions" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "valid observation JSON",
  );
  expect(native.command).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Captured observation batch"), {
    target: { value: '{"frames":[]}' },
  });
  expect(screen.queryByRole("alert")).toBeNull();
});
test("evaluates supplied frames and labels the resulting trace as analysis", async () => {
  native.command.mockResolvedValue({
    decisions: [{ kind: "wait", reason: "missingObservation" }],
    dispatchesInput: false,
    formula: "sentra-configurable-v1",
  });
  render(<PolicyInspector />);
  const policy = { frames: [{ nowMs: 10, elapsedMs: 0, observation: null }] };
  fireEvent.change(screen.getByLabelText("Captured observation batch"), {
    target: { value: JSON.stringify(policy) },
  });
  fireEvent.click(screen.getByRole("button", { name: "Inspect decisions" }));
  await waitFor(() =>
    expect(native.command).toHaveBeenCalledWith({
      action: "inspectPolicy",
      policy,
    }),
  );
  expect(await screen.findByText(/Analysis only/)).toBeTruthy();
  expect(screen.getByText(/missingObservation/)).toBeTruthy();
});

test("editing observations prevents an older decision trace from replacing them", async () => {
  let finish!: (value: unknown) => void;
  native.command.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<PolicyInspector />);
  fireEvent.change(screen.getByLabelText("Captured observation batch"), {
    target: { value: '{"frames":[{"nowMs":1}]}' },
  });
  fireEvent.click(screen.getByRole("button", { name: "Inspect decisions" }));
  fireEvent.change(screen.getByLabelText("Captured observation batch"), {
    target: { value: '{"frames":[{"nowMs":2}]}' },
  });
  await act(async () => {
    finish({
      decisions: [{ kind: "wait", reason: "old-frame" }],
      dispatchesInput: false,
      formula: "old",
    });
  });
  expect(screen.queryByText(/old-frame/)).toBeNull();
  expect(screen.queryByText(/Decision trace/)).toBeNull();
});
