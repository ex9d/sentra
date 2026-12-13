import { readConfig, writeConfig } from "./data";
import { invokeNative, NativeError } from "./native";
export type NativeOperationMap = Record<
  string,
  (...args: any[]) => unknown | Promise<unknown>
>;
const sections: Record<string, string> = {
  sidebar_width: "sidebarWidth",
  sidebar_collapsed: "sidebarCollapsed",
  settings: "settings",
  avatar_render_width: "avatarRenderWidth",
  accounts_view_mode: "accountsViewMode",
  favorite_games: "favoriteGames",
  favorite_items: "favoriteItems",
  exclude_full_games: "excludeFullGames",
  custom_fonts: "customFonts",
  active_font: "activeFont",
  roblox_settings: "robloxSettings",
};
export const configOperations: NativeOperationMap = Object.fromEntries(
  Object.entries(sections).flatMap(([name, key]) => [
    [`get_${name}`, () => readConfig(key)],
    [`set_${name}`, (value: unknown) => writeConfig(key, value)],
  ]),
);
Object.assign(configOperations, {
  get_accounts: () => invokeNative("accounts_get", {}),
  save_accounts: (accounts: any[], expectedAccounts: any[]) =>
    invokeNative("accounts_save", { accounts, expectedAccounts }),
  has_config: () => invokeNative("system_info", { kind: "hasConfig" }),
  get_allow_multiple_instances: async () =>
    (await readConfig<Record<string, unknown>>("settings"))
      .allowMultipleInstances === true,
  set_allow_multiple_instances: (value: boolean) =>
    writeConfig("settings", {
      allowMultipleInstances: value,
      multiInstanceMethod: "mutex",
    }),
  add_favorite_game: (value: string) =>
    invokeNative("config_list_edit", {
      key: "favoriteGames",
      action: "add",
      value,
    }),
  remove_favorite_game: (value: string) =>
    invokeNative("config_list_edit", {
      key: "favoriteGames",
      action: "remove",
      value,
    }),
  add_favorite_item: (value: unknown) =>
    invokeNative("config_list_edit", {
      key: "favoriteItems",
      action: "add",
      value,
    }),
  remove_favorite_item: (value: number) =>
    invokeNative("config_list_edit", {
      key: "favoriteItems",
      action: "remove",
      value: { id: value },
    }),
  add_custom_font: (value: unknown) =>
    invokeNative("config_list_edit", {
      key: "customFonts",
      action: "add",
      value,
    }),
  remove_custom_font: (value: string) =>
    invokeNative("config_list_edit", {
      key: "customFonts",
      action: "remove",
      value,
    }),
  get_active_install_path: async () =>
    (await readConfig<Record<string, unknown>>("settings"))
      .defaultInstallationPath ?? null,
  set_active_install: (path: string) =>
    writeConfig("settings", { defaultInstallationPath: path }),
  remove_active_install: () =>
    writeConfig("settings", { defaultInstallationPath: null }),
  is_pin_verified: async () =>
    (await invokeNative("vault_status", {})).state === "ready",
  verify_pin: async (password: string) => {
    try {
      const status = await invokeNative("vault_unlock", { password });
      return {
        success: true,
        locked: false,
        remainingAttempts: status.remainingAttempts,
        accounts: await invokeNative("accounts_get", {}),
      };
    } catch (error) {
      if (
        !(error instanceof NativeError) ||
        !["AUTHENTICATION", "RATE_LIMITED"].includes(error.code)
      )
        throw error;
      const status = await invokeNative("vault_status", {});
      return {
        success: false,
        locked: status.lockoutSeconds > 0,
        remainingAttempts: status.remainingAttempts,
        lockoutSeconds: status.lockoutSeconds,
      };
    }
  },
  set_pin: async ({
    newPin,
    currentPin,
  }: {
    newPin: string | null;
    currentPin?: string;
  }) => {
    try {
      await invokeNative("vault_set_password", {
        password: newPin,
        current: currentPin,
      });
      return { success: true };
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Could not change vault protection",
      };
    }
  },
  get_pin_lockout_status: async () => {
    const status = await invokeNative("vault_status", {});
    return {
      locked: status.lockoutSeconds > 0,
      remainingAttempts: status.remainingAttempts,
      lockoutSeconds: status.lockoutSeconds,
    };
  },
  app_logout: async () => {
    await invokeNative("config_recover", { action: "reset" });
    return { success: true };
  },
});
