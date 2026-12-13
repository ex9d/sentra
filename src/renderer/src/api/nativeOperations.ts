import { configOperations, type NativeOperationMap } from "./configOperations";
import {
  accountIdFromReference,
  readGameLookupCookie,
  readConfig,
} from "./data";
import { downloadAsset3d, saveRemoteAsset } from "./downloads";
import { invokeNative, NativeError } from "./native";
import { RobloxGameService } from "./roblox/modules/games/GameService";
import { RobloxUserService } from "./roblox/modules/users/UserService";
import { exportAccountCookies, revealAccountPassword } from "./secrets";
import { sessionOperations } from "./sessionOperations";
const unavailable = (feature: string): never => {
  throw new NativeError({ code: "UNAVAILABLE", message: feature });
};
const logCommand = (
  action: "list" | "read" | "delete" | "deleteAll" | "open",
  filename?: string,
) => invokeNative("logs_command", { action, filename });
const pickFile = async (
  purpose: "installation" | "backupImport" | "backupExport",
) => (await invokeNative("file_pick", { purpose })) ?? "";
export const nativeOperations: NativeOperationMap = {
  ...configOperations,
  ...sessionOperations,
  focus_window: () => invokeNative("system_focus", {}),
  tile_game_windows: (config: {
    pattern?: "grid" | "rows" | "columns" | "cascade";
    spacing?: number;
    columns?: number;
    width?: number;
    height?: number;
  }) => invokeNative("window_command", { action: "tile", ...config }),
  get_logs: () => logCommand("list"),
  get_log_content: (filename: string) => logCommand("read", filename),
  delete_log: (filename: string) => logCommand("delete", filename),
  delete_all_logs: () => logCommand("deleteAll"),
  open_log_file: (filename: string) => logCommand("open", filename),
  open_roblox_login_window: () => invokeNative("roblox_login", {}),
  open_browser_with_account: (accountId: string, url?: string) =>
    invokeNative("roblox_browser", { accountId, url }),
  complete_quick_login: (code: string, privateKey: string) =>
    invokeNative("quick_login_complete", { code, privateKey }),
  export_cookies: exportAccountCookies,
  account_get_decrypted_password: async (accountId: string) => ({
    success: true,
    password: await revealAccountPassword(accountId),
  }),
  validate_refresh_cookie: async (credential: string) => {
    try {
      await RobloxUserService.getAuthenticatedUser(credential);
      return { success: true };
    } catch (error) {
      if (
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 401
      )
        return { success: false, message: "Roblox rejected the saved session" };
      throw error;
    }
  },
  get_cookie_health: async (credential: string) => {
    const results = await invokeNative("account_health", {
      accountIds: [accountIdFromReference(credential)],
    });
    if (!["valid", "invalid"].includes(results[0]?.status))
      throw new Error("Roblox could not verify this session. Try again later.");
    return {
      isValid: results[0].status === "valid",
      isExpiring: false,
      daysUntilExpiry: -1,
      lastValidated: new Date(results[0].checkedAt).toISOString(),
    };
  },
  get_recently_played_games: async () => {
    const placeIds = await invokeNative("recent_places", {});
    if (!placeIds.length) return [];
    return RobloxGameService.getGamesByPlaceIds(
      placeIds,
      await readGameLookupCookie(),
    );
  },
  download_asset_3d: downloadAsset3d,
  save_game_image: (url: string, name: string) =>
    saveRemoteAsset(
      url,
      `${name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120)}.png`,
    ),
  get_catalog_db_status: () =>
    invokeNative("catalog_query", { operation: "status" }),
  download_catalog_db: async () => {
    await invokeNative("catalog_query", { operation: "count" });
    return {
      success: true,
      message: "The searchable catalog is bundled with Sentra",
    };
  },
  get_all_catalog_items: () =>
    invokeNative("catalog_query", { operation: "all" }),
  search_catalog_db: (query: string, limit?: number, offset?: number) =>
    invokeNative("catalog_query", {
      operation: "search",
      query,
      limit,
      offset,
    }),
  get_catalog_item_by_id: (identifier: number) =>
    invokeNative("catalog_query", { operation: "item", ids: [identifier] }),
  get_catalog_item_count: () =>
    invokeNative("catalog_query", { operation: "count" }),
  get_sales_data: async (identifier: number) =>
    (
      (await invokeNative("catalog_query", {
        operation: "sales",
        ids: [identifier],
      })) as Record<string, number>
    )[identifier] ?? 0,
  get_batch_sales_data: (ids: number[]) =>
    invokeNative("catalog_query", { operation: "sales", ids }),
  create_backup: (
    accounts: {
      id: string;
    }[],
    password: string,
    path?: string,
  ) =>
    invokeNative("backup_export", {
      accountIds: accounts.map((account) => account.id),
      password,
      path,
    }),
  restore_backup: (path: string, password: string) =>
    invokeNative("backup_import", { path, password }),
  select_installation_directory: () => pickFile("installation"),
  pick_backup_file: () => pickFile("backupImport"),
  choose_backup_location: () => pickFile("backupExport"),
  pick_customization_file: (purpose: "font" | "cursor") =>
    invokeNative("file_pick", { purpose }),
  detect_default_installations: () =>
    invokeNative("installation_command", { action: "list" }),
  get_fflags: (path: string) =>
    invokeNative("installation_command", { action: "getFlags", path }),
  set_fflags: async (path: string, flags: unknown) => {
    await invokeNative("installation_command", {
      action: "setFlags",
      path,
      flags,
    });
  },
  open_roblox_folder: async (path: string) => {
    await invokeNative("installation_command", { action: "open", path });
  },
  install_font: async (path: string, source: string) => {
    await invokeNative("installation_command", {
      action: "customizeFont",
      path,
      source,
    });
  },
  install_cursor: async (path: string, source: string) => {
    await invokeNative("installation_command", {
      action: "customizeCursor",
      path,
      source,
    });
  },
  get_deploy_history: async () =>
    Object.fromEntries(
      (await invokeNative("installation_versions", {})).map((version) => [
        version.binaryType,
        [version.upload.replace(/^version-/, "")],
      ]),
    ),
  verify_roblox_files: () =>
    unavailable(
      "Integrity verification requires a trusted Roblox version manifest; executable detection is not an integrity check",
    ),
  updater_get_state: () => invokeNative("system_info", { kind: "updater" }),
  updater_check: () => invokeNative("system_info", { kind: "updater" }),
  updater_download: () =>
    unavailable(
      "Signed Sentra update distribution is not configured. Install from the project's trusted releases.",
    ),
  updater_install: () =>
    unavailable(
      "Signed Sentra update distribution is not configured. Install from the project's trusted releases.",
    ),
  net_log_get_status: () => invokeNative("network_log", { action: "status" }),
  net_log_get_log_path: () => invokeNative("network_log", { action: "path" }),
  net_log_start: () => invokeNative("network_log", { action: "start" }),
  net_log_stop: () => invokeNative("network_log", { action: "stop" }),
  discord_rpc_enable: () =>
    invokeNative("discord_command", { action: "enable" }),
  discord_rpc_disable: async () => {
    await invokeNative("discord_command", { action: "disable" });
  },
  discord_rpc_get_state: () =>
    invokeNative("discord_command", { action: "state" }),
  discord_rpc_is_enabled: async () =>
    Boolean((await readConfig<Record<string, unknown>>("discord")).enabled),
  discord_rpc_set_tab: async (value: string | null) => {
    await invokeNative("discord_command", { action: "tab", value });
  },
  discord_rpc_set_status_mode: async (value: string) => {
    await invokeNative("discord_command", { action: "mode", value });
  },
  discord_rpc_set_custom_text: async (value: string | null) => {
    await invokeNative("discord_command", { action: "text", value });
  },
  discord_rpc_get_status_mode: async () =>
    (await readConfig<Record<string, unknown>>("discord")).statusMode ?? "full",
  discord_rpc_get_custom_text: async () =>
    (await readConfig<Record<string, unknown>>("discord")).customStatusText ??
    null,
};
