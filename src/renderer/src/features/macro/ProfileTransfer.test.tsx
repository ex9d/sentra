import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ProfileTransfer from "./ProfileTransfer";
import { serializeBssProfile } from "./api";
import { defaultBssProfile, type BssProfile } from "./types";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@renderer/api/native", () => ({ invokeNative: mocks.invoke }));

beforeEach(() => {
  mocks.invoke.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((complete, fail) => {
    resolve = complete;
    reject = fail;
  });
  return { promise, resolve, reject };
}
const props = () => ({
  profile: defaultBssProfile(),
  accountId: "account-one",
  onImported: vi.fn(),
  onCommitted: vi.fn(),
  onError: vi.fn(),
  onNotice: vi.fn(),
  onWorkingChange: vi.fn(),
});
function selectFile(source: string | Promise<string>) {
  const file = {
    size: 100,
    text: async () => source,
  } as File;
  fireEvent.change(screen.getByLabelText("Import Gather profile file"), {
    target: { files: [file] },
  });
}

it("persists a parsed profile for the selected account before replacing the editor", async () => {
  const callbacks = props();
  const imported = { ...defaultBssProfile(), field: "Clover" };
  const saved = { ...imported, patternWidth: 1, patternLength: 1 };
  const pending = deferred<BssProfile>();
  mocks.invoke.mockReturnValue(pending.promise);
  render(<ProfileTransfer {...callbacks} />);
  selectFile(serializeBssProfile(imported));
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(1));
  expect(mocks.invoke).toHaveBeenCalledWith("macro_command", {
    action: "saveProfile",
    accountId: "account-one",
    profile: expect.objectContaining(imported),
  });
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(true);
  expect(
    (
      screen.getByRole("button", {
        name: "Importing profile…",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  await act(async () => pending.resolve(saved));
  expect(callbacks.onImported).toHaveBeenCalledExactlyOnceWith(saved);
  expect(callbacks.onCommitted).toHaveBeenCalledExactlyOnceWith(
    "account-one",
    saved,
  );
  expect(callbacks.onCommitted.mock.invocationCallOrder[0]).toBeLessThan(
    callbacks.onImported.mock.invocationCallOrder[0],
  );
  expect(callbacks.onNotice).toHaveBeenCalledWith(
    "Profile imported and saved for the selected account.",
  );
  expect(callbacks.onError).not.toHaveBeenCalled();
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
});

it("copies only validated gameplay settings without changing the saved profile or editor", async () => {
  const callbacks = props();
  const copied = deferred<null>();
  mocks.invoke.mockReturnValue(copied.promise);
  const profile = {
    ...callbacks.profile,
    accountId: "private-account",
    username: "private-name",
  };
  render(<ProfileTransfer {...callbacks} profile={profile} />);
  fireEvent.click(screen.getByRole("button", { name: "Copy profile" }));
  expect(mocks.invoke).toHaveBeenCalledWith("macro_command", {
    action: "copyProfile",
    profile: callbacks.profile,
  });
  expect(screen.getByRole("button", { name: "Import profile" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(true);
  await act(async () => copied.resolve(null));
  expect(callbacks.onNotice).toHaveBeenCalledWith(
    "Profile copied to clipboard.",
  );
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onCommitted).not.toHaveBeenCalled();
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
});

it("validates pasted settings then saves for the original account before applying them", async () => {
  const callbacks = props();
  const imported = { ...defaultBssProfile(), field: "Clover" };
  const saved = deferred<BssProfile>();
  mocks.invoke.mockImplementation((_command, args) =>
    args.action === "pasteProfile" ? Promise.resolve(imported) : saved.promise,
  );
  render(<ProfileTransfer {...callbacks} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Import from clipboard" }),
  );
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
  expect(mocks.invoke).toHaveBeenLastCalledWith("macro_command", {
    action: "saveProfile",
    accountId: "account-one",
    profile: imported,
  });
  expect(callbacks.onImported).not.toHaveBeenCalled();
  await act(async () => saved.resolve(imported));
  expect(callbacks.onImported).toHaveBeenCalledWith(imported);
  expect(callbacks.onCommitted).toHaveBeenCalledWith("account-one", imported);
});

it("does not save a pending clipboard read after switching accounts or controls become disabled", async () => {
  const callbacks = props();
  const read = deferred<BssProfile>();
  mocks.invoke.mockReturnValue(read.promise);
  const view = render(<ProfileTransfer {...callbacks} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Import from clipboard" }),
  );
  view.rerender(
    <ProfileTransfer {...callbacks} accountId="account-two" disabled />,
  );
  await act(async () => read.resolve(defaultBssProfile()));
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onCommitted).not.toHaveBeenCalled();
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
});

it("rejects invalid clipboard and invalid save responses while retaining the editor", async () => {
  const callbacks = props();
  mocks.invoke.mockResolvedValue(null);
  render(<ProfileTransfer {...callbacks} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Import from clipboard" }),
  );
  await waitFor(() => expect(callbacks.onError).toHaveBeenCalledTimes(1));
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
  expect(callbacks.onImported).not.toHaveBeenCalled();
  mocks.invoke.mockImplementation((_command, args) =>
    Promise.resolve(
      args.action === "pasteProfile" ? defaultBssProfile() : null,
    ),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Import from clipboard" }),
  );
  await waitFor(() => expect(callbacks.onError).toHaveBeenCalledTimes(2));
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onCommitted).not.toHaveBeenCalled();
});

it("keeps current edits when native profile validation or saving fails", async () => {
  const callbacks = props();
  const failure = new Error("Choose both calibrated routes before conversion");
  mocks.invoke.mockRejectedValue(failure);
  render(<ProfileTransfer {...callbacks} />);
  selectFile(serializeBssProfile(defaultBssProfile()));
  await waitFor(() => expect(callbacks.onError).toHaveBeenCalledWith(failure));
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onNotice).not.toHaveBeenCalled();
  expect(
    (
      screen.getByRole("button", {
        name: "Import profile",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
});

it("rejects malformed profile files before any native command", async () => {
  const callbacks = props();
  render(<ProfileTransfer {...callbacks} />);
  selectFile(
    JSON.stringify({ format: "sentra-bss-profile", version: 2, profile: {} }),
  );
  await waitFor(() => expect(callbacks.onError).toHaveBeenCalled());
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(callbacks.onImported).not.toHaveBeenCalled();
});

it("does not save a file that finishes reading after the selected account changes", async () => {
  const callbacks = props();
  const source = deferred<string>();
  const view = render(<ProfileTransfer {...callbacks} />);
  selectFile(source.promise);
  view.rerender(<ProfileTransfer {...callbacks} accountId="account-two" />);
  await act(async () =>
    source.resolve(serializeBssProfile(defaultBssProfile())),
  );
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onNotice).not.toHaveBeenCalled();
  expect(callbacks.onError).not.toHaveBeenCalled();
});

it("ignores an old save after switching accounts away and back", async () => {
  const callbacks = props();
  const saved = deferred<BssProfile>();
  mocks.invoke.mockReturnValue(saved.promise);
  const view = render(<ProfileTransfer {...callbacks} />);
  selectFile(serializeBssProfile(defaultBssProfile()));
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(1));
  view.rerender(<ProfileTransfer {...callbacks} accountId="account-two" />);
  view.rerender(<ProfileTransfer {...callbacks} accountId="account-one" />);
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(true);
  await act(async () => saved.resolve(defaultBssProfile()));
  expect(callbacks.onCommitted).toHaveBeenCalledExactlyOnceWith(
    "account-one",
    defaultBssProfile(),
  );
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onNotice).not.toHaveBeenCalled();
  expect(callbacks.onError).not.toHaveBeenCalled();
  expect(callbacks.onWorkingChange).toHaveBeenLastCalledWith(false);
});

it("ignores a pending save failure after unmount", async () => {
  const callbacks = props();
  const saved = deferred<BssProfile>();
  mocks.invoke.mockReturnValue(saved.promise);
  const view = render(<ProfileTransfer {...callbacks} />);
  selectFile(serializeBssProfile(defaultBssProfile()));
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(1));
  view.unmount();
  await act(async () => saved.reject(new Error("Vault was locked")));
  expect(callbacks.onImported).not.toHaveBeenCalled();
  expect(callbacks.onNotice).not.toHaveBeenCalled();
  expect(callbacks.onError).not.toHaveBeenCalled();
});

it("prevents pending reads from saving after controls become disabled", async () => {
  const callbacks = props();
  const source = deferred<string>();
  const view = render(<ProfileTransfer {...callbacks} />);
  selectFile(source.promise);
  view.rerender(<ProfileTransfer {...callbacks} disabled />);
  await act(async () =>
    source.resolve(serializeBssProfile(defaultBssProfile())),
  );
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(
    (
      screen.getByRole("button", {
        name: "Import profile",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(
    (
      screen.getByRole("button", {
        name: "Export profile",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
});

it("downloads the profile with a generic filename and no native or input commands", () => {
  vi.useFakeTimers();
  const callbacks = props();
  const create = vi.fn().mockReturnValue("blob:profile-export");
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = revoke;
    },
  );
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("sentra-gather-profile.json");
      expect(this.href).toBe("blob:profile-export");
    });
  render(<ProfileTransfer {...callbacks} />);
  fireEvent.click(screen.getByRole("button", { name: "Export profile" }));
  expect(click).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledWith(expect.any(Blob));
  expect(callbacks.onNotice).toHaveBeenCalledWith("Profile exported.");
  expect(mocks.invoke).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1000));
  expect(revoke).toHaveBeenCalledWith("blob:profile-export");
});
