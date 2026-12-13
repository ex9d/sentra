import { NativeError } from "@renderer/api/native";

const safeDetails = new Set([
  "The stored account has no session credential",
  "The saved account has no Roblox user ID",
  "This address cannot be opened in the account browser",
  "The URL is outside Sentra's permitted services",
  "Invalid URL",
  "URL is too long",
  "Close a Roblox browser window before opening another",
  "Roblox rejected this saved sign-in. Sign in to the account again in Sentra.",
  "The saved sign-in belongs to a different account. The saved account was not changed.",
  "Roblox requires additional verification. Sign in through Add Account, then try again.",
  "Roblox sign-in verification timed out. Try again.",
  "The browser could not load this account's session. Reopen it to try again.",
  "The browser sign-in changed. Reopen the account browser and try again.",
  "This account's saved sign-in changed. Reopen the browser to use the updated sign-in.",
  "Roblox signed in to a different account.",
  "The selected account changed before its sign-in was saved.",
  "Account already saved. Choose Refresh saved sign-ins to update its login without removing it.",
  "No saved account matches this Roblox user. Choose Add new accounts to import it separately.",
  "Multiple saved accounts have this Roblox user ID. Resolve the duplicate accounts before refreshing a sign-in.",
  "This local account ID belongs to a different Roblox user. No account was changed.",
]);

export function browserAuthError(error: unknown, fallback: string): string {
  // Native and WebView error text can contain an address or account data. Only
  // render exact, identifier-free details here; otherwise offer a safe next step.
  if (error instanceof Error && safeDetails.has(error.message))
    return error.message;
  if (error instanceof NativeError) {
    if (error.code === "LOCKED")
      return "Unlock the account vault before continuing.";
    if (error.code === "CANCELLED")
      return "The browser closed before sign-in was verified.";
    if (error.code === "AUTHENTICATION")
      return "Sign in to the account again in Sentra, then retry.";
    if (error.code === "NETWORK")
      return "Check your connection and try again shortly.";
  }
  return fallback;
}

export function browserSignInPrompt(
  username: string,
  fallback: string,
): string {
  return /^[a-z0-9_]{4,20}$/i.test(username)
    ? `Please sign in to ${username[0]}•••${username.at(-1)}.`
    : fallback;
}
