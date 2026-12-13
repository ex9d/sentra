import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ServersList from "./ServersView";
import { useServerStore } from "../../stores/serverStore";
import type { GameServer } from "../../types";

const mocks = vi.hoisted(() => ({
  preference: vi.fn(),
  save: vi.fn(),
  locate: vi.fn(),
  hook: vi.fn(),
  more: vi.fn(),
  refresh: vi.fn(),
  copy: vi.fn(),
}));
vi.mock("@renderer/api", () => ({
  api: {
    getExcludeFullGames: mocks.preference,
    setExcludeFullGames: mocks.save,
    getServerRegion: mocks.locate,
  },
}));
vi.mock("../../hooks/queries/index", () => ({ useGameServers: mocks.hook }));

const server = (id: string, playing: number, ping = 50): GameServer => ({
  id,
  playing,
  maxPlayers: 10,
  ping,
  fps: 60,
  placeId: "123",
  region: "Unknown",
});
let rows: GameServer[];
let fetching: boolean;
let nextPageError: boolean;
let intersection: IntersectionObserverCallback | undefined;
const clipboardDescriptor = Object.getOwnPropertyDescriptor(
  navigator,
  "clipboard",
);
beforeEach(() => {
  rows = [server("alpha", 9), server("beta", 2, -1), server("gamma", 10)];
  fetching = false;
  nextPageError = false;
  intersection = undefined;
  useServerStore.getState().clearRegions();
  mocks.preference.mockReset().mockResolvedValue(false);
  mocks.save.mockReset().mockResolvedValue(undefined);
  mocks.locate.mockReset().mockResolvedValue("US, California");
  mocks.more.mockReset();
  mocks.refresh.mockReset();
  mocks.copy.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: mocks.copy },
  });
  mocks.hook.mockReset().mockImplementation(() => ({
    data: { pages: [{ data: rows }] },
    isLoading: false,
    error: null,
    fetchNextPage: mocks.more,
    hasNextPage: true,
    isFetchingNextPage: false,
    isFetchNextPageError: nextPageError,
    isFetching: fetching,
    refetch: mocks.refresh,
  }));
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersection = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (clipboardDescriptor)
    Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
  else Reflect.deleteProperty(navigator, "clipboard");
});

it("loads preferences without rewriting them and lets users change population ordering", async () => {
  render(<ServersList placeId="123" onJoin={vi.fn()} />);
  await screen.findByRole("row", { name: "Join server alpha" });
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.locate).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Server population order"), {
    target: { value: "Asc" },
  });
  expect(mocks.hook).toHaveBeenLastCalledWith("123", false, true, "Asc");
  fireEvent.click(screen.getByLabelText("Refresh servers"));
  expect(mocks.refresh).toHaveBeenCalledOnce();
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Exclude full servers" }),
  );
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(true));
  expect(screen.queryByRole("row", { name: "Join server gamma" })).toBeNull();
});

it("filters by free slots and job ID while retaining pagination for zero matches", async () => {
  render(<ServersList placeId="123" onJoin={vi.fn()} />);
  await screen.findByRole("row", { name: "Join server alpha" });
  fireEvent.change(screen.getByLabelText("Minimum free slots"), {
    target: { value: "5" },
  });
  expect(screen.queryByRole("row", { name: "Join server alpha" })).toBeNull();
  expect(screen.getByRole("row", { name: "Join server beta" })).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Search servers"), {
    target: { value: "alpha" },
  });
  expect(screen.getByText("No servers found")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Load more servers" }));
  expect(mocks.more).toHaveBeenCalledOnce();
});

it("bounds region requests and discards results after changing games", async () => {
  const finishes: ((value: string) => void)[] = [];
  mocks.locate.mockImplementation(
    () => new Promise<string>((resolve) => finishes.push(resolve)),
  );
  const view = render(<ServersList placeId="123" onJoin={vi.fn()} />);
  await screen.findByRole("row", { name: "Join server alpha" });
  fireEvent.click(screen.getByRole("button", { name: "Locate regions" }));
  await waitFor(() => expect(mocks.locate).toHaveBeenCalledTimes(2));
  view.rerender(<ServersList placeId="456" onJoin={vi.fn()} />);
  await act(async () => {
    finishes.forEach((finish) => finish("US, California"));
  });
  expect(useServerStore.getState().regions).toEqual({});
  expect(mocks.locate).toHaveBeenCalledTimes(2);
});

it("does not repeatedly locate an unknown server and permits keyboard joins", async () => {
  mocks.locate.mockResolvedValue("Unknown");
  const join = vi.fn();
  render(<ServersList placeId="123" onJoin={join} />);
  await screen.findByRole("row", { name: "Join server alpha" });
  fireEvent.click(screen.getByRole("button", { name: "Locate regions" }));
  await waitFor(() => expect(mocks.locate).toHaveBeenCalledTimes(3));
  await waitFor(() => expect(screen.queryByText("Locating…")).toBeNull());
  expect(mocks.locate).toHaveBeenCalledTimes(3);
  fireEvent.keyDown(screen.getByRole("row", { name: "Join server alpha" }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("button", { name: "Join" }));
  expect(join).toHaveBeenCalledExactlyOnceWith("alpha");
});

it("sorts unknown ping last in either direction and keeps lookup failures retryable", async () => {
  mocks.locate.mockRejectedValue(new Error("Rate limited"));
  render(<ServersList placeId="123" onJoin={vi.fn()} />);
  await screen.findByRole("row", { name: "Join server alpha" });
  for (let i = 0; i < 2; i++) {
    fireEvent.click(screen.getByText("Ping"));
    expect(
      screen
        .getAllByRole("row")
        .filter((row) => row.hasAttribute("aria-label"))
        .at(-1)
        ?.getAttribute("aria-label"),
    ).toBe("Join server beta");
  }
  fireEvent.click(screen.getByRole("button", { name: "Locate server alpha" }));
  await screen.findByText("Retry lookup");
  mocks.locate.mockResolvedValue("DE, Hesse");
  fireEvent.click(screen.getByRole("button", { name: "Locate server alpha" }));
  expect(await screen.findByText("Hesse")).toBeTruthy();
});

const openJob = "11111111-2222-4333-8444-555555555555";
const busyJob = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const fullJob = "99999999-8888-4777-8666-555555555555";

it("copies a credential-free exact server link without opening the join dialog", async () => {
  rows = [server(openJob, 2)];
  const join = vi.fn();
  render(<ServersList placeId="123" onJoin={join} />);
  const copy = await screen.findByRole("button", {
    name: `Copy join link for server ${openJob}`,
  });
  fireEvent.click(copy);
  expect(await screen.findByText("Server join link copied.")).toBeTruthy();
  expect(mocks.copy).toHaveBeenCalledExactlyOnceWith(
    `https://www.roblox.com/games/start?placeId=123&gameInstanceId=${openJob}`,
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(join).not.toHaveBeenCalled();

  mocks.copy.mockRejectedValueOnce(new Error("Permission denied"));
  fireEvent.click(copy);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Could not copy the server join link",
  );
  expect(screen.queryByText("Server join link copied.")).toBeNull();
});

it("confirms the first open server that matches the filters", async () => {
  rows = [server(fullJob, 10), server(busyJob, 9), server(openJob, 2)];
  const join = vi.fn();
  render(<ServersList placeId="123" onJoin={join} />);
  await screen.findByRole("row", { name: `Join server ${fullJob}` });
  fireEvent.change(screen.getByLabelText("Minimum free slots"), {
    target: { value: "5" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Join first open" }));
  expect(join).not.toHaveBeenCalled();
  expect((await screen.findByRole("dialog")).textContent).toContain(openJob);
  fireEvent.click(screen.getByRole("button", { name: /^Join$/ }));
  expect(join).toHaveBeenCalledExactlyOnceWith(openJob);
});

it("keeps pagination manual after a page error and avoids cancelling a refresh", async () => {
  const view = render(<ServersList placeId="123" onJoin={vi.fn()} />);
  await screen.findByRole("row", { name: "Join server alpha" });
  const initialObserver = intersection;
  const trigger = (callback: IntersectionObserverCallback | undefined) =>
    callback?.(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );

  fetching = true;
  view.rerender(<ServersList placeId="123" onJoin={vi.fn()} />);
  trigger(initialObserver);
  trigger(intersection);
  fireEvent.click(screen.getByRole("button", { name: "Load more servers" }));
  expect(mocks.more).not.toHaveBeenCalled();

  fetching = false;
  nextPageError = true;
  view.rerender(<ServersList placeId="123" onJoin={vi.fn()} />);
  trigger(intersection);
  expect(mocks.more).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Retry loading more servers" }),
  );
  expect(mocks.more).toHaveBeenCalledExactlyOnceWith({ cancelRefetch: false });
});

it("does not overlap preference writes while a save is pending", async () => {
  let finish!: () => void;
  mocks.save.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  render(<ServersList placeId="123" onJoin={vi.fn()} />);
  await screen.findByRole("row", { name: "Join server alpha" });
  const exclude = screen.getByRole("checkbox", {
    name: "Exclude full servers",
  });
  fireEvent.click(exclude);
  fireEvent.click(screen.getByText("Exclude Full"));
  expect(mocks.save).toHaveBeenCalledExactlyOnceWith(true);
  await act(async () => finish());
  fireEvent.click(exclude);
  expect(mocks.save.mock.calls).toEqual([[true], [false]]);
});
