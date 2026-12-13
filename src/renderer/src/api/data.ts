import { useSelectionStore } from "../stores/useSelectionStore";
import type { Account } from "../types";
import { resolvePrimaryAccount } from "../utils/primaryAccount";
import { invokeNative } from "./native";
export const readAccounts = (): Promise<Account[]> =>
  invokeNative("accounts_get", {});
export const readConfig = <Value>(key: string): Promise<Value> =>
  invokeNative("config_read", { key }) as Promise<Value>;
export const writeConfig = (key: string, value: unknown): Promise<void> =>
  invokeNative("config_write", { key, value });
export function accountIdFromReference(reference: string): string {
  if (!reference.startsWith("sentra-account:")) {
    throw new Error(
      "Save this account before launching or managing its session",
    );
  }
  return reference.slice("sentra-account:".length);
}

export async function readGameLookupCookie(): Promise<string | undefined> {
  const selectedIds = useSelectionStore.getState().selectedIds;
  const accounts = await readAccounts();
  const selected = accounts.filter((account) => selectedIds.has(account.id));
  const signedIn = (account: Account) =>
    account.cookie && !account.cookieInvalid;
  if (selected.length > 0) return selected.find(signedIn)?.cookie;

  const { primaryAccountId } = await readConfig<{
    primaryAccountId?: string | null;
  }>("settings");
  const primary = resolvePrimaryAccount(accounts, primaryAccountId);
  return primary && signedIn(primary) ? primary.cookie : undefined;
}
