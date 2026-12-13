import * as S from "@shared/ipc-schemas";
import { z } from "zod";
import { callApi, callVoidApi } from "../call";
export const accountApi = {
  validateCookie: (cookie: string) =>
    callApi("validate_cookie", S.userSummarySchema, cookie),
  validateAndRefreshCookie: (cookie: string) =>
    callApi(
      "validate_refresh_cookie",
      z.object({ success: z.boolean(), message: z.string().optional() }),
      cookie,
    ),
  getCookieHealthStatus: (cookie: string) =>
    callApi(
      "get_cookie_health",
      z.object({
        isValid: z.boolean(),
        isExpiring: z.boolean(),
        daysUntilExpiry: z.number(),
        lastValidated: z.string().optional(),
      }),
      cookie,
    ),
  fetchAccountStats: (cookie: string) =>
    callApi("fetch_account_stats", S.accountStatsSchema, cookie),
  getAccountStatus: (cookie: string) =>
    callApi("get_account_status", S.presenceSchema.nullable(), cookie),
  getVoiceSettings: (cookie: string) =>
    callApi("get_voice_settings", S.voiceSettingsSchema.nullable(), cookie),
  getBatchAccountStatuses: (cookies: string[]) =>
    callApi("get_batch_account_statuses", S.batchAccountStatusSchema, cookies),
  getAccounts: () => callApi("get_accounts", z.array(S.accountSchema)),
  saveAccounts: (accounts: unknown[], expectedAccounts: unknown[]) =>
    callVoidApi("save_accounts", accounts, expectedAccounts),
  getDecryptedPassword: (accountId: string) =>
    callApi(
      "account_get_decrypted_password",
      z.object({ success: z.boolean(), password: z.string() }),
      accountId,
    ),
};
export const usersApi = {
  getUserByUsername: (username: string) =>
    callApi("get_user_by_username", S.userSummarySchema.nullable(), username),
  getAvatarUrlByUsername: (username: string) =>
    callApi(
      "get_avatar_url_by_username",
      z.object({ success: z.boolean(), url: z.string().optional() }),
      username,
    ),
  getExtendedUserDetails: (cookie: string, userId: number) =>
    callApi(
      "get_user_details_extended",
      S.extendedUserDetailsSchema,
      cookie,
      userId,
    ),
  getUserGroups: (userId: number) =>
    callApi("get_user_groups", z.array(z.any()), userId),
  getBatchUserDetails: (userIds: number[]) =>
    callApi(
      "get_batch_user_details",
      z.record(
        z.string(),
        z
          .object({ id: z.number(), name: z.string(), displayName: z.string() })
          .nullable(),
      ),
      userIds,
    ),
  getDetailedStats: (cookie: string, userId: number) =>
    callApi("get_detailed_stats", S.detailedStatsSchema, cookie, userId),
  getRobloxBadges: (cookie: string, userId: number) =>
    callApi("get_roblox_badges", z.array(z.any()), cookie, userId),
  getPlayerBadges: (
    cookie: string,
    userId: number,
    limit?: number,
    cursor?: string,
  ) => callApi("get_player_badges", z.any(), cookie, userId, limit, cursor),
  getPastUsernames: (cookie: string, userId: number) =>
    callApi("get_past_usernames", S.usernameHistorySchema, cookie, userId),
  getUserProfile: (cookie: string, userId: number) =>
    callApi("get_user_profile", S.userProfileResponseSchema, cookie, userId),
  getBatchJoinDates: (userIds: number[]) =>
    callApi(
      "get_batch_join_dates",
      z.record(z.string(), z.string().nullable()),
      userIds,
    ),
  setRobloxDisplayName: (cookie: string, newDisplayName: string) =>
    callApi(
      "set_roblox_display_name",
      z.object({
        success: z.boolean(),
        data: z.any().optional(),
        error: z.string().optional(),
      }),
      cookie,
      newDisplayName,
    ),
};
export const friendsApi = {
  getFriendsStatuses: (cookie: string, userIds: number[]) =>
    callApi("get_friends_statuses", z.array(S.presenceSchema), cookie, userIds),
  getUserPresence: (cookie: string, userId: number) =>
    callApi("get_user_presence", S.presenceSchema.nullable(), cookie, userId),
  getFriends: (cookie: string, targetUserId?: number, forceRefresh?: boolean) =>
    callApi(
      "get_friends",
      z.array(S.userPreviewSchema),
      cookie,
      targetUserId,
      forceRefresh,
    ),
  getFriendsPaged: (cookie: string, targetUserId: number, cursor?: string) =>
    callApi(
      "get_friends_paged",
      S.userCursorResultSchema,
      cookie,
      targetUserId,
      cursor,
    ),
  getFollowers: (cookie: string, targetUserId: number, cursor?: string) =>
    callApi(
      "get_followers",
      S.userCursorResultSchema,
      cookie,
      targetUserId,
      cursor,
    ),
  getFollowings: (cookie: string, targetUserId: number, cursor?: string) =>
    callApi(
      "get_followings",
      S.userCursorResultSchema,
      cookie,
      targetUserId,
      cursor,
    ),
  fetchFriendStats: (cookie: string, userId: string) =>
    callApi(
      "fetch_friend_stats",
      S.friendStatsSchema,
      cookie,
      parseInt(userId),
    ),
  sendFriendRequest: (cookie: string, targetUserId: number) =>
    callApi(
      "send_friend_request",
      S.captchaChallengeSchema,
      cookie,
      targetUserId,
    ),
  getFriendRequests: (cookie: string) =>
    callApi("get_friend_requests", z.array(S.userPreviewSchema), cookie),
  acceptFriendRequest: (cookie: string, requesterUserId: number) =>
    callApi(
      "accept_friend_request",
      S.successResponseSchema,
      cookie,
      requesterUserId,
    ),
  declineFriendRequest: (cookie: string, requesterUserId: number) =>
    callApi(
      "decline_friend_request",
      S.successResponseSchema,
      cookie,
      requesterUserId,
    ),
  unfriend: (cookie: string, targetUserId: number) =>
    callApi("unfriend", S.successResponseSchema, cookie, targetUserId),
  blockUser: (cookie: string, targetUserId: number) =>
    callApi("block_user", S.successResponseSchema, cookie, targetUserId),
};
