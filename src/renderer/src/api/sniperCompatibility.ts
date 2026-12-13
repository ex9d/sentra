import { resolvePrimaryAccount } from "../utils/primaryAccount";
import { z } from "zod";
import { readAccounts, readConfig } from "./data";
import { onNativeEvent } from "./native";
import { request } from "./transport";
import { parseUsernameCandidates } from "./usernames";

type EventName =
  | "valid"
  | "taken"
  | "censored"
  | "progress"
  | "completed"
  | "error";
type EventData = {
  sessionId: string;
  username: string;
  checked: number;
  total: number;
  loop: number;
  totalLoops: number;
  counts: ResultCounts;
  error?: string;
};
export const sniperPreviewLimit = 200;
const fileChunkSize = 128 * 1024;
const usernamePattern = /^[a-zA-Z0-9_]{3,20}$/;
const separatorPattern = /[\s,;]/;
type Category = "valid" | "taken" | "censored";
type ResultCounts = Record<Category, number>;
interface SniperSession {
  id: string;
  usernames: string[];
  usernameCount: number;
  fileName?: string;
  valid: string[];
  taken: string[];
  censored: string[];
  counts: ResultCounts;
  checked: number;
  currentLoop: number;
  totalLoops: number;
  interval: number;
  status: "idle" | "running" | "paused" | "completed";
}
type FileCursor = {
  batches: AsyncGenerator<string[]>;
  batch: string[];
  offset: number;
  reading?: Promise<void>;
};
type ActiveSession = SniperSession & {
  file?: File;
  cursor?: FileCursor;
};
let session: ActiveSession | null = null;
let controller: AbortController | null = null;
let stopNative: (() => void) | undefined;
const listeners = new Map<EventName, Set<(data: EventData) => void>>();

function subscribe(name: EventName, callback: (data: EventData) => void) {
  const group = listeners.get(name) ?? new Set();
  group.add(callback);
  listeners.set(name, group);
  return () => {
    group.delete(callback);
    if (!group.size) listeners.delete(name);
  };
}
function emit(
  name: EventName,
  current: SniperSession,
  username = "",
  error?: string,
) {
  const data: EventData = {
    sessionId: current.id,
    username,
    checked: current.checked,
    total: current.usernameCount * current.totalLoops,
    loop: current.currentLoop,
    totalLoops: current.totalLoops,
    counts: { ...current.counts },
    error,
  };
  for (const callback of listeners.get(name) ?? []) callback(data);
}
function find(id: string) {
  if (!session || session.id !== id)
    throw new Error("Load a username list to begin");
  return session;
}
function delay(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const finish = () => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, milliseconds);
    signal.addEventListener("abort", finish, { once: true });
  });
}
async function* readUsernameBatches(
  file: File,
  signal?: AbortSignal,
  onProgress?: (percent: number) => void,
) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let remainder = "";
  let reportedPercent = 0;
  for (let offset = 0; offset < file.size; offset += fileChunkSize) {
    if (signal?.aborted) throw new Error("Username import cancelled");
    const end = Math.min(offset + fileChunkSize, file.size);
    const bytes = await file.slice(offset, end).arrayBuffer();
    if (signal?.aborted) throw new Error("Username import cancelled");
    const chunk =
      remainder + decoder.decode(bytes, { stream: end < file.size });
    const usernames = chunk.split(/[\s,;]+/);
    remainder =
      end < file.size && !separatorPattern.test(chunk.slice(-1))
        ? (usernames.pop() ?? "")
        : "";
    if (remainder.length > 20)
      throw new Error("Use 3–20 letters, digits, or underscores per username");
    const batch = usernames.filter(Boolean);
    if (batch.some((username) => !usernamePattern.test(username)))
      throw new Error("Use 3–20 letters, digits, or underscores per username");
    if (onProgress) {
      const percent = Math.floor((end / file.size) * 100);
      if (percent !== reportedPercent) {
        reportedPercent = percent;
        onProgress(percent);
      }
    }
    if (batch.length) yield batch;
  }
}

async function readNextBatch(cursor: FileCursor) {
  const next = await cursor.batches.next();
  cursor.batch = next.value ?? [];
  cursor.offset = 0;
}

function resetScan(current: ActiveSession) {
  current.cursor = undefined;
  current.valid = [];
  current.taken = [];
  current.censored = [];
  current.counts = { valid: 0, taken: 0, censored: 0 };
  current.checked = 0;
  current.currentLoop = 0;
}

async function run(
  current: ActiveSession,
  credential: string,
  signal: AbortSignal,
) {
  try {
    const total = current.usernameCount * current.totalLoops;
    while (current.checked < total && !signal.aborted) {
      const offset = current.checked % current.usernameCount;
      const loop = Math.floor(current.checked / current.usernameCount) + 1;
      let username = current.usernames[offset];
      let cursor: FileCursor | undefined;
      if (current.file) {
        if (!current.cursor || current.currentLoop !== loop) {
          current.cursor = {
            batches: readUsernameBatches(current.file),
            batch: [],
            offset: 0,
          };
        }
        current.currentLoop = loop;
        cursor = current.cursor;
        if (cursor.offset === cursor.batch.length) {
          cursor.reading ??= readNextBatch(cursor).finally(() => {
            cursor.reading = undefined;
          });
          await cursor.reading;
        }
        if (signal.aborted || session !== current) return;
        username = cursor.batch[cursor.offset];
        if (!username)
          throw new Error(
            "The username list ended early. Select the file again.",
          );
      }
      current.currentLoop = loop;
      const query = new URLSearchParams({
        Username: username,
        Context: "Signup",
      });
      const result = await request(
        z.object({ code: z.number(), message: z.string().optional() }),
        {
          url: `https://auth.roblox.com/v1/usernames/validate?${query}`,
          headers: { cookie: `.ROBLOSECURITY=${credential}` },
        },
      );
      if (signal.aborted || session !== current) return;
      const category =
        result.code === 0 ? "valid" : result.code === 1 ? "taken" : "censored";
      current.checked += 1;
      if (cursor) cursor.offset += 1;
      if (current.file || !current[category].includes(username)) {
        current.counts[category] += 1;
        if (current[category].length < sniperPreviewLimit)
          current[category].push(username);
        emit(category, current, username);
      }
      emit("progress", current);
      if (current.checked < total) await delay(current.interval, signal);
    }
    if (!signal.aborted && session === current) {
      current.status = "completed";
      emit("completed", current);
    }
  } catch (error) {
    if (!signal.aborted && session === current) {
      current.status = "paused";
      emit(
        "error",
        current,
        "",
        error instanceof Error ? error.message : "Username validation failed",
      );
    }
  }
}

function openSession(
  candidates: string[],
  usernameCount: number,
  loopEnabled: boolean,
  loopCount: number,
  interval: number,
  fileName?: string,
  file?: File,
) {
  if (!Number.isInteger(loopCount) || loopCount < 1 || loopCount > 25)
    throw new Error("Choose between 1 and 25 passes");
  if (!Number.isFinite(interval))
    throw new Error("Choose a valid check interval");
  controller?.abort();
  session = {
    id: crypto.randomUUID(),
    usernames: candidates,
    usernameCount,
    fileName,
    file,
    valid: [],
    taken: [],
    censored: [],
    counts: { valid: 0, taken: 0, censored: 0 },
    checked: 0,
    currentLoop: 0,
    totalLoops: loopEnabled ? loopCount : 1,
    interval: Math.max(1000, Math.min(60_000, interval)),
    status: "idle",
  };
  stopNative ??= onNativeEvent((event) => {
    if (
      event.name === "configuration-reset" ||
      (event.name === "storage-changed" &&
        (event.payload as { state: string }).state !== "ready")
    ) {
      controller?.abort();
      controller = null;
      session = null;
      stopNative?.();
      stopNative = undefined;
    }
  });
  return { success: true, sessionId: session.id, usernameCount };
}

export const sniperCompatibility = {
  async createSession(
    usernames: string[],
    proxies: string[],
    loopEnabled: boolean,
    loopCount: number,
    interval: number,
  ) {
    if (proxies.length)
      throw new Error("Proxy rotation is not enabled in the native build");
    const candidates = parseUsernameCandidates(usernames.join("\n"));
    return openSession(
      candidates,
      candidates.length,
      loopEnabled,
      loopCount,
      interval,
    );
  },
  async createFileSession(
    file: File,
    loopEnabled: boolean,
    loopCount: number,
    interval: number,
    signal: AbortSignal,
    onProgress: (percent: number) => void,
  ) {
    let usernameCount = 0;
    let smallList: Set<string> | undefined = new Set();
    for await (const batch of readUsernameBatches(file, signal, onProgress)) {
      usernameCount += batch.length;
      if (!smallList) continue;
      for (const username of batch) {
        smallList.add(username);
        if (smallList.size > sniperPreviewLimit) {
          smallList = undefined;
          break;
        }
      }
    }
    if (signal.aborted) throw new Error("Username import cancelled");
    if (!usernameCount)
      throw new Error("The file does not contain any usernames");
    const candidates = smallList ? [...smallList] : [];
    return openSession(
      candidates,
      smallList?.size ?? usernameCount,
      loopEnabled,
      loopCount,
      interval,
      file.name,
      smallList ? undefined : file,
    );
  },
  async getSession(id: string) {
    if (!session || session.id !== id) return { success: false, session: null };
    const { file, cursor, ...snapshot } = session;
    return { success: true, session: structuredClone(snapshot) };
  },
  async startSniper(id: string, accountId?: string | null) {
    const current = find(id);
    if (current.status === "running") return { success: true };
    if (accountId === null)
      return {
        success: false,
        error:
          "Select one account or set a primary account before checking usernames.",
      };
    const previousStatus = current.status;
    controller?.abort();
    const attempt = new AbortController();
    controller = attempt;
    current.status = "running";
    try {
      const [accounts, settings] = await Promise.all([
        readAccounts(),
        accountId === undefined
          ? readConfig<{ primaryAccountId: string | null }>("settings")
          : undefined,
      ]);
      if (
        attempt.signal.aborted ||
        session !== current ||
        controller !== attempt
      )
        return { success: false, error: "The username check was cancelled" };
      const account = accountId
        ? accounts.find((entry) => entry.id === accountId)
        : resolvePrimaryAccount(accounts, settings?.primaryAccountId);
      if (!account?.cookie || account.cookieInvalid)
        throw new Error(
          account || accountId
            ? "Sign in to the account you're using before checking usernames."
            : "Add a signed-in account before checking usernames.",
        );
      if (previousStatus === "completed" || current.checked === 0)
        resetScan(current);
      void run(current, account.cookie, attempt.signal);
      return { success: true };
    } catch (error) {
      if (
        !attempt.signal.aborted &&
        session === current &&
        controller === attempt
      )
        current.status = previousStatus;
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Could not start username checks",
      };
    }
  },
  async pauseSession(id: string) {
    const current = find(id);
    controller?.abort();
    current.status = "paused";
    return { success: true };
  },
  async stopSession(id: string) {
    const current = find(id);
    controller?.abort();
    current.status = "idle";
    current.cursor = undefined;
    current.checked = 0;
    current.currentLoop = 0;
    return { success: true };
  },
  async clearSession(id: string) {
    if (session?.id === id) {
      controller?.abort();
      controller = null;
      session = null;
      stopNative?.();
      stopNative = undefined;
    }
    return { success: true };
  },
  onValid: (callback: (data: EventData) => void) =>
    subscribe("valid", callback),
  onTaken: (callback: (data: EventData) => void) =>
    subscribe("taken", callback),
  onCensored: (callback: (data: EventData) => void) =>
    subscribe("censored", callback),
  onProgress: (callback: (data: EventData) => void) =>
    subscribe("progress", callback),
  onCompleted: (callback: (data: EventData) => void) =>
    subscribe("completed", callback),
  onError: (callback: (data: EventData) => void) =>
    subscribe("error", callback),
};
