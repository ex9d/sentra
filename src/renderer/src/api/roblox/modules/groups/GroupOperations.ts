import type { OperationMap } from "@renderer/api/operation";
import { z } from "zod";
import { RobloxAuthService } from "../auth/RobloxAuthService";
import { RobloxUserService } from "../users/UserService";
import { RobloxGroupService } from "./GroupService";
export const groupsOperations = {
  get_group_details: {
    schema: z.tuple([z.number(), z.string().optional()]),
    execute: async (groupId, cookieRaw) => {
      const cookie = cookieRaw
        ? RobloxAuthService.extractCookie(cookieRaw)
        : undefined;
      return RobloxGroupService.getGroupDetails(groupId, cookie);
    },
  },
  get_batch_group_details: {
    schema: z.tuple([z.array(z.number())]),
    execute: async (groupIds) => {
      return RobloxGroupService.getBatchGroupDetails(groupIds);
    },
  },
  get_group_roles: {
    schema: z.tuple([z.number()]),
    execute: async (groupId) => {
      return RobloxGroupService.getGroupRoles(groupId);
    },
  },
  get_group_games: {
    schema: z.tuple([z.number(), z.string().optional(), z.number().optional()]),
    execute: async (groupId, cursor, limit) => {
      return RobloxGroupService.getGroupGames(groupId, cursor, limit);
    },
  },
  get_group_wall_posts: {
    schema: z.tuple([z.number(), z.string().optional(), z.number().optional()]),
    execute: async (groupId, cursor, limit) => {
      return RobloxGroupService.getGroupWallPosts(groupId, cursor, limit);
    },
  },
  get_group_members: {
    schema: z.tuple([
      z.number(),
      z.string().optional(),
      z.number().optional(),
      z.number().optional(),
    ]),
    execute: async (groupId, cursor, limit, roleId) => {
      return RobloxGroupService.getGroupMembers(groupId, cursor, limit, roleId);
    },
  },
  get_user_groups_full: {
    schema: z.tuple([z.number()]),
    execute: async (userId) => {
      return RobloxGroupService.getUserGroups(userId);
    },
  },
  get_pending_group_requests: {
    schema: z.tuple([z.string()]),
    execute: async (cookieRaw) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxGroupService.getPendingGroupRequests(cookie);
    },
  },
  get_group_social_links: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, groupId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxGroupService.getGroupSocialLinks(cookie, groupId);
    },
  },
  get_group_thumbnails: {
    schema: z.tuple([z.array(z.number())]),
    execute: async (groupIds) => {
      const thumbnailMap =
        await RobloxGroupService.getGroupThumbnails(groupIds);
      const result: Record<number, string> = {};
      thumbnailMap.forEach((url, id) => {
        result[id] = url;
      });
      return result;
    },
  },
  cancel_pending_group_request: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, groupId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxGroupService.cancelPendingRequest(cookie, groupId);
    },
  },
  join_group: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, groupId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxGroupService.joinGroup(cookie, groupId);
    },
  },
  leave_group: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, groupId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      const userData = await RobloxUserService.getAuthenticatedUser(cookie);
      return RobloxGroupService.leaveGroup(cookie, groupId, userData.id);
    },
  },
  search_group_store: {
    schema: z.tuple([
      z.number(),
      z.string().optional(),
      z.string().optional(),
      z.number().optional(),
      z.string().optional(),
    ]),
    execute: async (groupId, keyword, cursor, limit, cookie) => {
      return RobloxGroupService.searchGroupStore(
        groupId,
        keyword,
        cursor,
        limit,
        cookie,
      );
    },
  },
} satisfies OperationMap;
