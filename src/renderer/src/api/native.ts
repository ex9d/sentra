import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
export interface StorageStatus {
  state: "initializing" | "ready" | "locked" | "recovery";
  protected: boolean;
  legacy: boolean;
  configPath: string;
  notice: string | null;
  remainingAttempts: number;
  lockoutSeconds: number;
  canStartFresh: boolean;
}
export interface Bootstrap {
  version: string;
  platform: string;
  architecture: string;
  storage: StorageStatus;
  isolated: boolean;
  features: Record<string, boolean>;
}
export type LaunchTarget =
  | {
      kind: "place";
      placeId: number;
      launchData?: string | null;
    }
  | {
      kind: "server";
      placeId: number;
      jobId: string;
    }
  | {
      kind: "privateLink";
      placeId: number;
      linkCode: string;
    }
  | {
      kind: "privateAccess";
      placeId: number;
      accessCode: string;
    }
  | {
      kind: "shareLink";
      code: string;
      linkType: string;
    }
  | {
      kind: "shareLinkV2";
      code: string;
    }
  | {
      kind: "universe";
      universeId: number;
    }
  | {
      kind: "followUser";
      userId: number;
    };
export type ParsedTarget =
  | {
      kind: "target";
      target: LaunchTarget;
    }
  | {
      kind: "username";
      name: string;
    }
  | {
      kind: "jobIdOnly";
      jobId: string;
    }
  | {
      kind: "invalid" | "unsupported";
      reason: string;
    };
export interface NativeProcess {
  pid: number;
  startedAt: number;
  name: string;
  executable: string;
  cpuPercent: number;
  memoryBytes: number;
}
export interface NativeSession {
  id: string;
  accountId: string;
  username: string;
  userId: string;
  placeId: number;
  jobId: string | null;
  process: NativeProcess;
  trackerId: number;
  logFile: string | null;
  startedAt: number;
  status:
    | "starting"
    | "running"
    | "disconnected"
    | "left"
    | "crashed"
    | "restarting"
    | "stopping"
    | "stopped"
    | "failed";
  restartCount: number;
  restartAttempts: number;
  lastError: string | null;
  retryAt: number | null;
  antiAfkEnabled: boolean;
  lastAntiAfkAt: number | null;
}
export interface PerformanceProfile {
  fpsCapEnabled?: boolean;
  fpsCap?: number;
  lowGraphics?: boolean;
  autoRestart?: boolean;
  maxRestartAttempts?: number;
  restartDelaySeconds?: number;
}
export interface ProfilePreview {
  source: string;
  settings: PerformanceProfile;
  ignoredFields: string[];
}
export interface NativeHttpRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string | null;
  credential?: string | null;
  binary?: boolean;
  csrf?: boolean;
}
export interface NativeHttpResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
}
export interface NativeEvent {
  name: string;
  payload: unknown;
}
export interface BatchProgress {
  id: string;
  accountId?: string;
  stage: "launching" | "launched" | "failed" | "finished" | "cancelled";
  completed: number;
  total: number;
  error?: string;
}
export interface InstallationProgress {
  id: string;
  stage:
    | "preparing"
    | "downloading"
    | "extracting"
    | "verifying"
    | "completed"
    | "failed"
    | "cancelled";
  message: string;
  package: number;
  totalPackages: number;
  downloadedBytes: number;
  totalBytes: number | null;
  path: string | null;
}
type Command<Input, Output> = {
  input: Input;
  output: Output;
};
export interface NativeCommands {
  bootstrap: Command<Record<string, never>, Bootstrap>;
  config_read: Command<
    {
      key: string;
    },
    unknown
  >;
  macro_command: Command<
    {
      action: string;
      sessionId?: string;
      accountId?: string;
      programId?: string;
      contextId?: number;
      program?: unknown;
      profile?: unknown;
      profileBase?: unknown;
      template?: unknown;
      model?: unknown;
      policy?: unknown;
      all?: boolean;
    },
    unknown
  >;
  config_write: Command<
    {
      key: string;
      value: unknown;
    },
    void
  >;
  config_list_edit: Command<
    {
      key: "favoriteGames" | "favoriteItems" | "customFonts" | "launchPresets";
      action: "add" | "remove";
      value: unknown;
    },
    void
  >;
  config_recover: Command<
    {
      action: "reload" | "import" | "reset" | "fresh";
      path?: string;
    },
    StorageStatus
  >;
  accounts_get: Command<Record<string, never>, import("../types").Account[]>;
  accounts_save: Command<
    {
      accounts: import("../types").Account[];
      expectedAccounts: import("../types").Account[];
      generatedAccountId?: string;
    },
    void
  >;
  vault_unlock: Command<
    {
      password: string;
    },
    StorageStatus
  >;
  vault_lock: Command<Record<string, never>, void>;
  vault_set_password: Command<
    {
      password: string | null;
      current?: string | null;
    },
    void
  >;
  vault_activity: Command<Record<string, never>, void>;
  vault_status: Command<Record<string, never>, StorageStatus>;
  account_reveal: Command<
    {
      accountId: string;
      password?: string;
    },
    string
  >;
  account_secret: Command<
    {
      accountId: string;
      field: "cookie" | "password";
      password?: string;
    },
    string
  >;
  accounts_export_cookies: Command<
    {
      accountIds: string[];
      password?: string;
    },
    string
  >;
  quick_login_complete: Command<
    {
      code: string;
      privateKey: string;
    },
    string
  >;
  roblox_http: Command<
    {
      request: NativeHttpRequest;
    },
    NativeHttpResponse
  >;
  target_parse: Command<
    {
      input: string;
    },
    ParsedTarget
  >;
  roblox_launch: Command<
    {
      request: {
        accountId: string;
        target: LaunchTarget;
        installPath?: string;
      };
    },
    NativeSession
  >;
  roblox_launch_input: Command<
    {
      accountId: string;
      input: string;
      installPath?: string;
    },
    NativeSession
  >;
  batch_launch: Command<
    {
      accountIds: string[];
      input: string;
      delayMs?: number;
    },
    string
  >;
  batch_cancel: Command<
    {
      id: string;
    },
    void
  >;
  sessions_get: Command<Record<string, never>, NativeSession[]>;
  session_action: Command<
    {
      id: string;
      action:
        | "stop"
        | "untrack"
        | "restart"
        | "antiAfkEnable"
        | "antiAfkDisable";
    },
    void
  >;
  account_health: Command<
    {
      accountIds: string[];
    },
    {
      accountId: string;
      status: "valid" | "invalid" | "rateLimited" | "unavailable";
      checkedAt: number;
    }[]
  >;
  roblox_login: Command<
    {
      flow?: "login" | "signup";
    },
    string
  >;
  roblox_browser: Command<
    {
      accountId: string;
      url?: string;
    },
    void
  >;
  performance_parse: Command<
    {
      text: string;
    },
    ProfilePreview
  >;
  performance_apply: Command<
    {
      profile: PerformanceProfile;
    },
    void
  >;
  performance_export: Command<Record<string, never>, string>;
  catalog_query: Command<
    {
      operation: "status" | "count" | "search" | "all" | "item" | "sales";
      query?: string;
      limit?: number;
      offset?: number;
      ids?: number[];
    },
    unknown
  >;
  file_pick: Command<
    {
      purpose:
        | "installation"
        | "backupImport"
        | "configImport"
        | "backupExport"
        | "diagnostics"
        | "font"
        | "cursor"
        | "macroModel"
        | "assetSave";
      suggestedName?: string;
    },
    string | null
  >;
  logs_command: Command<
    {
      action: "list" | "read" | "delete" | "deleteAll" | "open";
      filename?: string;
    },
    unknown
  >;
  backup_export: Command<
    {
      accountIds: string[];
      password: string;
      path?: string;
    },
    string
  >;
  backup_import: Command<
    {
      path: string;
      password: string;
      format?: "backup" | "generated";
    },
    import("../types").Account[]
  >;
  diagnostics_get: Command<Record<string, never>, string>;
  recent_places: Command<Record<string, never>, string[]>;
  network_log: Command<
    {
      action: "status" | "start" | "stop" | "path";
    },
    unknown
  >;
  discord_command: Command<
    {
      action: "state" | "enable" | "disable" | "tab" | "mode" | "text";
      value?: string | null;
    },
    unknown
  >;
  window_command: Command<
    {
      action:
        | "focus"
        | "tile"
        | "minimize"
        | "restore"
        | "minimizeAll"
        | "restoreAll";
      sessionId?: string;
      pattern?: "grid" | "rows" | "columns" | "cascade";
      spacing?: number;
      columns?: number;
      width?: number;
      height?: number;
    },
    unknown
  >;
  file_save_text: Command<
    {
      path: string;
      text: string;
    },
    void
  >;
  file_download: Command<
    {
      url: string;
      path: string;
    },
    void
  >;
  installation_command: Command<
    {
      action:
        | "list"
        | "getFlags"
        | "setFlags"
        | "open"
        | "launch"
        | "restoreFlags"
        | "customizeFont"
        | "customizeCursor";
      path?: string;
      flags?: unknown;
      source?: string;
    },
    unknown
  >;
  installation_versions: Command<
    Record<string, never>,
    {
      binaryType: string;
      version: string;
      upload: string;
    }[]
  >;
  installation_manage: Command<
    {
      action: "status" | "install" | "cancel" | "remove";
      version?: string;
      id?: string;
      path?: string;
    },
    InstallationProgress | string | null
  >;
  processes_get: Command<Record<string, never>, NativeProcess[]>;
  system_open_url: Command<
    {
      url: string;
    },
    void
  >;
  system_focus: Command<Record<string, never>, void>;
  system_info: Command<
    {
      kind:
        | "hasConfig"
        | "network"
        | "events"
        | "clearEvents"
        | "updater"
        | "userAgents";
    },
    unknown
  >;
}
export class NativeError extends Error {
  readonly code: string;
  constructor(error: unknown) {
    const value =
      typeof error === "object" && error !== null
        ? (error as {
            code?: string;
            message?: string;
          })
        : undefined;
    const code = value?.code ?? "NATIVE_ERROR";
    super(
      value?.message ??
        (code === "LOCKED"
          ? "Unlock the account vault before continuing"
          : code === "CANCELLED"
            ? "The operation was cancelled"
            : typeof error === "string"
              ? error
              : error instanceof Error
                ? error.message
                : "The native operation failed"),
    );
    this.name = "NativeError";
    this.code = code;
  }
}
export const isDesktop = () => isTauri();
export async function invokeNative<Name extends keyof NativeCommands>(
  name: Name,
  args: NativeCommands[Name]["input"],
): Promise<NativeCommands[Name]["output"]> {
  if (!isDesktop()) {
    throw new NativeError({
      code: "DESKTOP_REQUIRED",
      message:
        "This feature needs the Sentra desktop application. Run npm run dev to start Tauri.",
    });
  }
  try {
    return await invoke<NativeCommands[Name]["output"]>(name, args);
  } catch (error) {
    throw new NativeError(error);
  }
}
export function subscribeSafely<Event>(
  register: (handler: (event: Event) => void) => Promise<() => void>,
  handler: (event: Event) => void,
  onError: (error: unknown) => void = console.error,
): () => void {
  let cancelled = false;
  let dispose: (() => void) | undefined;
  void register((event) => {
    if (!cancelled) handler(event);
  })
    .then((unlisten) => {
      if (cancelled) unlisten();
      else dispose = unlisten;
    })
    .catch((error) => {
      if (!cancelled) onError(error);
    });
  return () => {
    if (cancelled) return;
    cancelled = true;
    dispose?.();
    dispose = undefined;
  };
}
export function onNativeEvent(
  handler: (event: NativeEvent) => void,
): () => void {
  if (!isDesktop()) return () => {};
  const stopEvents = subscribeSafely<NativeEvent>(
    (callback) =>
      listen<NativeEvent>("sentra://event", (event) => callback(event.payload)),
    handler,
  );
  const stopResync = subscribeSafely<NativeEvent>(
    (callback) =>
      listen("sentra://resync", () =>
        callback({ name: "resync", payload: null }),
      ),
    handler,
  );
  return () => {
    stopEvents();
    stopResync();
  };
}
