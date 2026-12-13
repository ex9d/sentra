import * as S from "@shared/ipc-schemas";
import { callApi } from "../call";
import { nativeEvents } from "../events";
export const updaterApi = {
  checkForUpdates: () => callApi("updater_check", S.updateStateSchema),
  downloadUpdate: () => callApi("updater_download", S.updateActionResultSchema),
  installUpdate: () => callApi("updater_install", S.updateActionResultSchema),
  getUpdaterState: () => callApi("updater_get_state", S.updateStateSchema),
  onUpdaterStatus: (callback: (state: S.UpdateState) => void) => {
    const handler = (_event: unknown, state: S.UpdateState) => {
      callback(state);
    };
    nativeEvents.on("updater:status", handler);
    return () => {
      nativeEvents.removeListener("updater:status", handler);
    };
  },
};
