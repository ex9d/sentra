import { z } from "zod";
import { callApi, callVoidApi } from "../call";
const discordStatusModeSchema = z.enum([
  "full",
  "playing",
  "accounts",
  "minimal",
]);
const discordPresenceStateSchema = z.object({
  isEnabled: z.boolean(),
  isConnected: z.boolean(),
  currentGame: z
    .object({
      name: z.string(),
      placeId: z.string(),
      thumbnailUrl: z.string().optional(),
    })
    .nullable(),
  currentTab: z.string().nullable(),
  statusMode: discordStatusModeSchema,
  customStatusText: z.string().nullable(),
  accountCount: z.number(),
});
export const discordRPCApi = {
  enableDiscordRPC: () => callApi("discord_rpc_enable", z.boolean()),
  disableDiscordRPC: () => callVoidApi("discord_rpc_disable"),
  getDiscordRPCState: () =>
    callApi("discord_rpc_get_state", discordPresenceStateSchema),
  setDiscordRPCTab: (tabId: string | null) =>
    callVoidApi("discord_rpc_set_tab", tabId),
  isDiscordRPCEnabled: () => callApi("discord_rpc_is_enabled", z.boolean()),
  setDiscordRPCStatusMode: (
    mode: "full" | "playing" | "accounts" | "minimal",
  ) => callVoidApi("discord_rpc_set_status_mode", mode),
  setDiscordRPCCustomText: (text: string | null) =>
    callVoidApi("discord_rpc_set_custom_text", text),
  getDiscordRPCStatusMode: () =>
    callApi("discord_rpc_get_status_mode", discordStatusModeSchema),
  getDiscordRPCCustomText: () =>
    callApi("discord_rpc_get_custom_text", z.string().nullable()),
};
