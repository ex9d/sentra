import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useGameServers } from "./useServers";

const mocks = vi.hoisted(() => ({ servers: vi.fn() }));
vi.mock("@renderer/api", () => ({ api: { getGameServers: mocks.servers } }));
const page = (cursor: string | null) => ({
  data: [{ id: "job", playing: 2, maxPlayers: 10, ping: null, fps: undefined }],
  nextPageCursor: cursor,
});
beforeEach(() => {
  mocks.servers.mockReset();
});
afterEach(cleanup);
function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

it("keeps server population queries separate and normalizes missing metrics", async () => {
  mocks.servers.mockResolvedValue(page(null));
  const view = renderHook(
    ({ order }) => useGameServers("123", true, true, order),
    {
      initialProps: { order: "Asc" as "Asc" | "Desc" },
      wrapper,
    },
  );
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  expect(mocks.servers).toHaveBeenLastCalledWith(
    "123",
    undefined,
    10,
    "Asc",
    true,
  );
  expect(view.result.current.data?.pages[0].data[0]).toMatchObject({
    ping: -1,
    fps: -1,
  });
  view.rerender({ order: "Desc" });
  await waitFor(() =>
    expect(mocks.servers).toHaveBeenLastCalledWith(
      "123",
      undefined,
      10,
      "Desc",
      true,
    ),
  );
});

it("stops pagination when a service repeats a cursor", async () => {
  mocks.servers.mockResolvedValue(page("same-cursor"));
  const view = renderHook(() => useGameServers("123", false), { wrapper });
  await waitFor(() => expect(view.result.current.hasNextPage).toBe(true));
  await act(async () => {
    await view.result.current.fetchNextPage();
  });
  await waitFor(() => expect(view.result.current.hasNextPage).toBe(false));
  expect(mocks.servers).toHaveBeenCalledTimes(2);
});
