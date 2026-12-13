import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RequestError } from "@renderer/api/transport";
import CatalogTab from "./CatalogTab";
const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  retry: vi.fn(),
  more: vi.fn(),
}));
vi.mock("@renderer/hooks/queries", () => ({
  useCatalogNavigation: () => ({ data: [] }),
  useCatalogSearch: mocks.search,
  useCatalogSearchSuggestions: () => ({ data: [] }),
  useCatalogThumbnails: () => ({}),
}));
vi.mock("@renderer/components/UI/display/CatalogItemCard", () => ({
  CatalogItemCard: ({ item }: { item: { name: string } }) => (
    <span>{item.name}</span>
  ),
}));
vi.mock("react-virtuoso", () => ({
  VirtuosoGrid: ({
    data,
    itemContent,
    components,
    endReached,
  }: {
    data: Array<{ id: number; name: string }>;
    itemContent: (
      index: number,
      item: { id: number; name: string },
    ) => React.ReactNode;
    components: { Footer: React.ComponentType };
    endReached: () => void;
  }) => (
    <div>
      {data.map((item, index) => (
        <div key={index}>{itemContent(index, item)}</div>
      ))}
      <components.Footer />
      <button onClick={endReached}>Reach end</button>
    </div>
  ),
}));
afterEach(cleanup);
beforeEach(() => {
  mocks.search.mockReturnValue({
    error: new RequestError("Rate limited", 429),
    isLoading: false,
    isFetching: false,
    refetch: mocks.retry,
    fetchNextPage: mocks.more,
  });
});
it("shows failures with retry instead of reporting an empty catalog", () => {
  render(<CatalogTab />);
  expect(screen.getByRole("alert").textContent).toContain(
    "limiting catalog requests",
  );
  expect(screen.queryByText("No items found")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry catalog" }));
  expect(mocks.retry).toHaveBeenCalledOnce();
});
it("keeps loaded results after a pagination error and prevents automatic retry loops", () => {
  mocks.search.mockReturnValue({
    data: {
      pages: [{ data: [{ id: 1, itemType: "Asset", name: "Fixture item" }] }],
    },
    error: new RequestError("Failed", 500),
    isFetchNextPageError: true,
    hasNextPage: true,
    isFetchingNextPage: false,
    fetchNextPage: mocks.more,
  });
  render(<CatalogTab />);
  expect(screen.getByText("Fixture item")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Reach end" }));
  expect(mocks.more).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Retry catalog" }));
  expect(mocks.more).toHaveBeenCalledOnce();
});

it("retries a failed refresh of cached results, even when there is no next page", () => {
  mocks.search.mockReturnValue({
    data: {
      pages: [{ data: [{ id: 1, itemType: "Asset", name: "Fixture item" }] }],
    },
    error: new RequestError("Failed", 500),
    isFetchNextPageError: false,
    hasNextPage: false,
    isFetching: false,
    refetch: mocks.retry,
    fetchNextPage: mocks.more,
  });
  render(<CatalogTab />);
  expect(screen.getByText("Fixture item")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Retry catalog" }));
  expect(mocks.retry).toHaveBeenCalledOnce();
  expect(mocks.more).not.toHaveBeenCalled();
});
