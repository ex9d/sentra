import type { OperationMap } from "@renderer/api/operation";
import { z } from "zod";
import { RobloxAuthService } from "../auth/RobloxAuthService";
import { RobloxUserService } from "../users/UserService";
import { RobloxFriendService } from "./FriendService";
export const friendsOperations = {
  get_friends: {
    schema: z.tuple([
      z.string(),
      z.number().optional(),
      z.boolean().optional(),
    ]),
    execute: async (cookieRaw, targetUserId, forceRefresh) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      const userId =
        targetUserId ||
        (await RobloxUserService.getAuthenticatedUser(cookie)).id;
      return RobloxFriendService.getFriends(
        cookie,
        userId,
        forceRefresh || false,
      );
    },
  },
  get_friends_paged: {
    schema: z.tuple([z.string(), z.number(), z.string().optional()]),
    execute: async (cookieRaw, targetUserId, cursor) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxFriendService.getFriendsPaged(cookie, targetUserId, cursor);
    },
  },
  get_followers: {
    schema: z.tuple([z.string(), z.number(), z.string().optional()]),
    execute: async (cookieRaw, targetUserId, cursor) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxFriendService.getFollowers(cookie, targetUserId, cursor);
    },
  },
  get_followings: {
    schema: z.tuple([z.string(), z.number(), z.string().optional()]),
    execute: async (cookieRaw, targetUserId, cursor) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxFriendService.getFollowings(cookie, targetUserId, cursor);
    },
  },
  fetch_friend_stats: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, userId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxFriendService.getFriendStats(cookie, userId);
    },
  },
  send_friend_request: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, targetUserId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxFriendService.sendFriendRequest(cookie, targetUserId);
    },
  },
  get_friend_requests: {
    schema: z.tuple([z.string()]),
    execute: async (cookieRaw) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxFriendService.getFriendRequests(cookie);
    },
  },
  accept_friend_request: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, requesterUserId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxFriendService.acceptFriendRequest(cookie, requesterUserId);
    },
  },
  decline_friend_request: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, requesterUserId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxFriendService.declineFriendRequest(cookie, requesterUserId);
    },
  },
  unfriend: {
    schema: z.tuple([z.string(), z.number()]),
    execute: async (cookieRaw, targetUserId) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      return RobloxFriendService.unfriend(cookie, targetUserId);
    },
  },
} satisfies OperationMap;
