import * as S from "@shared/ipc-schemas";
import { z } from "zod";
import { callApi } from "../call";
const gamePassPurchaseResponseSchema = z
  .object({
    purchased: z.boolean().optional(),
    reason: z.string().optional(),
    errorMessage: z.string().optional(),
    shortMessage: z.string().optional(),
    statusCode: z.number().optional(),
  })
  .passthrough();
export const gamesApi = {
  getGameSorts: (sessionId?: string) =>
    callApi("get_game_sorts", z.array(z.any()), sessionId),
  getGamesInSort: (sortId: string, sessionId?: string) =>
    callApi("get_games_in_sort", z.array(z.any()), sortId, sessionId),
  getGamesByPlaceIds: (placeIds: string[]) =>
    callApi("get_games_by_place_ids", z.array(z.any()), placeIds),
  getGamesByUniverseIds: (universeIds: number[]) =>
    callApi("get_games_by_universe_ids", z.array(z.any()), universeIds),
  getGameThumbnail16x9: (universeId: number) =>
    callApi("get_game_thumbnail_16x9", z.array(z.string()), universeId),
  getGameIconThumbnail: (universeId: number) =>
    callApi("get_game_icon_thumbnail", z.string().nullable(), universeId),
  searchGames: (query: string, sessionId?: string) =>
    callApi("search_games", z.array(z.any()), query, sessionId),
  getRecentlyPlayedGames: (sessionId?: string) =>
    callApi("get_recently_played_games", z.array(z.any()), sessionId),
  launchGame: (
    cookie: string,
    placeId: string | number,
    jobId?: string,
    friendId?: string | number,
    installPath?: string,
  ) =>
    callApi(
      "launch_game",
      S.successResponseSchema,
      cookie,
      placeId,
      jobId,
      friendId,
      installPath,
    ),
  launchPrivateServer: (
    cookie: string,
    placeId: string | number,
    privateServerTarget: string,
    installPath?: string,
  ) =>
    callApi(
      "launch_private_server",
      S.successResponseSchema,
      cookie,
      placeId,
      privateServerTarget,
      installPath,
    ),
  getGameServers: (
    placeId: string | number,
    cursor?: string,
    limit?: number,
    sortOrder?: "Asc" | "Desc",
    excludeFullGames?: boolean,
  ) =>
    callApi(
      "get_game_servers",
      S.pagedServerSchema,
      placeId,
      cursor,
      limit,
      sortOrder,
      excludeFullGames,
    ),
  getServerRegion: (placeId: string | number, serverId: string) =>
    callApi("get_server_region", z.string(), placeId, serverId),
  getJoinScript: (placeId: string | number, serverId: string) =>
    callApi("get_join_script", z.any(), placeId, serverId),
  getServerQueuePosition: (placeId: string | number, serverId: string) =>
    callApi(
      "get_server_queue_position",
      z.number().nullable(),
      placeId,
      serverId,
    ),
  getRegionFromAddress: (address: string) =>
    callApi("get_region_from_address", z.string(), address),
  getRegionsBatch: (addresses: string[]) =>
    callApi("get_regions_batch", S.regionsBatchSchema, addresses),
  getGameSocialLinks: (universeId: number, cookie?: string) =>
    callApi("get_game_social_links", z.array(z.any()), universeId, cookie),
  voteOnGame: (placeId: number, vote: boolean | null, cookie: string) =>
    callApi("vote_on_game", z.any(), placeId, vote, cookie),
  getGamePasses: (universeId: number, cookie?: string) =>
    callApi("get_game_passes", S.gamePassesResponseSchema, universeId, cookie),
  purchaseGamePass: (
    cookie: string,
    productId: number,
    expectedPrice: number,
    expectedSellerId: number,
    expectedPurchaserId?: string,
    idempotencyKey?: string,
  ) =>
    callApi(
      "purchase_game_pass",
      gamePassPurchaseResponseSchema,
      cookie,
      productId,
      expectedPrice,
      expectedSellerId,
      expectedPurchaserId,
      idempotencyKey,
    ),
  saveGameImage: (imageUrl: string, gameName: string) =>
    callApi("save_game_image", S.downloadResultSchema, imageUrl, gameName),
};
export const groupsApi = {
  getGroupDetails: (groupId: number, cookie?: string) =>
    callApi("get_group_details", S.groupDetailsSchema, groupId, cookie),
  getBatchGroupDetails: (groupIds: number[]) =>
    callApi("get_batch_group_details", z.array(S.groupV2Schema), groupIds),
  getGroupRoles: (groupId: number) =>
    callApi("get_group_roles", S.groupRolesResponseSchema, groupId),
  getGroupGames: (groupId: number, cursor?: string, limit?: number) =>
    callApi(
      "get_group_games",
      S.groupGamesResponseSchema,
      groupId,
      cursor,
      limit,
    ),
  getUserGroupsFull: (userId: number) =>
    callApi(
      "get_user_groups_full",
      z.array(S.userGroupMembershipSchema),
      userId,
    ),
  getPendingGroupRequests: (cookie: string) =>
    callApi(
      "get_pending_group_requests",
      z.array(S.pendingGroupRequestSchema),
      cookie,
    ),
  getGroupSocialLinks: (cookie: string, groupId: number) =>
    callApi(
      "get_group_social_links",
      z.array(S.groupSocialLinkSchema),
      cookie,
      groupId,
    ),
  getGroupThumbnails: (groupIds: number[]) =>
    callApi("get_group_thumbnails", z.record(z.string(), z.string()), groupIds),
  getGroupWallPosts: (groupId: number, cursor?: string, limit?: number) =>
    callApi(
      "get_group_wall_posts",
      S.groupWallPostsResponseSchema,
      groupId,
      cursor,
      limit,
    ),
  getGroupMembers: (
    groupId: number,
    cursor?: string,
    limit?: number,
    roleId?: number,
  ) =>
    callApi(
      "get_group_members",
      z.union([S.groupMembersResponseSchema, S.groupRoleMembersResponseSchema]),
      groupId,
      cursor,
      limit,
      roleId,
    ),
  cancelPendingGroupRequest: (cookie: string, groupId: number) =>
    callApi(
      "cancel_pending_group_request",
      S.successResponseSchema,
      cookie,
      groupId,
    ),
  joinGroup: (cookie: string, groupId: number) =>
    callApi(
      "join_group",
      z
        .object({
          captchaChallengeId: z.string().optional(),
          success: z.boolean().optional(),
        })
        .passthrough(),
      cookie,
      groupId,
    ),
  leaveGroup: (cookie: string, groupId: number) =>
    callApi("leave_group", S.successResponseSchema, cookie, groupId),
  searchGroupStore: (
    groupId: number,
    keyword?: string,
    cursor?: string,
    limit?: number,
    cookie?: string,
  ) =>
    callApi(
      "search_group_store",
      S.groupStoreResponseSchema,
      groupId,
      keyword,
      cursor,
      limit,
      cookie,
    ),
};
