import { api } from "@renderer/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

const key = ["discordRPCState"] as const;

export function useDiscordPresence() {
  const client = useQueryClient();
  const presence = useQuery({
    queryKey: key,
    queryFn: () => api.getDiscordRPCState(),
    staleTime: 5000,
    // The desktop handshake can finish after the enable command returns.
    refetchInterval: (query) => (query.state.data?.isEnabled ? 5000 : false),
  });
  const refreshPresence = () =>
    client.invalidateQueries({ queryKey: key, exact: true });
  const togglePresence = useMutation({
    mutationFn: (enabled: boolean) =>
      enabled ? api.enableDiscordRPC().then(() => {}) : api.disableDiscordRPC(),
    onSuccess: refreshPresence,
  });
  const enabled = presence.data?.isEnabled ?? false;
  const status = togglePresence.isPending
    ? togglePresence.variables
      ? "Enabling…"
      : "Disabling…"
    : presence.isError
      ? "Status unavailable"
      : presence.isPending
        ? "Checking…"
        : !enabled
          ? "Off"
          : presence.data?.isConnected
            ? "Connected"
            : "Enabled · Not connected";

  return { presence, togglePresence, enabled, status, refreshPresence };
}
