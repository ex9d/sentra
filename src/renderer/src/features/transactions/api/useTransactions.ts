import { api } from "@renderer/api";
import type {
  TransactionTimeFrame,
  TransactionsResponse,
  TransactionTypeEnum,
} from "@shared/ipc-schemas/transactions";
import { queryKeys } from "@shared/queryKeys";
import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
class ConcurrencyQueue {
  private concurrency: number;
  private running: number = 0;
  private queue: Array<() => void> = [];
  constructor(concurrency: number) {
    this.concurrency = concurrency;
  }
  async enqueue<T>(task: () => Promise<T>): Promise<T> {
    if (this.running >= this.concurrency) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.running++;
    try {
      return await task();
    } finally {
      this.running--;
      if (this.queue.length > 0) {
        const next = this.queue.shift();
        if (next) next();
      }
    }
  }
}
const transactionsQueue = new ConcurrencyQueue(2);
export const useTransactionTypes = (cookie?: string) => {
  return useQuery({
    queryKey: queryKeys.transactions.types(cookie || ""),
    queryFn: () =>
      transactionsQueue.enqueue(() => api.getTransactionTypes(cookie!)),
    enabled: !!cookie,
    staleTime: 5 * 60 * 1000,
  });
};
export const useTransactions = (
  cookie: string | undefined,
  transactionType: TransactionTypeEnum,
  enabled: boolean = true,
) => {
  return useInfiniteQuery({
    queryKey: queryKeys.transactions.list(cookie || "", transactionType),
    queryFn: async ({ pageParam }) => {
      return transactionsQueue.enqueue(() =>
        api.getTransactions(cookie!, transactionType, pageParam, 100),
      );
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextPageCursor ?? undefined,
    getPreviousPageParam: (firstPage) =>
      firstPage.previousPageCursor ?? undefined,
    enabled: !!cookie && enabled,
    staleTime: 2 * 60 * 1000,
  });
};
export const useTransactionTotals = (
  cookie?: string,
  timeFrame: TransactionTimeFrame = "Month",
) => {
  return useQuery({
    queryKey: queryKeys.transactions.totals(cookie || "", timeFrame),
    queryFn: () =>
      transactionsQueue.enqueue(() =>
        api.getTransactionTotals(cookie!, timeFrame),
      ),
    enabled: !!cookie,
    staleTime: 2 * 60 * 1000,
  });
};
export const useBatchTransactionTotals = (
  cookies: string[],
  timeFrame: TransactionTimeFrame = "Month",
) => {
  return useQueries({
    queries: cookies.map((cookie) => ({
      queryKey: queryKeys.transactions.totals(cookie, timeFrame),
      queryFn: () =>
        transactionsQueue.enqueue(() =>
          api.getTransactionTotals(cookie, timeFrame),
        ),
      enabled: !!cookie,
      staleTime: 2 * 60 * 1000,
    })),
    combine: (results) => {
      const isPending = results.some((r) => r.isPending);
      const isError = results.some((r) => r.isError);
      const isLoading = results.some((r) => r.isLoading);
      const loadedCount = results.filter((r) => r.isSuccess).length;
      const totalCount = results.length;
      const combinedData = results.reduce((acc, result) => {
        if (!result.data) return acc;
        const data = result.data as any;
        for (const key in data) {
          if (typeof data[key] === "number") {
            acc[key] = (acc[key] || 0) + data[key];
          }
        }
        return acc;
      }, {} as any);
      return {
        data: Object.keys(combinedData).length > 0 ? combinedData : undefined,
        isLoading,
        isPending,
        isError,
        loadedCount,
        totalCount,
        error: results.find((r) => r.error)?.error,
        refetch: () => results.forEach((r) => r.refetch()),
      };
    },
  });
};
export const useBatchTransactions = (
  cookies: string[],
  transactionType: TransactionTypeEnum,
  enabled: boolean = true,
) => {
  const accounts = Array.from(new Set(cookies.filter(Boolean))).sort();
  const accountKey = accounts.join("|");
  return useInfiniteQuery({
    queryKey: [
      ...queryKeys.transactions.all,
      "batch",
      transactionType,
      accountKey,
    ] as const,
    queryFn: async ({ pageParam }) => {
      const cursors = pageParam as Record<string, string | undefined>;
      // The first page starts with no cursors and loads every account. Later
      // pages only continue the accounts that still returned a cursor, so
      // exhausted accounts do not refetch their first page.
      const tracked =
        Object.keys(cursors).length === 0
          ? accounts
          : accounts.filter((cookie) => cursors[cookie] !== undefined);
      const settled = await Promise.allSettled(
        tracked.map(async (cookie) => {
          const response = await transactionsQueue.enqueue(() =>
            api.getTransactions(cookie, transactionType, cursors[cookie], 100),
          );
          return { cookie, response };
        }),
      );
      const fulfilled = settled
        .filter(
          (
            result,
          ): result is PromiseFulfilledResult<{
            cookie: string;
            response: TransactionsResponse;
          }> => result.status === "fulfilled",
        )
        .map((result) => result.value);
      if (fulfilled.length === 0) {
        const firstFailure = settled.find(
          (result): result is PromiseRejectedResult =>
            result.status === "rejected",
        );
        throw firstFailure?.reason ?? new Error("Could not load transactions");
      }
      const nextCursors: Record<string, string | undefined> = {};
      for (const { cookie, response } of fulfilled) {
        const cursor = response.nextPageCursor ?? undefined;
        if (cursor) nextCursors[cookie] = cursor;
      }
      return {
        data: fulfilled.flatMap(({ response }) => response.data),
        cursors: nextCursors,
      };
    },
    initialPageParam: {} as Record<string, string | undefined>,
    getNextPageParam: (lastPage) =>
      Object.keys(lastPage.cursors).length > 0 ? lastPage.cursors : undefined,
    enabled: enabled && accounts.length > 0,
    staleTime: 2 * 60 * 1000,
  });
};
export const useBatchTransactionTypes = (cookies: string[]) => {
  return useQueries({
    queries: cookies.map((cookie) => ({
      queryKey: queryKeys.transactions.types(cookie),
      queryFn: () =>
        transactionsQueue.enqueue(() => api.getTransactionTypes(cookie)),
      enabled: !!cookie,
      staleTime: 5 * 60 * 1000,
    })),
    combine: (results) => {
      const combinedData = results.reduce((acc, result) => {
        if (!result.data) return acc;
        const data = result.data as any;
        for (const key in data) {
          if (data[key] === true) {
            acc[key] = true;
          }
        }
        return acc;
      }, {} as any);
      return {
        data: Object.keys(combinedData).length > 0 ? combinedData : undefined,
        isLoading: results.some((r) => r.isLoading),
        error: results.find((r) => r.error)?.error,
      };
    },
  });
};
