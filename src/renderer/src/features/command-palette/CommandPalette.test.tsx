import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { VirtuosoMockContext } from "react-virtuoso";
import { afterEach, expect, it, vi } from "vitest";
import { CommandPalette } from "./CommandPalette";
import { useCommandPaletteStore } from "./stores/useCommandPaletteStore";

const mocks = vi.hoisted(() => ({
  getUserByUsername: vi.fn(),
  getBatchUserAvatars: vi.fn(),
  searchCatalogDb: vi.fn(),
  getAllCatalogItems: vi.fn(),
  getCatalogItemCount: vi.fn(),
}));

vi.mock("@renderer/api", () => ({ api: mocks }));
vi.mock("../../hooks/queries/index", () => ({
  useAccountsManager: () => ({ accounts: [], removeAccount: vi.fn() }),
  useFriends: () => ({ data: undefined }),
}));
vi.mock("../avatar/api/useRolimons", () => ({
  useRolimonsData: () => ({ isLoading: false }),
  DEMAND_COLORS: {},
  TREND_COLORS: {},
}));
vi.mock("./components/LimitedThumbnail", () => ({
  LimitedThumbnail: () => null,
}));

afterEach(() => {
  cleanup();
  useCommandPaletteStore.getState().close();
});

it("searches without a friends list, bounds the catalog lookup, and ignores older results", async () => {
  let finishOldSearch!: (user: {
    id: number;
    name: string;
    displayName: string;
  }) => void;
  mocks.getUserByUsername.mockImplementation((query: string) =>
    query === "old-user"
      ? new Promise((resolve) => {
          finishOldSearch = resolve;
        })
      : Promise.resolve({
          id: 2,
          name: "new-user",
          displayName: "Current Player",
        }),
  );
  mocks.getBatchUserAvatars.mockResolvedValue({});
  mocks.getCatalogItemCount.mockResolvedValue(42_000);
  mocks.searchCatalogDb.mockImplementation(async (query: string) =>
    query === "new-user"
      ? [
          {
            AssetId: 51,
            Name: "Current Catalog Item",
            Description: "",
            AssetTypeId: 1,
            IsLimited: false,
            IsLimitedUnique: false,
            PriceInRobux: 0,
            IsForSale: false,
          },
        ]
      : [],
  );
  useCommandPaletteStore.getState().open();
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <VirtuosoMockContext.Provider
        value={{ viewportHeight: 480, itemHeight: 52 }}
      >
        <CommandPalette
          primaryAccount={null}
          onViewProfile={vi.fn()}
          onLaunchGame={vi.fn()}
          onViewAccessory={vi.fn()}
          onCopyCookie={vi.fn(async () => {})}
          onRemoveAccount={vi.fn()}
        />
      </VirtuosoMockContext.Provider>
    </QueryClientProvider>,
  );

  const input = screen.getByPlaceholderText(
    "Search players, limiteds, catalog...",
  );
  fireEvent.change(input, { target: { value: "old-user" } });
  await waitFor(() =>
    expect(mocks.getUserByUsername).toHaveBeenCalledWith("old-user"),
  );
  fireEvent.change(input, { target: { value: "new-user" } });
  expect(await screen.findByText("Current Player")).toBeTruthy();
  expect(await screen.findByText("Current Catalog Item")).toBeTruthy();

  await act(async () =>
    finishOldSearch({ id: 1, name: "old-user", displayName: "Old Player" }),
  );
  expect(screen.queryByText("Old Player")).toBeNull();
  expect(mocks.getAllCatalogItems).not.toHaveBeenCalled();
  expect(mocks.searchCatalogDb.mock.calls).toEqual([
    ["old-user", 20],
    ["new-user", 20],
  ]);

  fireEvent.change(input, { target: { value: ">settings" } });
  expect(screen.queryByText("Current Player")).toBeNull();
  expect(screen.queryByText("Current Catalog Item")).toBeNull();
  expect(mocks.getUserByUsername.mock.calls).toEqual([
    ["old-user"],
    ["new-user"],
  ]);
});
