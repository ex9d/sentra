import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import AddAccountModal from "./AddAccountModal";
const mocks = vi.hoisted(() => ({ login: vi.fn() }));
vi.mock("@renderer/api", () => ({
  api: { openRobloxLoginWindow: mocks.login },
}));
afterEach(cleanup);
it("keeps failed bulk imports visible, skips duplicate lines and retries only failures", async () => {
  const onClose = vi.fn();
  const onAdd = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(undefined);
  render(<AddAccountModal isOpen onClose={onClose} onAdd={onAdd} />);
  fireEvent.click(screen.getByRole("button", { name: "Bulk Import" }));
  fireEvent.change(screen.getByLabelText("Cookies List"), {
    target: { value: "first-secret\nfirst-secret\nsecond-secret" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Import All" }));
  expect(await screen.findByRole("status")).toHaveProperty(
    "textContent",
    expect.stringContaining("1 added, 1 failed, 1 duplicate lines skipped"),
  );
  expect(screen.getByLabelText("Cookies List")).toHaveProperty(
    "value",
    "second-secret",
  );
  expect(screen.getByRole("status").textContent).not.toContain("secret");
  expect(onAdd).toHaveBeenCalledTimes(2);
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Retry remaining" }));
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toContain(
      "1 added, 0 failed",
    ),
  );
  expect(onAdd).toHaveBeenLastCalledWith(
    "second-secret",
    "cookielist",
    expect.objectContaining({ mode: "add" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(onClose).toHaveBeenCalledOnce();
});
it("keeps single-cookie input and explains import errors without closing", async () => {
  const onClose = vi.fn();
  render(
    <AddAccountModal
      isOpen
      onClose={onClose}
      onAdd={vi
        .fn()
        .mockRejectedValue(new Error("Invalid cookie format. detail"))}
    />,
  );
  fireEvent.change(screen.getByLabelText(".ROBLOSECURITY Cookie"), {
    target: { value: "invalid-input" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Import Account" }));
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    expect.stringContaining("Invalid cookie format"),
  );
  expect(screen.getByLabelText(".ROBLOSECURITY Cookie")).toHaveProperty(
    "value",
    "invalid-input",
  );
  expect(onClose).not.toHaveBeenCalled();
});
it("waits for account persistence before closing after browser sign-in", async () => {
  mocks.login.mockResolvedValueOnce("sentra-session:captured");
  let completeSave!: () => void;
  const save = new Promise<void>((resolve) => {
    completeSave = resolve;
  });
  const onAdd = vi.fn().mockReturnValue(save);
  const onClose = vi.fn();
  render(<AddAccountModal isOpen onClose={onClose} onAdd={onAdd} />);
  fireEvent.click(screen.getByRole("button", { name: "Login / Code" }));
  fireEvent.click(screen.getByRole("button", { name: "Open Roblox Login" }));
  await waitFor(() =>
    expect(onAdd).toHaveBeenCalledWith(
      "sentra-session:captured",
      "browser",
      expect.objectContaining({ mode: "add" }),
    ),
  );
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => completeSave());
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
});
it("requires explicit refresh mode and reports updated sign-ins rather than added accounts", async () => {
  const onAdd = vi.fn().mockResolvedValue({
    kind: "updated",
    accountId: "local-id",
    displayName: "Private name",
  });
  render(<AddAccountModal isOpen onClose={vi.fn()} onAdd={onAdd} />);
  fireEvent.change(screen.getByLabelText("Import mode"), {
    target: { value: "refresh" },
  });
  expect(screen.getByRole("heading", { name: "Refresh Sign-in" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Bulk Import" }));
  fireEvent.change(screen.getByLabelText("Cookies List"), {
    target: { value: "replacement-secret" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Refresh All" }));
  expect(await screen.findByRole("status")).toHaveProperty(
    "textContent",
    expect.stringContaining("1 sign-ins updated, 0 failed"),
  );
  expect(onAdd).toHaveBeenCalledWith(
    "replacement-secret",
    "cookielist",
    expect.objectContaining({ mode: "refresh" }),
  );
  expect(screen.getByRole("status").textContent).not.toContain("Private name");
});
it("stops bulk imports after the current account and keeps unprocessed input for retry", async () => {
  let finish!: () => void;
  const onAdd = vi.fn().mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  render(<AddAccountModal isOpen onClose={vi.fn()} onAdd={onAdd} />);
  fireEvent.click(screen.getByRole("button", { name: "Bulk Import" }));
  fireEvent.change(screen.getByLabelText("Cookies List"), {
    target: { value: "first-secret\nremaining-secret" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Import All" }));
  await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Stop import" }));
  await act(async () => finish());
  expect(await screen.findByRole("status")).toHaveProperty(
    "textContent",
    expect.stringContaining("1 added, 0 failed, 1 not checked"),
  );
  expect(screen.getByLabelText("Cookies List")).toHaveProperty(
    "value",
    "remaining-secret",
  );
  expect(onAdd).toHaveBeenCalledOnce();
});
it("ignores a browser sign-in result after the account dialog has been unmounted", async () => {
  let finish!: (cookie: string) => void;
  mocks.login.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  const onAdd = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <AddAccountModal isOpen onClose={onClose} onAdd={onAdd} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Login / Code" }));
  fireEvent.click(screen.getByRole("button", { name: "Open Roblox Login" }));
  view.unmount();
  await act(async () => finish("sentra-session:late-login"));
  expect(onAdd).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});
it("aborts pending imports when an external action closes the dialog", async () => {
  let finish!: () => void;
  const onAdd = vi.fn().mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const onClose = vi.fn();
  const view = render(
    <AddAccountModal isOpen onClose={onClose} onAdd={onAdd} />,
  );
  fireEvent.change(screen.getByLabelText(".ROBLOSECURITY Cookie"), {
    target: { value: "pending-secret" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Import Account" }));
  const signal = onAdd.mock.calls[0][2].signal as AbortSignal;
  view.rerender(
    <AddAccountModal isOpen={false} onClose={onClose} onAdd={onAdd} />,
  );
  expect(signal.aborted).toBe(true);
  await act(async () => finish());
  expect(onClose).not.toHaveBeenCalled();
});
