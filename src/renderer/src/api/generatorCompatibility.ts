import { AccountStatus, type Account } from "../types";
import { readAccounts, readConfig, writeConfig } from "./data";
import { invokeNative, onNativeEvent, type StorageStatus } from "./native";
import { RobloxUserService } from "./roblox/modules/users/UserService";
import { exportAccountCookies, revealAccountPassword } from "./secrets";

interface GeneratorConfig {
  usernamePrefix: string;
  passwordLength: number;
  includeSpecialChars: boolean;
  selectedClient?: string;
  multiGenerateCount: number;
  autoSwapBrowser: boolean;
  birthDate?: string;
}
type GeneratedRecord = {
  id: string;
  createdAt: number;
  source: "generator" | "sniper";
};
type GeneratorPreferences = Partial<GeneratorConfig> & {
  createdAccounts?: GeneratedRecord[];
};
const defaults: GeneratorConfig = {
  usernamePrefix: "sentra_",
  passwordLength: 16,
  includeSpecialChars: true,
  selectedClient: "Chrome Desktop",
  multiGenerateCount: 1,
  autoSwapBrowser: false,
};
interface PendingSignup {
  reference: string;
  id: string;
  user?: Awaited<ReturnType<typeof RobloxUserService.getAuthenticatedUser>>;
}
let creating = false;
let pendingSignup: PendingSignup | null = null;
let signupVault: ReturnType<typeof monitorSignupVault> | undefined;
const pendingListeners = new Set<() => void>();

function setPendingSignup(signup: PendingSignup | null) {
  if (pendingSignup === signup) return;
  pendingSignup = signup;
  for (const listener of pendingListeners) listener();
}

function clearPendingSignup() {
  signupVault?.stop();
  signupVault = undefined;
  setPendingSignup(null);
}

function monitorSignupVault() {
  const controller = new AbortController();
  const stop = onNativeEvent((event) => {
    if (
      event.name === "configuration-reset" ||
      (event.name === "storage-changed" &&
        (event.payload as StorageStatus).state !== "ready")
    ) {
      controller.abort();
      clearPendingSignup();
    }
  });
  return { signal: controller.signal, stop };
}

function requireSignupVault(signal: AbortSignal) {
  if (signal.aborted)
    throw new Error(
      "The vault changed during signup. Sign in again to add a completed account.",
    );
}

function editablePreferences(
  config: Partial<GeneratorConfig>,
): GeneratorConfig {
  return {
    usernamePrefix: config.usernamePrefix ?? defaults.usernamePrefix,
    passwordLength: config.passwordLength ?? defaults.passwordLength,
    includeSpecialChars:
      config.includeSpecialChars ?? defaults.includeSpecialChars,
    selectedClient: config.selectedClient ?? defaults.selectedClient,
    multiGenerateCount:
      config.multiGenerateCount ?? defaults.multiGenerateCount,
    autoSwapBrowser: config.autoSwapBrowser ?? defaults.autoSwapBrowser,
    birthDate: config.birthDate ?? "",
  };
}

async function getAccounts(source: GeneratedRecord["source"]) {
  const [settings, accounts] = await Promise.all([
    readConfig<GeneratorPreferences>("generatorConfig"),
    readAccounts(),
  ]);
  const records = Array.isArray(settings.createdAccounts)
    ? settings.createdAccounts
    : [];
  return {
    success: true,
    accounts: records
      .filter((record) => record.source === source)
      .flatMap((record) => {
        const account = accounts.find((entry) => entry.id === record.id);
        return account
          ? [
              {
                id: account.id,
                username: account.username,
                password: "",
                cookieAvailable: Boolean(account.cookie),
                createdAt: record.createdAt,
              },
            ]
          : [];
      }),
  };
}

async function createAccount() {
  if (creating)
    return {
      success: false,
      error: "Complete the open Roblox sign-up window first.",
    };
  creating = true;
  let signup = pendingSignup;
  try {
    const { signal } = (signupVault ??= monitorSignupVault());
    if (!signup) {
      const id = crypto.randomUUID();
      const reference = await invokeNative("roblox_login", { flow: "signup" });
      requireSignupVault(signal);
      signup = { reference, id };
    }
    const { reference } = signup;
    const user =
      signup.user ?? (await RobloxUserService.getAuthenticatedUser(reference));
    requireSignupVault(signal);
    signup.user = user;
    const current = await readAccounts();
    requireSignupVault(signal);
    const existing = current.find(
      (account) => account.userId === String(user.id),
    );
    const account: Account = existing
      ? { ...existing, cookie: reference, cookieInvalid: false }
      : {
          id: signup.id,
          userId: String(user.id),
          username: user.name,
          displayName: user.displayName,
          cookie: reference,
          importedVia: "browser",
          status: AccountStatus.Offline,
          notes: "",
          avatarUrl: "",
          lastActive: "",
          robuxBalance: 0,
          friendCount: 0,
          followerCount: 0,
          followingCount: 0,
        };
    await invokeNative("accounts_save", {
      accounts: existing
        ? current.map((entry) => (entry.id === existing.id ? account : entry))
        : [...current, account],
      expectedAccounts: current,
      generatedAccountId: account.id,
    });
    clearPendingSignup();
    return { success: true, accountId: account.id };
  } catch (error) {
    if (signupVault) setPendingSignup(signup);
    throw error;
  } finally {
    creating = false;
    if (!pendingSignup && signupVault) clearPendingSignup();
  }
}

async function removeRecords(source: GeneratedRecord["source"], id?: string) {
  const settings = await readConfig<GeneratorPreferences>("generatorConfig");
  await writeConfig("generatorConfig", {
    createdAccounts: (settings.createdAccounts ?? []).filter(
      (record) =>
        record.source !== source || (id !== undefined && record.id !== id),
    ),
  });
  return { success: true };
}

export const generatorCompatibility = {
  async getConfig() {
    return {
      success: true,
      config: editablePreferences(
        await readConfig<GeneratorPreferences>("generatorConfig"),
      ),
    };
  },
  async updateConfig(config: GeneratorConfig) {
    if (
      !/^[a-zA-Z0-9][a-zA-Z0-9_]{0,11}$/.test(config.usernamePrefix) ||
      (config.usernamePrefix.match(/_/g)?.length ?? 0) > 1
    )
      throw new Error(
        "Use a username prefix of 1–12 letters or numbers, starting with a letter or number and containing at most one underscore.",
      );
    if (
      !Number.isInteger(config.passwordLength) ||
      config.passwordLength < 8 ||
      config.passwordLength > 32
    )
      throw new Error("Password length must be between 8 and 32.");
    if (
      config.birthDate &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(config.birthDate) ||
        Number.isNaN(Date.parse(config.birthDate)) ||
        new Date(config.birthDate).toISOString().slice(0, 10) !==
          config.birthDate ||
        config.birthDate > new Date().toISOString().slice(0, 10))
    )
      throw new Error("Choose a valid birth date that is not in the future.");
    if (
      !Number.isInteger(config.multiGenerateCount) ||
      config.multiGenerateCount < 1 ||
      config.multiGenerateCount > 25
    )
      throw new Error(
        "Choose between 1 and 25 sign-ups per batch. Each account requires manual Roblox verification.",
      );
    await writeConfig("generatorConfig", editablePreferences(config));
    return { success: true };
  },
  createAccount: () => createAccount(),
  hasPendingSignup: () => pendingSignup !== null,
  subscribePendingSignup(listener: () => void) {
    pendingListeners.add(listener);
    return () => {
      pendingListeners.delete(listener);
    };
  },
  discardPendingSignup: () => {
    if (creating)
      throw new Error(
        "Wait for the current signup or save to finish before discarding it.",
      );
    clearPendingSignup();
  },
  async createAccountWithUsername(_username: string) {
    return {
      success: false as const,
      accountId: undefined,
      error:
        "Automatic registration for a requested username is unavailable. Complete manual Roblox sign-up in Generator.",
    };
  },
  getAccounts: () => getAccounts("generator"),
  sniperGetAccounts: () => getAccounts("sniper"),
  clearAccounts: () => removeRecords("generator"),
  removeAccount: (id: string) => removeRecords("generator", id),
  deleteAccount: (id: string) => removeRecords("generator", id),
  sniperRemoveAccount: (id: string) => removeRecords("sniper", id),
  async getPassword(id: string) {
    return { success: true, password: await revealAccountPassword(id) };
  },
  async getCookie(id: string) {
    return { success: true, cookie: await exportAccountCookies([id]) };
  },
};
