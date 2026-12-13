import type { Bootstrap, NativeSession } from "../api/native";
import { AccountStatus, type Account, type Settings } from "../types";
export function accountFixture(overrides: Partial<Account> = {}): Account {
  return {
    id: "one",
    userId: "123",
    username: "FixtureAccount",
    displayName: "FixtureAccount",
    cookie: "sentra-account:one",
    status: AccountStatus.Offline,
    notes: "",
    avatarUrl: "",
    lastActive: "",
    robuxBalance: 0,
    friendCount: 0,
    followerCount: 0,
    followingCount: 0,
    ...overrides,
  };
}
export function settingsFixture(overrides: Partial<Settings> = {}): Settings {
  return {
    primaryAccountId: null,
    allowMultipleInstances: false,
    multiInstanceMethod: "mutex",
    defaultInstallationPath: null,
    accentColor: "#e05c1a",
    useDynamicAccentColor: false,
    accentGradient: true,
    snowfall: false,
    tint: "neutral",
    showSidebarProfileCard: true,
    privacyMode: false,
    sidebarTabOrder: [],
    sidebarHiddenTabs: [],
    pinCode: null,
    ...overrides,
  };
}
export function bootstrapFixture(
  state: Bootstrap["storage"]["state"] = "ready",
): Bootstrap {
  return {
    version: "2.0.0",
    platform: "macos",
    architecture: "aarch64",
    isolated: true,
    features: {},
    storage: {
      state,
      protected: true,
      legacy: false,
      configPath: "/isolated/config.json",
      notice: null,
      remainingAttempts: 5,
      lockoutSeconds: 0,
      canStartFresh: false,
    },
  };
}
export function sessionFixture(): NativeSession {
  return {
    id: "session-one",
    antiAfkEnabled: true,
    lastAntiAfkAt: null,
    accountId: "one",
    username: "FixtureAccount",
    userId: "123",
    placeId: 456,
    jobId: null,
    trackerId: 789,
    process: {
      pid: 100,
      startedAt: 10,
      name: "RobloxPlayer",
      executable: "/isolated/RobloxPlayer",
      cpuPercent: 2,
      memoryBytes: 1048576,
    },
    logFile: null,
    startedAt: 1000,
    status: "running",
    restartCount: 0,
    restartAttempts: 0,
    lastError: null,
    retryAt: null,
  };
}
