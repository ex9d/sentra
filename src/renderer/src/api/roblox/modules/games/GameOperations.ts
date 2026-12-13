import { readGameLookupCookie } from "@renderer/api/data";
import type { OperationMap } from "@renderer/api/operation";
import { z } from "zod";
import { RobloxAuthService } from "../auth/RobloxAuthService";
import { RobloxGameService } from "./GameService";
export const gamesOperations = {
  get_game_thumbnail_16x9: {
    schema: z.tuple([z.number()]),
    execute: async (universeId) => {
      return RobloxGameService.getGameThumbnail16x9(universeId);
    },
  },
  get_game_icon_thumbnail: {
    schema: z.tuple([z.number()]),
    execute: async (universeId) => {
      return RobloxGameService.getGameIconThumbnail(universeId);
    },
  },
  get_game_sorts: {
    schema: z.tuple([z.string().optional()]),
    execute: async (sessionId) => {
      return RobloxGameService.getGameSorts(sessionId);
    },
  },
  get_games_in_sort: {
    schema: z.tuple([z.string(), z.string().optional()]),
    execute: async (sortId, sessionId) => {
      return RobloxGameService.getGamesInSort(sortId, sessionId);
    },
  },
  get_games_by_place_ids: {
    schema: z.tuple([z.array(z.string())]),
    execute: async (placeIds) => {
      const cookie = await readGameLookupCookie();
      return RobloxGameService.getGamesByPlaceIds(placeIds, cookie);
    },
  },
  get_games_by_universe_ids: {
    schema: z.tuple([z.array(z.number())]),
    execute: async (universeIds) => {
      return RobloxGameService.getGamesByUniverseIds(universeIds);
    },
  },
  search_games: {
    schema: z.tuple([z.string(), z.string().optional()]),
    execute: async (query, sessionId) => {
      return RobloxGameService.searchGames(query, sessionId);
    },
  },
  get_game_servers: {
    schema: z.tuple([
      z.union([z.string(), z.number()]),
      z.string().optional(),
      z.number().optional(),
      z.enum(["Asc", "Desc"]).optional(),
      z.boolean().optional(),
    ]),
    execute: async (placeId, cursor, limit, sortOrder, excludeFullGames) => {
      const cookie = await readGameLookupCookie();
      return RobloxGameService.getGameServers(
        placeId,
        cursor,
        limit,
        sortOrder,
        excludeFullGames,
        cookie,
      );
    },
  },
  get_server_region: {
    schema: z.tuple([z.union([z.string(), z.number()]), z.string()]),
    execute: async (placeId, serverId) => {
      const cookie = await readGameLookupCookie();
      if (!cookie) {
        console.warn("[GameController] No cookie found for region check");
        throw new Error("No logged in account found to check region");
      }
      return RobloxGameService.getServerRegion(placeId, serverId, cookie);
    },
  },
  get_join_script: {
    schema: z.tuple([z.union([z.string(), z.number()]), z.string()]),
    execute: async (placeId, serverId) => {
      const cookie = await readGameLookupCookie();
      if (!cookie) throw new Error("No logged in account found");
      return RobloxGameService.getJoinScript(placeId, serverId, cookie);
    },
  },
  get_server_queue_position: {
    schema: z.tuple([z.union([z.string(), z.number()]), z.string()]),
    execute: async (placeId, serverId) => {
      const cookie = await readGameLookupCookie();
      if (!cookie) throw new Error("No logged in account found");
      return RobloxGameService.getServerQueuePosition(
        placeId,
        serverId,
        cookie,
      );
    },
  },
  get_region_from_address: {
    schema: z.tuple([z.string()]),
    execute: async (address) => {
      return RobloxGameService.getRegionFromAddress(address);
    },
  },
  get_regions_batch: {
    schema: z.tuple([z.array(z.string())]),
    execute: async (addresses) => {
      return RobloxGameService.getRegionsBatch(addresses);
    },
  },
  get_game_social_links: {
    schema: z.tuple([z.number(), z.string().optional()]),
    execute: async (universeId, cookie) =>
      RobloxGameService.getGameSocialLinks(universeId, cookie),
  },
  vote_on_game: {
    schema: z.tuple([z.number(), z.boolean().nullable(), z.string().min(1)]),
    execute: async (placeId, vote, cookie) =>
      RobloxGameService.voteOnGame(placeId, vote, cookie),
  },
  get_game_passes: {
    schema: z.tuple([z.number(), z.string().optional()]),
    execute: async (universeId, cookie) =>
      RobloxGameService.getGamePasses(universeId, cookie),
  },
  purchase_game_pass: {
    schema: z.tuple([
      z.string(),
      z.number(),
      z.number(),
      z.number(),
      z.string().optional(),
      z.string().optional(),
    ]),
    execute: async (
      cookieRaw,
      productId,
      expectedPrice,
      expectedSellerId,
      purchaserId,
      idempotencyKey,
    ) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      if (!cookie) throw new Error("No logged in account found");
      return RobloxGameService.purchaseGamePass(
        cookie,
        productId,
        expectedPrice,
        expectedSellerId,
        purchaserId,
        idempotencyKey,
      );
    },
  },
} satisfies OperationMap;
