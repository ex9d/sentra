import { invokeNative } from "./native";
interface SecretPrompt {
  message: string;
}
let prompt: SecretPrompt | null = null;
let complete: ((password: string | null) => void) | null = null;
const subscribers = new Set<() => void>();
export const secretPrompt = {
  subscribe(listener: () => void) {
    subscribers.add(listener);
    return () => {
      subscribers.delete(listener);
    };
  },
  snapshot: () => prompt,
  finish(password: string | null) {
    const callback = complete;
    complete = null;
    prompt = null;
    for (const subscriber of subscribers) subscriber();
    callback?.(password);
  },
};
async function authorize(message: string): Promise<string | undefined> {
  const status = await invokeNative("vault_status", {});
  if (!status.protected) return undefined;
  if (complete) throw new Error("Finish the existing vault confirmation first");
  const password = await new Promise<string | null>((resolve) => {
    complete = resolve;
    prompt = { message };
    for (const subscriber of subscribers) subscriber();
  });
  if (password === null) throw new Error("Secret export cancelled");
  return password;
}
export async function exportAccountCookies(
  accountIds: string[],
): Promise<string> {
  const password = await authorize(
    `Export sign-in cookies for ${accountIds.length} account${accountIds.length === 1 ? "" : "s"}. Anyone with these cookies can access the accounts.`,
  );
  return invokeNative("accounts_export_cookies", { accountIds, password });
}
export async function revealAccountPassword(
  accountId: string,
): Promise<string> {
  const password = await authorize(
    "Reveal the password saved for this account.",
  );
  return invokeNative("account_secret", {
    accountId,
    field: "password",
    password,
  });
}
