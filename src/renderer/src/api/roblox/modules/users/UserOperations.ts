import type { OperationMap } from "@renderer/api/operation";
import { z } from "zod";
import { AccountSettingsService } from "../accountSettings/AccountSettingsService";
import { RobloxAuthService } from "../auth/RobloxAuthService";
import { RobloxUserService } from "./UserService";
export const usersOperations = {
  get_avatar_url: {
    schema: z.tuple([z.string()]),
    execute: async (userId) => {
      return RobloxUserService.getAvatarUrl(userId);
    },
  },
  get_batch_user_avatars: {
    schema: z.tuple([
      z.array(z.number()),
      z.string().optional(),
      z.string().optional(),
    ]),
    execute: async (userIds, size, cookie) => {
      const resultMap = await RobloxUserService.getBatchUserAvatarHeadshots(
        userIds,
        size || "420x420",
        cookie,
      );
      const resultObj: Record<number, string | null> = {};
      for (const [userId, url] of resultMap.entries()) {
        resultObj[userId] = url;
      }
      return resultObj;
    },
  },
  get_asset_content: {
    schema: z.tuple([z.string()]),
    execute: async (url) => {
      return RobloxUserService.getAssetContent(url);
    },
  },
  fetch_account_stats: {
    schema: z.tuple([z.string()]),
    execute: async (cookieRaw) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      const authData = await RobloxUserService.getAuthenticatedUser(cookie);
      return RobloxUserService.getAccountStats(cookie, authData.id);
    },
  },
  get_account_status: {
    schema: z.tuple([z.string()]),
    execute: async (cookieRaw) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      const authData = await RobloxUserService.getAuthenticatedUser(cookie);
      return RobloxUserService.getPresence(cookie, authData.id);
    },
  },
  get_voice_settings: {
    schema: z.tuple([z.string()]),
    execute: async (cookieRaw) => {
      try {
        const cookie = RobloxAuthService.extractCookie(cookieRaw);
        return await RobloxUserService.getVoiceSettings(cookie);
      } catch (err: any) {
        const status = err?.statusCode ?? err?.response?.status;
        if (status === 401 || status === 403) {
          return null;
        }
        throw err;
      }
    },
  },
  set_roblox_display_name: {
    schema: z.tuple([z.string(), z.string()]),
    execute: async (cookieRaw, newDisplayName) => {
      try {
        const cookie = RobloxAuthService.extractCookie(cookieRaw);
        const authData = await RobloxUserService.getAuthenticatedUser(cookie);
        if (!authData || !authData.id) {
          throw new Error(
            "Could not resolve authenticated user identity from cookie session.",
          );
        }
        return await AccountSettingsService.updateDisplayName(
          cookie,
          authData.id,
          newDisplayName,
        );
      } catch (err: any) {
        console.error(
          "[UserController] Failed live platform synchronization:",
          err,
        );
        return {
          success: false,
          error: err?.message || "Network request failed",
        };
      }
    },
  },
  get_batch_account_statuses: {
    schema: z.tuple([z.array(z.string())]),
    execute: async (cookieRaws) => {
      const cookieMap = new Map<string, string>();
      const extractedCookies: string[] = [];
      for (const cookieRaw of cookieRaws) {
        const extracted = RobloxAuthService.extractCookie(cookieRaw);
        cookieMap.set(cookieRaw, extracted);
        extractedCookies.push(extracted);
      }
      const results =
        await RobloxUserService.getBatchAccountStatuses(extractedCookies);
      const resultObj: Record<
        string,
        {
          userId: number;
          presence: any;
        } | null
      > = {};
      for (const [originalCookie] of cookieMap.entries()) {
        const extractedCookie = cookieMap.get(originalCookie)!;
        const data = results.get(extractedCookie) || null;
        resultObj[originalCookie] = data;
      }
      return resultObj;
    },
  },
  get_friends_statuses: {
    schema: z.tuple([z.string(), z.array(z.number())]),
    execute: async (cookieRaw, userIds) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxUserService.getBatchPresences(cookie, userIds);
    },
  },
  get_user_presence: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, userId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxUserService.getPresence(cookie, userId);
    },
  },
  get_user_by_username: {
    schema: z.tuple([z.string()]),
    execute: async (username) => {
      return RobloxUserService.getUserByUsername(username);
    },
  },
  get_avatar_url_by_username: {
    schema: z.tuple([z.string()]),
    execute: async (username) => {
      try {
        const user = await RobloxUserService.getUserByUsername(username);
        if (!user) {
          return { success: false, url: "" };
        }
        const avatarUrl = await RobloxUserService.getAvatarUrl(user.id);
        return { success: true, url: avatarUrl };
      } catch (err) {
        console.error(
          "[UserController] Failed to get avatar URL for username:",
          username,
          err,
        );
        return { success: false, url: "" };
      }
    },
  },
  get_user_details_extended: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, userId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxUserService.getExtendedUserDetails(cookie, userId);
    },
  },
  get_user_groups: {
    schema: z.tuple([z.number()]),
    execute: async (userId) => {
      return RobloxUserService.getUserGroups(userId);
    },
  },
  get_batch_user_details: {
    schema: z.tuple([z.array(z.number())]),
    execute: async (userIds) => {
      const resultMap = await RobloxUserService.getBatchUserDetails(userIds);
      const resultObj: Record<
        number,
        {
          id: number;
          name: string;
          displayName: string;
        } | null
      > = {};
      for (const [userId, details] of resultMap.entries()) {
        resultObj[userId] = details;
      }
      return resultObj;
    },
  },
  get_batch_join_dates: {
    schema: z.tuple([z.array(z.number())]),
    execute: async (userIds) => {
      const resultMap = await RobloxUserService.getBatchJoinDates(userIds);
      const resultObj: Record<number, string | null> = {};
      for (const [userId, date] of resultMap.entries()) {
        resultObj[userId] = date;
      }
      return resultObj;
    },
  },
  get_detailed_stats: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, userId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxUserService.getDetailedStats(cookie, userId);
    },
  },
  get_roblox_badges: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, userId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxUserService.getRobloxBadges(cookie, userId);
    },
  },
  get_player_badges: {
    schema: z.tuple([
      z.string(),
      z.number(),
      z.number().optional(),
      z.string().optional(),
    ]),
    execute: async (cookieRaw, userId, limit, cursor) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxUserService.getPlayerBadges(cookie, userId, limit, cursor);
    },
  },
  get_past_usernames: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, userId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxUserService.getPastUsernames(cookie, userId);
    },
  },
  block_user: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, targetUserId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxUserService.blockUser(cookie, targetUserId);
    },
  },
  get_user_profile: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, userId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxUserService.getUserProfile(cookie, userId);
    },
  },
} satisfies OperationMap;
