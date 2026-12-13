import { expect, it, vi } from "vitest";
import { accountFixture } from "@renderer/tests/fixtures";
import { mergeValidationChanges, validateAccount } from "./accountValidation";
import { normalizeImportCredential } from "./accountImport";

it("accepts native sign-in handles and extracts pasted cookie headers", () => {
  expect(normalizeImportCredential("  sentra-session:temporary-id  ")).toBe(
    "sentra-session:temporary-id",
  );
  const cookie =
    "_|WARNING:-DO-NOT-SHARE-THIS.--Sharing-this-will-allow-someone-to-log-in-as-you-and-to-steal-your-ROBUX-and-items.|_example";
  expect(normalizeImportCredential(`.ROBLOSECURITY=${cookie}; path=/`)).toBe(
    cookie,
  );
  expect(() =>
    normalizeImportCredential("sentra-session:invalid/handle"),
  ).toThrow("Invalid cookie format");
});
it.each([
  [new Error("Connection timed out"), false],
  [Object.assign(new Error("Too many requests"), { statusCode: 429 }), true],
  [Object.assign(new Error("Service unavailable"), { statusCode: 503 }), false],
  [Object.assign(new Error("Forbidden"), { statusCode: 403 }), false],
])(
  "keeps cookie health unchanged when validation cannot reach a conclusion (%s)",
  async (error, rateLimited) => {
    const account = accountFixture({ cookieInvalid: false });
    const result = await validateAccount(account, {
      validateCookie: vi.fn().mockRejectedValue(error),
      getExtendedUserDetails: vi.fn(),
    });
    expect(result).toEqual({ status: "unavailable", rateLimited });
    expect(account.cookieInvalid).toBe(false);
  },
);
it("marks rejected authentication invalid without mutating the live account", async () => {
  const account = Object.freeze(accountFixture({ cookieInvalid: false }));
  const result = await validateAccount(account, {
    validateCookie: vi.fn().mockRejectedValue({ statusCode: 401 }),
    getExtendedUserDetails: vi.fn(),
  });
  expect(result).toEqual({
    status: "invalid",
    changes: { cookieInvalid: true },
  });
  expect(account.cookieInvalid).toBe(false);
});
it("rejects a cookie belonging to another account and skips premium lookup", async () => {
  const getExtendedUserDetails = vi.fn();
  const result = await validateAccount(accountFixture(), {
    validateCookie: vi
      .fn()
      .mockResolvedValue({ id: 999, name: "Other", displayName: "Other" }),
    getExtendedUserDetails,
  });
  expect(result.status).toBe("invalid");
  expect(result.changes).toEqual({ cookieInvalid: true });
  expect(getExtendedUserDetails).not.toHaveBeenCalled();
});
it("preserves premium status and concurrent edits, removals and replacement cookies", async () => {
  const account = accountFixture({
    isPremium: true,
    notes: "before",
    cookieInvalid: true,
  });
  const result = await validateAccount(Object.freeze(account), {
    validateCookie: vi
      .fn()
      .mockResolvedValue({ id: 123, name: "Renamed", displayName: "New name" }),
    getExtendedUserDetails: vi.fn().mockRejectedValue(new Error("offline")),
  });
  const change = {
    id: account.id,
    cookie: account.cookie,
    changes: result.changes!,
  };
  const other = accountFixture({ id: "two", userId: "456" });
  const latest = [
    { ...account, notes: "edited while checking", robuxBalance: 100 },
    other,
  ];
  const merged = mergeValidationChanges(latest, [change]);
  expect(merged[0]).toMatchObject({
    username: "Renamed",
    isPremium: true,
    notes: "edited while checking",
    robuxBalance: 100,
    cookieInvalid: false,
  });
  expect(merged[1]).toBe(other);
  expect(mergeValidationChanges([other], [change])).toEqual([other]);
  const replacement = { ...account, cookie: "sentra-account:replacement" };
  expect(mergeValidationChanges([replacement], [change])[0]).toBe(replacement);
});
