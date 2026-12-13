import * as S from "@shared/ipc-schemas";
import { z } from "zod";
import { callApi, callVoidApi } from "../call";
export const systemApi = {
  focusWindow: () => callVoidApi("focus_window"),
  tileGameWindows: (config: {
    pattern?: "grid" | "rows" | "columns" | "cascade";
    monitors?: "all" | "primary" | "secondary";
    spacing?: number;
    columns?: number;
    width?: number;
    height?: number;
  }) =>
    callApi(
      "tile_game_windows",
      z.object({
        success: z.boolean(),
        message: z.string(),
        data: z
          .object({
            count: z.number(),
            columns: z.number(),
            rows: z.number(),
          })
          .optional(),
      }),
      config,
    ),
  hasConfig: () => callApi("has_config", z.boolean()),
  getSidebarWidth: () => callApi("get_sidebar_width", z.number().optional()),
  setSidebarWidth: (width: number) => callVoidApi("set_sidebar_width", width),
  getSidebarCollapsed: () => callApi("get_sidebar_collapsed", z.boolean()),
  setSidebarCollapsed: (collapsed: boolean) =>
    callVoidApi("set_sidebar_collapsed", collapsed),
  getSettings: () => callApi("get_settings", S.settingsSchema),
  setSettings: (settings: S.SettingsPatch) =>
    callVoidApi("set_settings", settings),
  getAvatarRenderWidth: () =>
    callApi("get_avatar_render_width", z.number().optional()),
  setAvatarRenderWidth: (width: number) =>
    callVoidApi("set_avatar_render_width", width),
  getAccountsViewMode: () =>
    callApi("get_accounts_view_mode", z.enum(["list", "grid"])),
  setAccountsViewMode: (mode: "list" | "grid") =>
    callVoidApi("set_accounts_view_mode", mode),
  getFavoriteGames: () => callApi("get_favorite_games", z.array(z.string())),
  addFavoriteGame: (placeId: string) =>
    callVoidApi("add_favorite_game", placeId),
  removeFavoriteGame: (placeId: string) =>
    callVoidApi("remove_favorite_game", placeId),
  getFavoriteItems: () =>
    callApi("get_favorite_items", z.array(S.favoriteItemSchema)),
  removeFavoriteItem: (itemId: number) =>
    callVoidApi("remove_favorite_item", itemId),
  addFavoriteItem: (item: { id: number; name: string; type: string }) =>
    callVoidApi("add_favorite_item", item),
  getExcludeFullGames: () => callApi("get_exclude_full_games", z.boolean()),
  setExcludeFullGames: (excludeFullGames: boolean) =>
    callVoidApi("set_exclude_full_games", excludeFullGames),
  getLogs: () => callApi("get_logs", z.array(S.logMetadataSchema)),
  getLogContent: (filename: string) =>
    callApi("get_log_content", z.string(), filename),
  deleteLog: (filename: string) => callApi("delete_log", z.boolean(), filename),
  deleteAllLogs: () => callApi("delete_all_logs", z.boolean()),
  openLogFile: (filename: string) =>
    callApi("open_log_file", z.boolean(), filename),
  getDeployHistory: (force?: boolean) =>
    callApi("get_deploy_history", S.deployHistorySchema, force || false),
  getCustomFonts: () =>
    callApi(
      "get_custom_fonts",
      z.array(z.object({ family: z.string(), url: z.string() })),
    ),
  addCustomFont: (font: { family: string; url: string }) =>
    callVoidApi("add_custom_font", font),
  removeCustomFont: (family: string) =>
    callVoidApi("remove_custom_font", family),
  getActiveFont: () => callApi("get_active_font", z.string().nullable()),
  setActiveFont: (family: string | null) =>
    callVoidApi("set_active_font", family),
  getRobloxSettings: () =>
    callApi(
      "get_roblox_settings",
      z.object({
        defaultPhysicsEngine: z.enum(["Terrain", "Legacy"]),
        enableOptimizations: z.boolean(),
        memoryLimit: z.number(),
        useDirectX12: z.boolean(),
        lowEndGraphics: z.boolean(),
        disableDualChannelAudio: z.boolean(),
        antiAfkEnabled: z.boolean(),
        renameWindowsEnabled: z.boolean(),
        framerateCapEnabled: z.boolean(),
        framerateCapValue: z.number(),
        optimizeRamEnabled: z.boolean(),
        ramOptimization: z.number(),
        cpuOptimization: z.number(),
        headlessModeEnabled: z.boolean(),
        timeoutRelaunchEnabled: z.boolean(),
        timeoutRelaunchSeconds: z.number(),
        windowLayoutEnabled: z.boolean(),
        windowLayoutPattern: z.enum(["grid", "rows", "columns", "cascade"]),
        windowLayoutSpacing: z.number(),
        windowLayoutColumns: z.number(),
      }),
    ),
  setRobloxSettings: (settings: {
    defaultPhysicsEngine?: "Terrain" | "Legacy";
    enableOptimizations?: boolean;
    memoryLimit?: number;
    useDirectX12?: boolean;
    lowEndGraphics?: boolean;
    disableDualChannelAudio?: boolean;
    antiAfkEnabled?: boolean;
    renameWindowsEnabled?: boolean;
    framerateCapEnabled?: boolean;
    framerateCapValue?: number;
    optimizeRamEnabled?: boolean;
    ramOptimization?: number;
    cpuOptimization?: number;
    headlessModeEnabled?: boolean;
    timeoutRelaunchEnabled?: boolean;
    timeoutRelaunchSeconds?: number;
    windowLayoutEnabled?: boolean;
    windowLayoutPattern?: "grid" | "rows" | "columns" | "cascade";
    windowLayoutSpacing?: number;
    windowLayoutColumns?: number;
  }) => callVoidApi("set_roblox_settings", settings),
  getAllowMultipleInstances: () =>
    callApi("get_allow_multiple_instances", z.boolean()),
  setAllowMultipleInstances: (allow: boolean) =>
    callVoidApi("set_allow_multiple_instances", allow),
};
export const licenseApi = {};
export const appApi = {
  logout: () =>
    callApi(
      "app_logout",
      z.object({
        success: z.boolean(),
        message: z.string().nullable().optional(),
      }),
    ),
};
export const pinApi = {
  verifyPin: (pin: string) =>
    callApi("verify_pin", S.pinVerifyResultSchema, pin),
  isPinVerified: () => callApi("is_pin_verified", z.boolean()),
  setPin: (newPin: string | null, currentPin?: string) =>
    callApi("set_pin", S.pinSetResultSchema, { newPin, currentPin }),
  getPinLockoutStatus: () =>
    callApi("get_pin_lockout_status", S.pinLockoutStatusSchema),
};
export const installApi = {
  openRobloxFolder: (installPath: string) =>
    callVoidApi("open_roblox_folder", installPath),
  verifyRobloxFiles: (
    binaryType: string,
    version: string,
    installPath: string,
  ) =>
    callApi(
      "verify_roblox_files",
      z.boolean(),
      binaryType,
      version,
      installPath,
    ),
  getFFlags: (installPath: string) =>
    callApi("get_fflags", S.fflagsSchema, installPath),
  setFFlags: (installPath: string, flags: unknown) =>
    callVoidApi("set_fflags", installPath, flags),
  setActiveInstall: (installPath: string) =>
    callVoidApi("set_active_install", installPath),
  removeActiveInstall: () => callVoidApi("remove_active_install"),
  getActiveInstallPath: () =>
    callApi("get_active_install_path", z.string().nullable()),
  detectDefaultInstallations: () =>
    callApi("detect_default_installations", S.detectedInstallationsSchema),
  installFont: (installPath: string, fontPath: string) =>
    callVoidApi("install_font", installPath, fontPath),
  installCursor: (installPath: string, cursorPath: string) =>
    callVoidApi("install_cursor", installPath, cursorPath),
  pickCustomizationFile: (purpose: "font" | "cursor") =>
    callApi("pick_customization_file", z.string().nullable(), purpose),
  createBackup: (accounts: unknown[], backupPin: string, savePath?: string) =>
    callApi("create_backup", z.string(), accounts, backupPin, savePath),
  restoreBackup: (filepath: string, backupPin: string) =>
    callApi("restore_backup", z.array(z.unknown()), filepath, backupPin),
  selectInstallationDirectory: () =>
    callApi("select_installation_directory", z.string()),
  pickBackupFile: () => callApi("pick_backup_file", z.string()),
  chooseBackupLocation: () => callApi("choose_backup_location", z.string()),
};
export const netlogApi = {
  getNetLogStatus: () => callApi("net_log_get_status", S.netLogStatusSchema),
  getNetLogPath: () => callApi("net_log_get_log_path", z.string()),
  stopNetLog: () => callApi("net_log_stop", S.netLogStopResponseSchema),
  startNetLog: () => callApi("net_log_start", S.netLogStartResponseSchema),
};
export const catalogDbApi = {
  getStatus: () => callApi("get_catalog_db_status", S.catalogDbStatusSchema),
  download: () =>
    callApi("download_catalog_db", S.catalogDbDownloadResultSchema),
};
