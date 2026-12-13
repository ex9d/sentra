import {
  isAllowedRobloxHost,
  request,
  RequestError,
  requestWithCsrf,
  safeFetchText,
} from "@renderer/api/transport";
import { avatarHeadshotSchema } from "@shared/ipc-schemas/avatar";
import {
  playerBadgeSchema,
  robloxBadgeSchema,
  userGroupRoleSchema,
  usernameHistorySchema,
  userPresenceResponseSchema,
  userProfileResponseSchema,
  userSummarySchema,
  voiceSettingsSchema,
  type UserProfileResponse,
} from "@shared/ipc-schemas/user";
import { z } from "zod";
export class RobloxUserService {
  private static appendQueryParam(
    url: string,
    key: string,
    value: string,
  ): string {
    const separator = url.includes("?") ? "&" : "?";
    return `${url}${separator}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
  }
  static async getAuthenticatedUser(cookie: string) {
    return await request(userSummarySchema, {
      url: "https://users.roblox.com/v1/users/authenticated",
      cookie,
    });
  }
  static async getBirthdate(cookie: string): Promise<{
    birthMonth: number;
    birthDay: number;
    birthYear: number;
  } | null> {
    try {
      const response = await request(z.any(), {
        url: "https://accountinformation.roblox.com/v1/birthdate",
        cookie,
      });
      if (response && response.birthYear) {
        return {
          birthMonth: response.birthMonth,
          birthDay: response.birthDay,
          birthYear: response.birthYear,
        };
      }
      return null;
    } catch (e) {
      console.warn("[RobloxUserService] Failed to get birthdate:", e);
      return null;
    }
  }
  static async getAvatarUrl(userId: string | number): Promise<string> {
    const numeric = typeof userId === "number" ? userId : Number(userId);
    if (!Number.isFinite(numeric)) {
      throw new Error(`Invalid userId: ${userId}`);
    }
    const map = await RobloxUserService.getBatchUserAvatarHeadshots(
      [numeric],
      "420x420",
    );
    const url = map.get(numeric);
    if (url) return url;
    throw new Error("No avatar URL found in response");
  }
  static async getBatchUserAvatarHeadshots(
    userIds: number[],
    size: string = "420x420",
    cookie?: string,
  ): Promise<Map<number, string | null>> {
    const resultMap = new Map<number, string | null>();
    if (userIds.length === 0) {
      return resultMap;
    }
    const uniqueIds = Array.from(
      new Set(
        userIds.filter((id) => typeof id === "number" && Number.isFinite(id)),
      ),
    );
    if (uniqueIds.length === 0) {
      return resultMap;
    }
    const BATCH_LIMIT = 100;
    const chunks: number[][] = [];
    for (let i = 0; i < uniqueIds.length; i += BATCH_LIMIT) {
      chunks.push(uniqueIds.slice(i, i + BATCH_LIMIT));
    }
    const thumbnailBatchSchema = z.object({
      data: z.array(
        z.object({
          targetId: z.number(),
          state: z.string(),
          imageUrl: z.string().nullable().optional(),
          version: z.string().nullable().optional(),
        }),
      ),
    });
    const fetchChunk = async (chunkIds: number[]): Promise<void> => {
      const requests = chunkIds.map((id) => ({
        requestId: `user_${id}`,
        targetId: id,
        type: "AvatarHeadShot",
        size,
        format: "png",
        isCircular: false,
      }));
      try {
        const response = await request(thumbnailBatchSchema, {
          method: "POST",
          url: "https://thumbnails.roblox.com/v1/batch",
          headers: {
            "Content-Type": "application/json",
          },
          body: requests,
          cookie,
        });
        if (response.data) {
          response.data.forEach((entry) => {
            if (entry.state === "Completed" && entry.imageUrl) {
              const cacheBusted = entry.version
                ? RobloxUserService.appendQueryParam(
                    entry.imageUrl,
                    "v",
                    entry.version,
                  )
                : entry.imageUrl;
              resultMap.set(entry.targetId, cacheBusted);
            } else {
              resultMap.set(entry.targetId, null);
            }
          });
        }
      } catch (error: any) {
        console.error(
          "[RobloxUserService] Failed to fetch batch user avatars for chunk:",
          error,
        );
        chunkIds.forEach((id) => resultMap.set(id, null));
      }
    };
    for (const chunk of chunks) {
      await fetchChunk(chunk);
    }
    return resultMap;
  }
  static async getAccountStats(cookie: string, userId: number) {
    const countSchema = z.object({ count: z.number() });
    const currencySchema = z.object({ robux: z.number() });
    const results = await Promise.allSettled([
      request(countSchema, {
        url: `https://friends.roblox.com/v1/users/${userId}/followers/count`,
      }),
      request(countSchema, {
        url: `https://friends.roblox.com/v1/users/${userId}/followings/count`,
      }),
      request(countSchema, {
        url: `https://friends.roblox.com/v1/users/${userId}/friends/count`,
      }),
      request(currencySchema, {
        url: `https://economy.roblox.com/v1/users/${userId}/currency`,
        cookie,
      }),
    ]);
    const getResult = <T>(
      result: PromiseSettledResult<T>,
      defaultValue: T,
    ): T => {
      return result.status === "fulfilled" ? result.value : defaultValue;
    };
    const followers = getResult(results[0], { count: 0 });
    const following = getResult(results[1], { count: 0 });
    const friends = getResult(results[2], { count: 0 });
    const currency = getResult(results[3], { robux: 0 });
    return {
      followerCount: followers?.count ?? 0,
      followingCount: following?.count ?? 0,
      friendCount: friends?.count ?? 0,
      robuxBalance: currency?.robux ?? 0,
      userId: userId,
    };
  }
  static async getPresence(cookie: string, userId: number) {
    const result = await requestWithCsrf(userPresenceResponseSchema, {
      method: "POST",
      url: "https://presence.roblox.com/v1/presence/users",
      cookie,
      body: { userIds: [userId] },
    });
    if (result.userPresences.length > 0) {
      return result.userPresences[0];
    }
    return null;
  }
  static async getVoiceSettings(cookie: string) {
    return request(voiceSettingsSchema, {
      url: "https://voice.roblox.com/v1/settings",
      cookie,
    });
  }
  static async getBatchAccountStatuses(cookies: string[]): Promise<
    Map<
      string,
      {
        userId: number;
        presence: any;
      } | null
    >
  > {
    const result = new Map<
      string,
      {
        userId: number;
        presence: any;
      } | null
    >();
    if (cookies.length === 0) {
      return result;
    }
    const cookieToUserId = new Map<string, number>();
    const userIds: number[] = [];
    let firstValidCookie: string | null = null;
    for (const cookie of cookies) {
      try {
        const user = await this.getAuthenticatedUser(cookie);
        cookieToUserId.set(cookie, user.id);
        userIds.push(user.id);
        if (!firstValidCookie) {
          firstValidCookie = cookie;
        }
      } catch (e) {
        result.set(cookie, null);
      }
    }
    if (userIds.length > 0 && firstValidCookie) {
      try {
        const chunkSize = 100;
        const presenceMap = new Map<number, any>();
        for (let i = 0; i < userIds.length; i += chunkSize) {
          const chunk = userIds.slice(i, i + chunkSize);
          const presenceResult = await requestWithCsrf(
            userPresenceResponseSchema,
            {
              method: "POST",
              url: "https://presence.roblox.com/v1/presence/users",
              cookie: firstValidCookie,
              body: { userIds: chunk },
            },
          );
          if (presenceResult.userPresences) {
            presenceResult.userPresences.forEach((presence: any) => {
              presenceMap.set(presence.userId, presence);
            });
          }
        }
        for (const [cookie, userId] of cookieToUserId.entries()) {
          const presence = presenceMap.get(userId) || null;
          result.set(cookie, { userId, presence });
        }
      } catch (error) {
        console.error("Failed to batch get presences:", error);
        for (const [cookie] of cookieToUserId.entries()) {
          result.set(cookie, null);
        }
      }
    }
    return result;
  }
  static async getBatchPresences(cookie: string, userIds: number[]) {
    if (userIds.length === 0) return [];
    const chunkSize = 100;
    const chunks = Array.from(
      { length: Math.ceil(userIds.length / chunkSize) },
      (_, i) => userIds.slice(i * chunkSize, i * chunkSize + chunkSize),
    );
    const allPresences: any[] = [];
    const fetchChunk = async (chunkIds: number[]) => {
      try {
        const result = await requestWithCsrf(userPresenceResponseSchema, {
          method: "POST",
          url: "https://presence.roblox.com/v1/presence/users",
          cookie,
          body: { userIds: chunkIds },
        });
        return result.userPresences || [];
      } catch (error: any) {
        console.error("Failed to fetch presence chunk:", error);
        return [];
      }
    };
    for (const chunk of chunks) {
      const chunkResult = await fetchChunk(chunk);
      allPresences.push(...chunkResult);
    }
    return allPresences;
  }
  static async getUserByUsername(username: string) {
    const userSearchResponseSchema = z.object({
      data: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          displayName: z.string(),
        }),
      ),
    });
    const result = await request(userSearchResponseSchema, {
      url: `https://users.roblox.com/v1/usernames/users`,
      method: "POST",
      body: {
        usernames: [username],
        excludeBannedUsers: false,
      },
    });
    if (result.data && result.data.length > 0) {
      const user = result.data[0];
      return {
        id: user.id,
        name: user.name,
        displayName: user.displayName,
      };
    }
    return null;
  }
  static async getUserGroups(userId: number) {
    const groupRolesResponseSchema = z.object({
      data: z.array(userGroupRoleSchema),
    });
    const result = await request(groupRolesResponseSchema, {
      url: `https://groups.roblox.com/v1/users/${userId}/groups/roles`,
    });
    return result.data;
  }
  static async getExtendedUserDetails(cookie: string, userId: number) {
    const [premiumData, avatarThumbnail] = await Promise.all([
      request(
        z.union([
          z.boolean(),
          z.object({
            isPremium: z.boolean().optional(),
            isEligibleForPremiumFeatures: z.boolean().optional(),
            premium: z.boolean().optional(),
          }),
        ]),
        {
          url: `https://premiumfeatures.roblox.com/v1/users/${userId}/validate-membership`,
          cookie,
        },
      ).catch(() => false),
      request(z.object({ data: z.array(avatarHeadshotSchema) }), {
        url: `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${userId}&size=720x720&format=Png&isCircular=false`,
        cookie,
      }).catch(() => ({ data: [] })),
    ]);
    const isPremium = (() => {
      if (typeof premiumData === "boolean") {
        return premiumData;
      }
      if (premiumData && typeof premiumData === "object") {
        const payload = premiumData as Record<string, unknown>;
        if (typeof payload.isPremium === "boolean") return payload.isPremium;
        if (typeof payload.isEligibleForPremiumFeatures === "boolean")
          return payload.isEligibleForPremiumFeatures;
        if (typeof payload.premium === "boolean") return payload.premium;
      }
      return false;
    })();
    const avatarImageUrl =
      avatarThumbnail.data && avatarThumbnail.data[0]
        ? avatarThumbnail.data[0].imageUrl
        : null;
    return {
      isPremium,
      isAdmin: false,
      avatarImageUrl,
    };
  }
  static async getAssetContent(url: string): Promise<string> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new RequestError(`Invalid asset URL: ${url}`);
    }
    if (parsed.protocol !== "https:" || !isAllowedRobloxHost(parsed.host)) {
      throw new RequestError(`Refusing to fetch asset from ${parsed.host}`);
    }
    return safeFetchText(parsed.toString());
  }
  static async getDetailedStats(_cookie: string, userId: number) {
    const userDetails = await request(
      z.object({
        created: z.string(),
        description: z.string(),
      }),
      {
        url: `https://users.roblox.com/v1/users/${userId}`,
      },
    );
    const groups = await this.getUserGroups(userId);
    const games = await request(
      z.object({
        data: z.array(
          z.object({
            placeVisits: z.number().optional(),
          }),
        ),
      }),
      {
        url: `https://games.roblox.com/v2/users/${userId}/games?accessFilter=2&limit=50&sortOrder=Desc`,
      },
    );
    let placeVisits = 0;
    if (games && games.data) {
      games.data.forEach((game: any) => {
        placeVisits += game.placeVisits || 0;
      });
    }
    return {
      joinDate: userDetails.created,
      description: userDetails.description,
      groupCount: groups ? groups.length : 0,
      placeVisits,
    };
  }
  static async getRobloxBadges(cookie: string, userId: number) {
    return request(z.array(robloxBadgeSchema), {
      url: `https://accountinformation.roblox.com/v1/users/${userId}/roblox-badges`,
      cookie,
    });
  }
  static async getPlayerBadges(
    cookie: string,
    userId: number,
    limit: number = 10,
    cursor?: string,
  ) {
    return request(
      z.object({
        data: z.array(playerBadgeSchema),
        nextPageCursor: z.string().nullable(),
        previousPageCursor: z.string().nullable(),
      }),
      {
        url: `https://badges.roblox.com/v1/users/${userId}/badges?limit=${limit}&sortOrder=Desc${cursor ? `&cursor=${cursor}` : ""}`,
        cookie,
      },
    );
  }
  static async getPastUsernames(_cookie: string, userId: number) {
    try {
      return await request(usernameHistorySchema, {
        url: `https://users.roblox.com/v1/users/${userId}/username-history?limit=100&sortOrder=Desc`,
      });
    } catch (e: any) {
      if (e.statusCode === 429) {
        console.warn(
          `Rate limit hit for past usernames (user ${userId}). Returning empty list.`,
        );
        return { data: [] };
      }
      throw e;
    }
  }
  static async blockUser(cookie: string, targetUserId: number) {
    await requestWithCsrf(z.object({}).passthrough(), {
      method: "POST",
      url: `https://accountsettings.roblox.com/v1/users/${targetUserId}/block`,
      cookie,
    });
    return { success: true };
  }
  static async getBatchJoinDates(
    userIds: number[],
  ): Promise<Map<number, string | null>> {
    const resultMap = new Map<number, string | null>();
    if (userIds.length === 0) return resultMap;
    const uniqueIds = Array.from(
      new Set(
        userIds.filter((id) => typeof id === "number" && Number.isFinite(id)),
      ),
    );
    if (uniqueIds.length === 0) return resultMap;
    const BATCH_LIMIT = 100;
    const chunks: number[][] = [];
    for (let i = 0; i < uniqueIds.length; i += BATCH_LIMIT) {
      chunks.push(uniqueIds.slice(i, i + BATCH_LIMIT));
    }
    const batchSchema = z.object({
      data: z.array(
        z.object({
          id: z.number(),
          created: z.string().optional(),
        }),
      ),
    });
    const fetchChunk = async (chunkIds: number[]): Promise<void> => {
      try {
        const response = await request(batchSchema, {
          method: "POST",
          url: "https://users.roblox.com/v1/users",
          body: { userIds: chunkIds, excludeBannedUsers: false },
        });
        if (response.data) {
          response.data.forEach((user) => {
            resultMap.set(user.id, user.created ?? null);
          });
        }
        chunkIds.forEach((id) => {
          if (!resultMap.has(id)) resultMap.set(id, null);
        });
      } catch (error: any) {
        console.error(
          "[RobloxUserService] Failed to fetch batch join dates:",
          error,
        );
        chunkIds.forEach((id) => resultMap.set(id, null));
      }
    };
    await Promise.all(chunks.map((chunk) => fetchChunk(chunk)));
    return resultMap;
  }
  static async getBatchUserDetails(userIds: number[]): Promise<
    Map<
      number,
      {
        id: number;
        name: string;
        displayName: string;
      } | null
    >
  > {
    const resultMap = new Map<
      number,
      {
        id: number;
        name: string;
        displayName: string;
      } | null
    >();
    if (userIds.length === 0) {
      return resultMap;
    }
    const uniqueIds = Array.from(
      new Set(
        userIds.filter((id) => typeof id === "number" && Number.isFinite(id)),
      ),
    );
    if (uniqueIds.length === 0) {
      return resultMap;
    }
    const BATCH_LIMIT = 100;
    const chunks: number[][] = [];
    for (let i = 0; i < uniqueIds.length; i += BATCH_LIMIT) {
      chunks.push(uniqueIds.slice(i, i + BATCH_LIMIT));
    }
    const batchUserSchema = z.object({
      data: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          displayName: z.string(),
        }),
      ),
    });
    const fetchChunk = async (chunkIds: number[]): Promise<void> => {
      try {
        const response = await request(batchUserSchema, {
          method: "POST",
          url: "https://users.roblox.com/v1/users",
          body: { userIds: chunkIds, excludeBannedUsers: false },
        });
        if (response.data) {
          response.data.forEach((user) => {
            resultMap.set(user.id, {
              id: user.id,
              name: user.name,
              displayName: user.displayName,
            });
          });
        }
        chunkIds.forEach((id) => {
          if (!resultMap.has(id)) {
            resultMap.set(id, null);
          }
        });
      } catch (error: any) {
        console.error(
          "[RobloxUserService] Failed to fetch batch user details for chunk:",
          error,
        );
        chunkIds.forEach((id) => resultMap.set(id, null));
      }
    };
    await Promise.all(chunks.map((chunk) => fetchChunk(chunk)));
    return resultMap;
  }
  static async getUserProfile(
    cookie: string,
    userId: number,
  ): Promise<UserProfileResponse> {
    const requestBody = {
      profileId: String(userId),
      profileType: "User",
      components: [
        { component: "UserProfileHeader" },
        { component: "About" },
        { component: "CurrentlyWearing" },
        { component: "FavoriteExperiences" },
        { component: "Friends" },
        { component: "Collections" },
        { component: "RobloxBadges" },
        { component: "PlayerBadges" },
        { component: "Statistics" },
      ],
      includeComponentOrdering: true,
    };
    return await request(userProfileResponseSchema, {
      method: "POST",
      url: "https://apis.roblox.com/profile-platform-api/v1/profiles/get",
      headers: {
        "Content-Type": "application/json",
      },
      body: requestBody,
      cookie,
    });
  }
}
