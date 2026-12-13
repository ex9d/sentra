import {
  configureStore,
  createSlice,
  type PayloadAction,
} from "@reduxjs/toolkit";
import { useDispatch, useSelector, useStore } from "react-redux";
import type {
  BatchProgress,
  Bootstrap,
  NativeSession,
  StorageStatus,
} from "../api/native";
interface RuntimeState {
  bootstrap: Bootstrap | null;
  sessions: NativeSession[];
  batch: BatchProgress | null;
  error: string | null;
}
const initialState: RuntimeState = {
  bootstrap: null,
  sessions: [],
  batch: null,
  error: null,
};
const runtime = createSlice({
  name: "runtime",
  initialState,
  reducers: {
    initialized(state, action: PayloadAction<Bootstrap>) {
      state.bootstrap = action.payload;
      state.error = null;
    },
    storageChanged(state, action: PayloadAction<StorageStatus>) {
      if (state.bootstrap) state.bootstrap.storage = action.payload;
      if (action.payload.state !== "ready") {
        state.sessions = [];
        state.batch = null;
      }
    },
    sessionsChanged(state, action: PayloadAction<NativeSession[]>) {
      if (state.bootstrap?.storage.state === "ready")
        state.sessions = action.payload;
    },
    batchChanged(state, action: PayloadAction<BatchProgress | null>) {
      if (state.bootstrap?.storage.state === "ready")
        state.batch = action.payload;
    },
    failed(state, action: PayloadAction<string>) {
      state.error = action.payload;
    },
  },
});
export const runtimeActions = runtime.actions;
export const createNativeStore = () =>
  configureStore({ reducer: { runtime: runtime.reducer } });
export const nativeStore = createNativeStore();
export type NativeState = ReturnType<typeof nativeStore.getState>;
export const useNativeSelector = useSelector.withTypes<NativeState>();
export const useNativeDispatch =
  useDispatch.withTypes<typeof nativeStore.dispatch>();
export const useRuntimeStore = useStore.withTypes<typeof nativeStore>();
