import { api } from "@renderer/api";
import { CatalogResultItem } from "../stores/useCommandPaletteStore";
import { CommandFactory } from "./types";
export const createCatalogCommands: CommandFactory = (callbacks) => [
  {
    id: "view-item-name",
    label: "View Item by Name",
    description: "Search Roblox-created catalog items by name",
    icon: "boxes",
    category: "catalog",
    keywords: [
      "catalog",
      "item",
      "search",
      "asset",
      "hat",
      "gear",
      "accessory",
      "clothing",
      "roblox",
    ],
    requiresInput: true,
    showsResults: true,
    inputPlaceholder: "Enter item name...",
    inputLabel: "Item Name",
    onSearch: async (name: string): Promise<CatalogResultItem[]> => {
      try {
        const response = await api.searchCatalog(name, 30, "Roblox");
        const items = response.data || [];
        if (items.length === 0) {
          return [];
        }
        try {
          const thumbnails = await api.getCatalogThumbnails(items);
          return items.map((item) => ({
            ...item,
            imageUrl: thumbnails[item.id] || undefined,
          }));
        } catch (thumbError) {
          console.warn("Failed to load thumbnails:", thumbError);
          return items;
        }
      } catch (e) {
        console.error("Catalog search failed:", e);
        callbacks.showNotification("Failed to search catalog", "error");
        return [];
      }
    },
    onResultSelect: (item: CatalogResultItem) => {
      callbacks.onViewAccessory(item);
    },
  },
  {
    id: "view-item-id",
    label: "View Item by ID",
    description: "View a Roblox catalog item by its ID",
    icon: "hash",
    category: "catalog",
    keywords: ["catalog", "item", "id", "asset", "view"],
    requiresInput: true,
    inputPlaceholder: "Enter item ID...",
    inputLabel: "Item ID",
    onInputSubmit: async (idStr: string) => {
      const id = parseInt(idStr, 10);
      if (isNaN(id)) {
        callbacks.showNotification("Please enter a valid item ID", "error");
        return;
      }
      callbacks.onViewAccessory({ id, itemType: "Asset", name: `Item #${id}` });
    },
  },
];
