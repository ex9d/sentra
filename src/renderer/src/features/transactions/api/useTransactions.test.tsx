import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useBatchTransactions } from "./useTransactions";

const mocks = vi.hoisted(() => ({ transactions: vi.fn() }));
vi.mock("@renderer/api", () => ({
  api: { getTransactions: mocks.transactions },
}));

const transaction = (id: number, cookie: string) => ({
  id,
  idHash: `${cookie}-${id}`,
  transactionType: "Sale",
  created: "2026-01-01T00:00:00Z",
  isPending: false,
  agent: { id: 1, type: "User", name: "creator" },
  details: null,
  currency: { amount: 1, type: "Robux" },
  purchaseToken: null,
});

const page = (cookie: string, id: number, cursor: string | null) => ({
  data: [transaction(id, cookie)],
  previousPageCursor: null,
  nextPageCursor: cursor,
});

beforeEach(() => {
  mocks.transactions.mockReset();
});
afterEach(cleanup);

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

it("loads one page per account and continues only accounts that have a cursor", async () => {
  mocks.transactions.mockImplementation(
    (cookie: string, _type: string, cursor?: string) => {
      if (cookie === "a") {
        return Promise.resolve(
          page("a", cursor === "a-2" ? 2 : 1, cursor === "a-2" ? null : "a-2"),
        );
      }
      return Promise.resolve(page("b", 3, null));
    },
  );
  const view = renderHook(() => useBatchTransactions(["a", "b"], "Sale"), {
    wrapper,
  });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  expect(mocks.transactions).toHaveBeenCalledTimes(2);
  expect(mocks.transactions).toHaveBeenCalledWith("a", "Sale", undefined, 100);
  expect(mocks.transactions).toHaveBeenCalledWith("b", "Sale", undefined, 100);
  expect(view.result.current.data?.pages[0].data).toHaveLength(2);
  expect(view.result.current.hasNextPage).toBe(true);

  await act(async () => {
    await view.result.current.fetchNextPage();
  });
  await waitFor(() => expect(view.result.current.hasNextPage).toBe(false));
  expect(
    view.result.current.data?.pages.flatMap((entry) => entry.data),
  ).toHaveLength(3);
  // Account b is exhausted, so the second page requests only account a.
  expect(mocks.transactions).toHaveBeenCalledTimes(3);
  expect(mocks.transactions).toHaveBeenLastCalledWith("a", "Sale", "a-2", 100);
});
