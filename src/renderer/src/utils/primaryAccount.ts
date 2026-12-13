import type { Account } from "../types";

export function resolvePrimaryAccount(
  accounts: readonly Account[],
  configuredId?: string | null,
): Account | null {
  return (
    accounts.find((account) => account.id === configuredId) ??
    accounts.find((account) => account.cookie && !account.cookieInvalid) ??
    accounts[0] ??
    null
  );
}
