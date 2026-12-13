import { beforeEach, expect, it, vi } from "vitest";
import { RequestError } from "@renderer/api/transport";
import {
  CatalogSalesTypeFilter,
  CatalogSortType,
  RobloxCatalogService,
} from "./CatalogService";
const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@renderer/api/transport", async (original) => ({
  ...(await original<typeof import("@renderer/api/transport")>()),
  request: mocks.request,
}));
const fixture = {
  keyword: null,
  nextPageCursor: "next",
  data: [
    {
      id: 299652,
      itemType: "Bundle",
      name: "Silly Fun",
      bundleType: 4,
      price: 0,
      lowestPrice: 0,
      description: null,
      offSaleDeadline: null,
      collectibleItemId: "fixture",
      itemRestrictions: ["Live"],
    },
  ],
};
beforeEach(() => {
  mocks.request
    .mockReset()
    .mockImplementation(async (schema) => schema.parse(fixture));
});
it("loads current catalog response shapes and sends only native-supported headers", async () => {
  expect(
    (
      await RobloxCatalogService.searchCatalog({
        keyword: "  hat ",
        subcategory: "HeadAccessories",
        sortType: CatalogSortType.PriceLowToHigh,
      })
    ).data,
  ).toHaveLength(1);
  const options = mocks.request.mock.calls[0][1];
  const url = new URL(options.url);
  expect(url.searchParams.get("keyword")).toBe("hat");
  expect(url.searchParams.get("subcategory")).toBe("HeadAccessories");
  expect(url.searchParams.get("sortType")).toBe("4");
  expect(options.headers).toEqual({
    Accept: "application/json, text/plain, */*",
  });
});
it("retries a rejected account session anonymously without repeating rate limits", async () => {
  mocks.request.mockRejectedValueOnce(new RequestError("Unauthorized", 401));
  await RobloxCatalogService.searchCatalog({}, "sentra-account:fixture");
  expect(mocks.request.mock.calls.map(([, options]) => options.cookie)).toEqual(
    ["sentra-account:fixture", undefined],
  );
  mocks.request
    .mockClear()
    .mockRejectedValueOnce(new RequestError("Rate limited", 429));
  await expect(
    RobloxCatalogService.searchCatalog({}, "sentra-account:fixture"),
  ).rejects.toMatchObject({ statusCode: 429 });
  expect(mocks.request).toHaveBeenCalledOnce();
});
it("accepts categories and subcategories with nullable legacy IDs", async () => {
  mocks.request.mockImplementationOnce(async (schema) =>
    schema.parse({
      categories: [
        {
          category: null,
          categoryId: null,
          taxonomy: "makeup",
          name: "Makeup",
          assetTypeIds: [],
          bundleTypeIds: [],
          subcategories: [
            {
              subcategory: null,
              subcategoryId: null,
              taxonomy: "eyes",
              name: "Eyes",
              assetTypeIds: [],
              bundleTypeIds: [],
            },
          ],
        },
      ],
    }),
  );
  expect(
    (await RobloxCatalogService.getNavigationMenu())[0].subcategories[0].name,
  ).toBe("Eyes");
});
it("maps the live Limited and Timed Options filters without obsolete values", async () => {
  for (const filter of [
    CatalogSalesTypeFilter.Limited,
    CatalogSalesTypeFilter.TimedOptions,
  ]) {
    await RobloxCatalogService.searchCatalog({ salesTypeFilter: filter });
  }
  expect(
    mocks.request.mock.calls.map(([, options]) =>
      new URL(options.url).searchParams.get("salesTypeFilter"),
    ),
  ).toEqual(["2", "4"]);
});
