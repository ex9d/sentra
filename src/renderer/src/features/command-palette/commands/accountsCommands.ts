import { api } from "@renderer/api";
import { invokeNative } from "@renderer/api/native";
import { CommandFactory } from "./types";
export const createAccountsCommands: CommandFactory = (callbacks) => [
  {
    id: "copy-user-id",
    label: "Copy User ID",
    description: "Copy selected account's user ID",
    icon: "copy",
    category: "accounts",
    keywords: ["clipboard", "id"],
    action: async () => {
      const account = callbacks.getContextAccount();
      if (!account) {
        callbacks.showNotification(
          "Select one account or set a primary account",
          "error",
        );
        return;
      }
      try {
        await navigator.clipboard.writeText(account.userId);
        callbacks.showNotification(
          `Copied User ID: ${account.userId}`,
          "success",
        );
      } catch {
        callbacks.showNotification("Could not copy the user ID", "error");
      }
    },
  },
  {
    id: "copy-cookie",
    label: "Copy Cookie",
    description: "Copy .ROBLOSECURITY to clipboard",
    icon: "cookie",
    category: "accounts",
    keywords: ["clipboard", "security", "token"],
    action: () => {
      const account = callbacks.getSelectedAccount();
      if (!account?.cookie) {
        callbacks.showNotification(
          "Select one account with a saved sign-in",
          "error",
        );
        return;
      }
      return callbacks.onCopyCookie(account.id);
    },
  },
  {
    id: "check-status",
    label: "Check Status",
    description: "Verify account is still valid",
    icon: "shield-check",
    category: "accounts",
    keywords: ["validate", "verify", "banned"],
    action: async () => {
      const account = callbacks.getContextAccount();
      if (!account?.cookie) {
        callbacks.showNotification(
          "Select one account or set a primary account",
          "error",
        );
        return;
      }
      try {
        const result = await api.validateAndRefreshCookie(account.cookie);
        if (result.success) {
          callbacks.showNotification(
            `Account valid: ${account.displayName || account.username}`,
            "success",
          );
        } else {
          callbacks.showNotification(
            result.message || "Roblox rejected the saved sign-in",
            "error",
          );
        }
      } catch {
        callbacks.showNotification(
          "Could not check this sign-in. Try again.",
          "error",
        );
      }
    },
  },
  {
    id: "view-in-browser",
    label: "View in Browser",
    description: "Open profile on roblox.com",
    icon: "external-link",
    category: "accounts",
    keywords: ["open", "web", "website"],
    action: async () => {
      const account = callbacks.getContextAccount();
      if (!account) {
        callbacks.showNotification(
          "Select one account or set a primary account",
          "error",
        );
        return;
      }
      try {
        await invokeNative("system_open_url", {
          url: `https://www.roblox.com/users/${encodeURIComponent(account.userId)}/profile`,
        });
      } catch {
        callbacks.showNotification(
          "Could not open the Roblox profile",
          "error",
        );
      }
    },
  },
  {
    id: "log-out-account",
    label: "Log Out Account",
    description: "Remove account from manager",
    icon: "logout",
    category: "accounts",
    keywords: ["remove", "delete", "sign out"],
    action: () => {
      const account = callbacks.getSelectedAccount();
      if (!account) {
        callbacks.showNotification("Select one account first", "error");
        return;
      }
      callbacks.onRemoveAccount(account.id);
    },
  },
];
export const createAccountSwitchCommands: CommandFactory = (callbacks) => {
  const accounts = callbacks.getAccounts();
  return accounts.map((account) => ({
    id: `switch-${account.id}`,
    label: `Switch to ${account.displayName}`,
    description: `@${account.username}`,
    icon: "refresh",
    category: "accounts" as const,
    keywords: ["select", "change", account.username.toLowerCase()],
    action: () => {
      callbacks.setSelectedIds(new Set([account.id]));
      callbacks.setActiveTab("Accounts");
      callbacks.showNotification(
        `Switched to ${account.displayName}`,
        "success",
      );
    },
  }));
};
