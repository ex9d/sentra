import type { Account } from "@renderer/types";
// Native sign-in returns an opaque, short-lived handle rather than a readable cookie.
export function normalizeImportCredential(raw: string): string {
  const value = raw.trim();
  const credential =
    value.match(/\.ROBLOSECURITY=([^;]+)/)?.[1]?.trim() ?? value;
  const securityWarning =
    "_|WARNING:-DO-NOT-SHARE-THIS.--Sharing-this-will-allow-someone-to-log-in-as-you-and-to-steal-your-ROBUX-and-items.|_";
  if (
    !credential.startsWith(securityWarning) &&
    !/^sentra-session:[A-Za-z0-9_-]+$/.test(credential)
  ) {
    throw new Error(
      "Invalid cookie format. The cookie must start with the Roblox security warning.",
    );
  }
  return credential;
}

export type AccountImportMode = "add" | "refresh";
export interface AccountImportOptions {
  mode?: AccountImportMode;
  signal?: AbortSignal;
  expectedAccountId?: string;
}
export interface AccountImportResult {
  kind: "added" | "updated";
  accountId: string;
  displayName: string;
}
export function throwIfImportCancelled(signal?: AbortSignal): void {
  if (signal?.aborted)
    throw new DOMException("Account import cancelled", "AbortError");
}

export function isRobloxLoginCancelled(error: unknown): boolean {
  return (
    (error instanceof Error && error.message === "LOGIN_WINDOW_CLOSED") ||
    (typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "CANCELLED")
  );
}
export function findImportTarget(
  accounts: Account[],
  userId: string,
  mode: AccountImportMode,
): Account | undefined {
  if (!/^[1-9]\d*$/.test(userId))
    throw new Error(
      "Roblox did not return a valid account identity. No account was changed.",
    );
  const matches = accounts.filter((account) => account.userId === userId);
  if (matches.length > 1)
    throw new Error(
      "Multiple saved accounts have this Roblox user ID. Resolve the duplicate accounts before refreshing a sign-in.",
    );
  if (mode === "add" && matches.length)
    throw new Error(
      "Account already saved. Choose Refresh saved sign-ins to update its login without removing it.",
    );
  if (mode === "refresh" && !matches.length)
    throw new Error(
      "No saved account matches this Roblox user. Choose Add new accounts to import it separately.",
    );
  return matches[0];
}
export function prepareAccountImport(
  accounts: Account[],
  incoming: Account,
  mode: AccountImportMode,
  expectedAccountId?: string,
): { accounts: Account[]; result: AccountImportResult } {
  const existing = findImportTarget(accounts, incoming.userId, mode);
  if (expectedAccountId !== undefined && existing?.id !== expectedAccountId) {
    throw new Error(
      "The selected account changed before its sign-in was saved.",
    );
  }
  if (!incoming.cookie)
    throw new Error(
      "The imported account has no sign-in session. Sign in again.",
    );
  if (mode === "refresh" && existing) {
    // The identity comes from authenticated Roblox validation. Keep every local field,
    // including unknown metadata, rather than replacing the saved row with defaults.
    const refreshed = {
      ...existing,
      cookie: incoming.cookie,
      cookieInvalid: false,
      username: incoming.username,
      displayName: incoming.displayName,
    };
    return {
      accounts: accounts.map((account) =>
        account.id === existing.id ? refreshed : account,
      ),
      result: {
        kind: "updated",
        accountId: existing.id,
        displayName: incoming.displayName,
      },
    };
  }
  if (accounts.some((account) => account.id === incoming.id))
    throw new Error(
      "This local account ID belongs to a different Roblox user. No account was changed.",
    );
  return {
    accounts: [...accounts, incoming],
    result: {
      kind: "added",
      accountId: incoming.id,
      displayName: incoming.displayName,
    },
  };
}
