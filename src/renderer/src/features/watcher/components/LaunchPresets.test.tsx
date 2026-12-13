import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountFixture } from "@renderer/tests/fixtures";
import LaunchPresets, { type LaunchPreset } from "./LaunchPresets";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), read: vi.fn() }));
vi.mock("@renderer/api/data", () => ({ readConfig: mocks.read }));
vi.mock("@renderer/api/native", () => ({ invokeNative: mocks.invoke }));
const saved: LaunchPreset = {
  id: "11111111-2222-4333-8444-555555555555",
  name: "Evening game",
  placeId: 123,
  privateServerTarget: "123456",
  accountIds: ["one", "removed"],
};
beforeEach(() => {
  mocks.read.mockReset().mockResolvedValue([]);
  mocks.invoke.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);
function mount(
  overrides: Partial<React.ComponentProps<typeof LaunchPresets>> = {},
) {
  const onLoad = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    onLoad,
    ...render(
      <QueryClientProvider client={client}>
        <LaunchPresets
          accounts={[accountFixture()]}
          selectedIds={new Set(["one"])}
          placeId="123"
          privateServerTarget=""
          onLoad={onLoad}
          {...overrides}
        />
      </QueryClientProvider>,
    ),
  };
}

it("saves a target and account selection with an atomic native collection edit", async () => {
  const { onLoad } = mount();
  await waitFor(() =>
    expect(
      (screen.getByLabelText("Launch preset name") as HTMLInputElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.change(screen.getByLabelText("Launch preset name"), {
    target: { value: "  Daily game  " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save preset" }));
  await screen.findByText("Launch preset saved.");
  expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith("config_list_edit", {
    key: "launchPresets",
    action: "add",
    value: {
      id: expect.any(String),
      name: "Daily game",
      placeId: 123,
      privateServerTarget: "",
      accountIds: ["one"],
    },
  });
  expect(onLoad).not.toHaveBeenCalled();
});

it("loads without launching and skips accounts removed after saving", async () => {
  mocks.read.mockResolvedValue([saved]);
  const { onLoad } = mount();
  await screen.findByRole("option", { name: "Evening game" });
  fireEvent.change(screen.getByLabelText("Saved launches"), {
    target: { value: saved.id },
  });
  expect(onLoad).toHaveBeenCalledExactlyOnceWith(saved, new Set(["one"]));
  expect(
    screen.getByText(/1 removed account selection was skipped/),
  ).toBeTruthy();
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it("updates the selected ID instead of creating duplicates and confirms deletion", async () => {
  mocks.read.mockResolvedValue([saved]);
  mount({ placeId: "456", privateServerTarget: "" });
  await screen.findByRole("option", { name: "Evening game" });
  fireEvent.change(screen.getByLabelText("Saved launches"), {
    target: { value: saved.id },
  });
  fireEvent.change(screen.getByLabelText("Launch preset name"), {
    target: { value: "Renamed" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Update preset" }));
  await screen.findByText("Launch preset saved.");
  expect(mocks.invoke.mock.calls[0][1].value).toMatchObject({
    id: saved.id,
    name: "Renamed",
    placeId: 456,
  });
  fireEvent.click(screen.getByRole("button", { name: "Delete launch preset" }));
  expect(mocks.invoke).toHaveBeenCalledOnce();
  fireEvent.click(await screen.findByRole("button", { name: "Delete preset" }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenLastCalledWith("config_list_edit", {
      key: "launchPresets",
      action: "remove",
      value: saved.id,
    }),
  );
});

it("keeps failed save drafts and prevents duplicate in-flight writes", async () => {
  let reject!: (error: Error) => void;
  mocks.invoke.mockImplementation(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  mount();
  await waitFor(() =>
    expect(
      (screen.getByLabelText("Launch preset name") as HTMLInputElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.change(screen.getByLabelText("Launch preset name"), {
    target: { value: "Retry draft" },
  });
  const button = screen.getByRole("button", { name: "Save preset" });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(mocks.invoke).toHaveBeenCalledOnce();
  await act(async () => reject(new Error("Disk write failed")));
  expect(screen.getByRole("alert").textContent).toBe("Disk write failed");
  expect(
    (screen.getByLabelText("Launch preset name") as HTMLInputElement).value,
  ).toBe("Retry draft");
  expect(screen.queryByText("Launch preset saved.")).toBeNull();
});

it("hides names and native error detail in privacy mode", async () => {
  mocks.read.mockResolvedValue([saved]);
  mocks.invoke.mockRejectedValue(
    new Error("Private evening account at sensitive path"),
  );
  mount({ privacyMode: true });
  await screen.findByRole("option", { name: "Hidden preset 1" });
  expect(screen.queryByText("Evening game")).toBeNull();
  fireEvent.change(screen.getByLabelText("Saved launches"), {
    target: { value: saved.id },
  });
  expect(
    (screen.getByLabelText("Launch preset name") as HTMLInputElement).type,
  ).toBe("password");
  fireEvent.click(screen.getByRole("button", { name: "Update preset" }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Could not save the hidden launch preset.",
  );
});

it("rejects invalid place IDs before IPC and offers retry for malformed storage", async () => {
  mount({ placeId: "not-a-place" });
  await waitFor(() =>
    expect(
      (screen.getByLabelText("Launch preset name") as HTMLInputElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.change(screen.getByLabelText("Launch preset name"), {
    target: { value: "Invalid target" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save preset" }));
  expect(screen.getByRole("alert").textContent).toContain("valid Place ID");
  expect(mocks.invoke).not.toHaveBeenCalled();
  cleanup();
  mocks.read
    .mockResolvedValueOnce({ wrong: "shape" })
    .mockResolvedValueOnce([]);
  mount();
  await screen.findByText(/Could not load saved launches/);
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() =>
    expect(screen.queryByText(/Could not load saved launches/)).toBeNull(),
  );
});
