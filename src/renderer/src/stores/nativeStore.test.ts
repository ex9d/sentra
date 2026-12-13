import { expect, it } from "vitest";
import { bootstrapFixture, sessionFixture } from "../tests/fixtures";
import { createNativeStore, runtimeActions } from "./nativeStore";
it("clears private runtime data on lock and ignores late session events", () => {
  const store = createNativeStore();
  store.dispatch(runtimeActions.initialized(bootstrapFixture()));
  store.dispatch(runtimeActions.sessionsChanged([sessionFixture()]));
  store.dispatch(
    runtimeActions.batchChanged({
      id: "batch",
      stage: "launching",
      completed: 0,
      total: 2,
    }),
  );
  expect(store.getState().runtime.sessions).toHaveLength(1);
  store.dispatch(
    runtimeActions.storageChanged(bootstrapFixture("locked").storage),
  );
  store.dispatch(runtimeActions.sessionsChanged([sessionFixture()]));
  expect(store.getState().runtime.sessions).toEqual([]);
  expect(store.getState().runtime.batch).toBeNull();
});
