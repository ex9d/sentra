import { api } from "@renderer/api";
import type { LogMetadata } from "@shared/ipc-schemas/system";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "../../../../../shared/queryKeys";
export function useLogs(options?: { refetchInterval?: number | false }) {
  return useQuery({
    queryKey: queryKeys.logs.list(),
    queryFn: () => api.getLogs() as Promise<LogMetadata[]>,
    refetchInterval: options?.refetchInterval ?? false,
    staleTime: 5000,
  });
}
export function useLogContent(filename: string | null) {
  return useQuery({
    queryKey: queryKeys.logs.content(filename ?? "unknown"),
    queryFn: () => api.getLogContent(filename!) as Promise<string>,
    enabled: Boolean(filename),
  });
}
export function useDeleteLog() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (filename: string) => api.deleteLog(filename),
    onSuccess: (_, filename) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.logs.list() });
      queryClient.removeQueries({ queryKey: queryKeys.logs.content(filename) });
    },
  });
}
export function useDeleteAllLogs() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.deleteAllLogs(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.logs.list() });
      queryClient.removeQueries({ queryKey: queryKeys.logs.all });
    },
  });
}
