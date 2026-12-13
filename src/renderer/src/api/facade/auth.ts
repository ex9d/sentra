import * as S from "@shared/ipc-schemas";
import { z } from "zod";
import { callApi, callVoidApi } from "../call";
export const authApi = {
  generateQuickLoginCode: () =>
    callApi("generate_quick_login_code", S.quickLoginCodeSchema),
  checkQuickLoginStatus: (code: string, privateKey: string) =>
    callApi(
      "check_quick_login_status",
      S.quickLoginStatusSchema,
      code,
      privateKey,
    ),
  completeQuickLogin: (code: string, privateKey: string) =>
    callApi("complete_quick_login", z.string(), code, privateKey),
  openRobloxLoginWindow: () => callApi("open_roblox_login_window", z.string()),
  openBrowserWithAccount: (accountId: string, url?: string) =>
    callVoidApi("open_browser_with_account", accountId, url),
  exportCookies: (accountIds: string[]) =>
    callApi("export_cookies", z.string(), accountIds),
};
