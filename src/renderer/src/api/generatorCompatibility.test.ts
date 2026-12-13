import { beforeEach, expect, it, vi } from "vitest";
import { accountFixture } from "../tests/fixtures";
import { generatorCompatibility } from "./generatorCompatibility";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  read: vi.fn(),
  accounts: vi.fn(),
  write: vi.fn(),
  user: vi.fn(),
  cookies: vi.fn(),
  password: vi.fn(),
}));
vi.mock("./native", () => ({
  invokeNative: mocks.invoke,
  onNativeEvent: () => () => {},
}));
vi.mock("./data", () => ({
  readConfig: mocks.read,
  readAccounts: mocks.accounts,
  writeConfig: mocks.write,
}));
vi.mock("./roblox/modules/users/UserService", () => ({
  RobloxUserService: { getAuthenticatedUser: mocks.user },
}));
vi.mock("./secrets", () => ({
  exportAccountCookies: mocks.cookies,
  revealAccountPassword: mocks.password,
}));
beforeEach(() => {
  generatorCompatibility.discardPendingSignup();
  mocks.invoke.mockReset();
  mocks.read.mockReset().mockResolvedValue({});
  mocks.accounts.mockReset().mockResolvedValue([accountFixture()]);
  mocks.write.mockReset().mockResolvedValue(undefined);
  mocks.user.mockReset().mockResolvedValue({
    id: 123,
    name: "FixtureAccount",
    displayName: "FixtureAccount",
  });
  mocks.cookies.mockReset();
  mocks.password.mockReset();
});

it("opens only one signup and refreshes an existing account rather than duplicating it", async () => {
  let finish!: (value: string) => void;
  mocks.invoke.mockImplementation((command: string) =>
    command === "roblox_login"
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : Promise.resolve(),
  );
  const first = generatorCompatibility.createAccount();
  expect((await generatorCompatibility.createAccount()).success).toBe(false);
  finish("sentra-temporary:fixture");
  await expect(first).resolves.toEqual({ success: true, accountId: "one" });
  expect(mocks.invoke).toHaveBeenCalledWith("roblox_login", { flow: "signup" });
  expect(mocks.invoke).toHaveBeenCalledWith("accounts_save", {
    accounts: [
      expect.objectContaining({
        id: "one",
        cookie: "sentra-temporary:fixture",
      }),
    ],
    expectedAccounts: [accountFixture()],
    generatedAccountId: "one",
  });
  expect(mocks.cookies).not.toHaveBeenCalled();
  expect(mocks.password).not.toHaveBeenCalled();
});
it("validates automation settings before saving and preserves saved history", async () => {
  const config = {
    usernamePrefix: "sentra_",
    passwordLength: 16,
    includeSpecialChars: true,
    multiGenerateCount: 1,
    autoSwapBrowser: false,
    birthDate: "2000-01-02",
  };
  await expect(
    generatorCompatibility.updateConfig({ ...config, birthDate: "2000-02-31" }),
  ).rejects.toThrow("birth date");
  await expect(
    generatorCompatibility.updateConfig({ ...config, usernamePrefix: "_bad" }),
  ).rejects.toThrow("prefix");
  await expect(
    generatorCompatibility.updateConfig({ ...config, passwordLength: 1 }),
  ).rejects.toThrow("Password length");
  expect(mocks.write).not.toHaveBeenCalled();
  const createdAccounts = [{ id: "one", source: "generator", createdAt: 1000 }];
  mocks.read.mockResolvedValue({ createdAccounts });
  await generatorCompatibility.updateConfig(config);
  expect(mocks.write).toHaveBeenCalledWith(
    "generatorConfig",
    expect.objectContaining(config),
  );
  expect(mocks.write.mock.calls.at(-1)?.[1]).not.toHaveProperty(
    "createdAccounts",
  );
});

it("does not include history in editable preferences or replace newer history with a stale settings snapshot", async () => {
  const oldHistory = [{ id: "one", source: "generator", createdAt: 1000 }];
  const latestHistory = [
    ...oldHistory,
    { id: "two", source: "generator", createdAt: 2000 },
  ];
  mocks.read.mockResolvedValue({ createdAccounts: oldHistory });
  const { config } = await generatorCompatibility.getConfig();
  expect(config).not.toHaveProperty("createdAccounts");
  mocks.read.mockResolvedValue({ createdAccounts: latestHistory });
  await generatorCompatibility.updateConfig({
    ...config,
    createdAccounts: oldHistory,
  } as typeof config);
  expect(mocks.write.mock.calls.at(-1)?.[1]).not.toHaveProperty(
    "createdAccounts",
  );
});

it("retries a completed signup's failed save without registering another account", async () => {
  mocks.accounts.mockResolvedValue([]);
  mocks.invoke.mockImplementation(async (command: string) =>
    command === "roblox_login" ? "sentra-session:fixture" : undefined,
  );
  mocks.invoke
    .mockImplementationOnce(async () => "sentra-session:fixture")
    .mockImplementationOnce(async () => {
      throw new Error("Disk is full");
    });
  await expect(generatorCompatibility.createAccount()).rejects.toThrow(
    "Disk is full",
  );
  expect(generatorCompatibility.hasPendingSignup()).toBe(true);
  const firstSave = mocks.invoke.mock.calls.find(
    ([command]) => command === "accounts_save",
  )![1];
  await expect(generatorCompatibility.createAccount()).resolves.toEqual({
    success: true,
    accountId: firstSave.generatedAccountId,
  });
  expect(
    mocks.invoke.mock.calls.filter(([command]) => command === "roblox_login"),
  ).toHaveLength(1);
  expect(
    mocks.invoke.mock.calls.filter(([command]) => command === "accounts_save"),
  ).toHaveLength(2);
  expect(mocks.user).toHaveBeenCalledOnce();
  expect(mocks.write).not.toHaveBeenCalled();
  expect(generatorCompatibility.hasPendingSignup()).toBe(false);
});

it("retains the sign-in reference when user lookup fails and retries lookup instead of signup", async () => {
  mocks.invoke.mockImplementation(async (command: string) =>
    command === "roblox_login" ? "sentra-session:fixture" : undefined,
  );
  mocks.user.mockRejectedValueOnce(new Error("Network unavailable"));
  await expect(generatorCompatibility.createAccount()).rejects.toThrow(
    "Network unavailable",
  );
  await expect(generatorCompatibility.createAccount()).resolves.toEqual({
    success: true,
    accountId: "one",
  });
  expect(
    mocks.invoke.mock.calls.filter(([command]) => command === "roblox_login"),
  ).toHaveLength(1);
  expect(mocks.user).toHaveBeenCalledTimes(2);
});

it("lists metadata without revealing secrets and clears inventory without deleting saved accounts", async () => {
  mocks.read.mockResolvedValue({
    createdAccounts: [
      { id: "one", source: "generator", createdAt: 1000 },
      { id: "other", source: "sniper", createdAt: 2000 },
    ],
  });
  const result = await generatorCompatibility.getAccounts();
  expect(result.accounts).toEqual([
    {
      id: "one",
      username: "FixtureAccount",
      password: "",
      cookieAvailable: true,
      createdAt: 1000,
    },
  ]);
  await generatorCompatibility.clearAccounts();
  expect(mocks.write).toHaveBeenCalledWith("generatorConfig", {
    createdAccounts: [{ id: "other", source: "sniper", createdAt: 2000 }],
  });
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(mocks.cookies).not.toHaveBeenCalled();
});

it("exports secrets only through explicit vault-authorized actions and reports missing passwords", async () => {
  mocks.cookies.mockResolvedValue("fixture-export");
  await expect(generatorCompatibility.getCookie("one")).resolves.toEqual({
    success: true,
    cookie: "fixture-export",
  });
  expect(mocks.cookies).toHaveBeenCalledWith(["one"]);
  mocks.password.mockRejectedValue(
    new Error("This account has no saved password"),
  );
  await expect(generatorCompatibility.getPassword("one")).rejects.toThrow(
    "no saved password",
  );
});
