import { RequestError, request, safeRequest } from "@renderer/api/transport";
import {
  quickLoginCodeSchema,
  quickLoginStatusSchema,
} from "@shared/ipc-schemas/auth";
export class RobloxAuthService {
  static extractCookie(cookie: string): string {
    let cookieValue = cookie.trim();
    const match = cookieValue.match(/\.ROBLOSECURITY=([^;]+)/);
    if (match) {
      cookieValue = match[1];
    }
    return cookieValue;
  }
  static validateCookieFormat(cookie: string): void {
    if (/^sentra-(account|session):[A-Za-z0-9_-]+$/.test(cookie)) return;
    const expectedStart =
      "_|WARNING:-DO-NOT-SHARE-THIS.--Sharing-this-will-allow-someone-to-log-in-as-you-and-to-steal-your-ROBUX-and-items.|_";
    if (!cookie.startsWith(expectedStart)) {
      throw new Error(
        "Invalid cookie format. The cookie must start with the Roblox security warning.",
      );
    }
  }
  static async getCsrfToken(cookie: string): Promise<string> {
    try {
      await safeRequest({
        method: "POST",
        url: "https://auth.roblox.com/v2/login",
        cookie,
      });
      return "";
    } catch (error) {
      if (
        error instanceof RequestError &&
        error.statusCode === 403 &&
        error.headers
      ) {
        const token = error.headers["x-csrf-token"];
        if (typeof token === "string" && token) {
          return token;
        }
        if (
          Array.isArray(token) &&
          token.length > 0 &&
          typeof token[0] === "string"
        ) {
          return token[0];
        }
      }
      throw new Error("Failed to retrieve CSRF token");
    }
  }
  static async generateQuickLoginCode() {
    return request(quickLoginCodeSchema, {
      method: "POST",
      url: "https://apis.roblox.com/auth-token-service/v1/login/create",
      body: {},
    });
  }
  static async checkQuickLoginStatus(code: string, privateKey: string) {
    const url = "https://apis.roblox.com/auth-token-service/v1/login/status";
    const body = { code, privateKey };
    const attemptStatus = async (csrfToken?: string) => {
      const headers: Record<string, string> = {};
      if (csrfToken) {
        headers["x-csrf-token"] = csrfToken;
      }
      return request(quickLoginStatusSchema, {
        method: "POST",
        url,
        headers,
        body,
      });
    };
    try {
      return await attemptStatus();
    } catch (error) {
      if (error instanceof RequestError) {
        if (
          error.statusCode === 400 &&
          error.body &&
          (error.body === '"CodeInvalid"' ||
            error.body === "CodeInvalid" ||
            (typeof error.body === "string" &&
              error.body.includes("CodeInvalid")))
        ) {
          return { status: "CodeInvalid" };
        }
        if (error.statusCode === 403 && error.headers) {
          const token = error.headers["x-csrf-token"];
          if (token) {
            const csrfToken = Array.isArray(token)
              ? token[0]
              : (token as string);
            return await attemptStatus(csrfToken);
          }
        }
      }
      throw error;
    }
  }
}
