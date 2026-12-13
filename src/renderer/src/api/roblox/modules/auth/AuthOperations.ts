import type { OperationMap } from "@renderer/api/operation";
import { z } from "zod";
import { RobloxUserService } from "../users/UserService";
import { RobloxAuthService } from "./RobloxAuthService";
export const authOperations = {
  validate_cookie: {
    schema: z.tuple([z.string()]),
    execute: async (cookieRaw) => {
      const cookie = RobloxAuthService.extractCookie(cookieRaw);
      RobloxAuthService.validateCookieFormat(cookie);
      const userData = await RobloxUserService.getAuthenticatedUser(cookie);
      try {
        const detailed = await RobloxUserService.getDetailedStats(
          cookie,
          userData.id,
        );
        const birthdate = await RobloxUserService.getBirthdate(cookie);
        let age: number | undefined;
        if (birthdate) {
          const today = new Date();
          age = today.getFullYear() - birthdate.birthYear;
          if (
            today.getMonth() + 1 < birthdate.birthMonth ||
            (today.getMonth() + 1 === birthdate.birthMonth &&
              today.getDate() < birthdate.birthDay)
          ) {
            age--;
          }
        }
        return { ...userData, created: detailed.joinDate, age };
      } catch (e) {
        console.warn(
          "Failed to fetch detailed stats or birthdate during validation",
          e,
        );
        return userData;
      }
    },
  },
  generate_quick_login_code: {
    schema: z.tuple([]),
    execute: async () => {
      return RobloxAuthService.generateQuickLoginCode();
    },
  },
  check_quick_login_status: {
    schema: z.tuple([z.string(), z.string()]),
    execute: async (code, privateKey) => {
      return RobloxAuthService.checkQuickLoginStatus(code, privateKey);
    },
  },
} satisfies OperationMap;
