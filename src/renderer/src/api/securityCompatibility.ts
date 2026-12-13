import { readConfig, writeConfig } from "./data";
import { invokeNative } from "./native";

interface AgentState {
  currentUserAgent: string;
  currentIndex: number;
  autoSwapEnabled: boolean;
  autoSwapIntervalMinutes: number;
  agents: string[];
}
const getState = () =>
  invokeNative("system_info", { kind: "userAgents" }) as Promise<AgentState>;
async function saveAgent(patch: Record<string, unknown>) {
  const settings = await readConfig<{
    userAgentSettings?: Record<string, unknown>;
  }>("settings");
  await writeConfig("settings", {
    userAgentSettings: {
      ...settings.userAgentSettings,
      ...patch,
      selectedAt: Date.now(),
    },
  });
  return getState();
}
const unsupportedHandleUtility = async (): Promise<boolean> => {
  throw new Error(
    "Multi-instance handling is built in. No external utility is required or installed.",
  );
};
export const securityCompatibility = {
  getUserAgentState: getState,
  async getAllUserAgents() {
    return (await getState()).agents;
  },
  async setUserAgentIndex(index: number) {
    const state = await getState();
    if (!Number.isInteger(index) || index < 0 || index >= state.agents.length)
      throw new Error("Choose a supported user agent");
    const result = await saveAgent({ currentUserAgentIndex: index });
    return { userAgent: result.currentUserAgent, index: result.currentIndex };
  },
  async swapUserAgent() {
    const state = await getState();
    return this.setUserAgentIndex(
      (state.currentIndex + 1) % state.agents.length,
    );
  },
  async setAutoSwapUserAgent(enabled: boolean, intervalMinutes: number) {
    if (
      !Number.isInteger(intervalMinutes) ||
      intervalMinutes < 1 ||
      intervalMinutes > 1440
    )
      throw new Error("Choose an interval between 1 and 1440 minutes");
    const state = await getState();
    return saveAgent({
      currentUserAgentIndex: state.currentIndex,
      autoSwapUserAgent: enabled,
      autoSwapIntervalMinutes: intervalMinutes,
    });
  },
  handle64IsInstalled: async () => false,
  handle64Install: unsupportedHandleUtility,
  handle64Uninstall: unsupportedHandleUtility,
};
