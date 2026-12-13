import { expect, it } from "vitest";
import { readPreparationProgress } from "./ClientPreparation";

it("accepts native connection progress and rejects malformed events", () => {
  const progress = {
    accountId: "account",
    preparationId: 1,
    phase: "waitingForJoin",
    message: "Joining",
    elapsedMs: 2000,
    timeoutMs: 120000,
    sessionId: null,
  };
  expect(readPreparationProgress(progress)).toEqual(progress);
  for (const malformed of [
    null,
    {},
    { ...progress, phase: "unknown" },
    { ...progress, elapsedMs: Infinity },
    { ...progress, preparationId: 0 },
    { ...progress, timeoutMs: -1 },
    { ...progress, sessionId: 42 },
  ]) {
    expect(readPreparationProgress(malformed)).toBeNull();
  }
});
