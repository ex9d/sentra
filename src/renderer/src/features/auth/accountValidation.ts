import type { Account } from "@renderer/types";
import { isRateLimitError } from "@renderer/lib/rateLimiter";

type ValidatedUser = {
  id: number;
  name: string;
  displayName: string;
  created?: string;
  age?: number;
};
export interface ValidationChange {
  id: string;
  cookie: Account["cookie"];
  changes: Partial<Account>;
}
interface ValidationResult {
  status: "valid" | "invalid" | "unavailable";
  changes?: Partial<Account>;
  rateLimited?: boolean;
}
interface ValidationApi {
  validateCookie: (cookie: string) => Promise<ValidatedUser>;
  getExtendedUserDetails: (
    cookie: string,
    userId: number,
  ) => Promise<{ isPremium?: boolean } | null | undefined>;
}
// A failed connection or rate limit says nothing about whether a cookie is valid.
export async function validateAccount(
  account: Account,
  api: ValidationApi,
): Promise<ValidationResult> {
  if (!account.cookie)
    return { status: "invalid", changes: { cookieInvalid: true } };
  let user: ValidatedUser;
  try {
    user = await api.validateCookie(account.cookie);
  } catch (error) {
    const status =
      (error as { statusCode?: number; status?: number } | null)?.statusCode ??
      (error as { status?: number } | null)?.status;
    const invalidFormat =
      error instanceof Error &&
      error.message.startsWith("Invalid cookie format.");
    if (status === 401 || invalidFormat)
      return { status: "invalid", changes: { cookieInvalid: true } };
    return { status: "unavailable", rateLimited: isRateLimitError(error) };
  }
  if (account.userId && account.userId !== String(user.id))
    return { status: "invalid", changes: { cookieInvalid: true } };
  const changes: Partial<Account> = {
    userId: String(user.id),
    username: user.name,
    displayName: user.displayName,
    cookieInvalid: false,
  };
  if (user.created) changes.joinDate = user.created;
  if (user.age !== undefined) changes.age = user.age;
  try {
    const details = await api.getExtendedUserDetails(account.cookie, user.id);
    if (typeof details?.isPremium === "boolean")
      changes.isPremium = details.isPremium;
  } catch {
    // Premium lookup is optional; preserve the last known value on failure.
  }
  return { status: "valid", changes };
}
// Keep edits, reordering and removals made while the requests were in flight.
export function mergeValidationChanges(
  accounts: Account[],
  changes: ValidationChange[],
): Account[] {
  const byId = new Map(changes.map((change) => [change.id, change]));
  return accounts.map((account) => {
    const result = byId.get(account.id);
    return result && result.cookie === account.cookie
      ? { ...account, ...result.changes }
      : account;
  });
}
