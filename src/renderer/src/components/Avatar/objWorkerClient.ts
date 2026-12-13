import type { SerializedObject } from "./avatar3DUtils";
let worker: Worker | null = null;
let sequence = 0;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
const pending = new Map<
  number,
  {
    resolve: (value: SerializedObject) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();
function shutdown(error: Error): void {
  worker?.terminate();
  worker = null;
  clearTimeout(idleTimer);
  for (const request of pending.values()) {
    clearTimeout(request.timer);
    request.reject(error);
  }
  pending.clear();
}
export function parseObjOffThread(text: string): Promise<SerializedObject> {
  if (text.length > 16 * 1024 * 1024 || pending.size >= 12)
    return Promise.reject(
      new Error("The model parser is busy or the model is too large"),
    );
  clearTimeout(idleTimer);
  if (!worker) {
    worker = new Worker(new URL("./avatarObject.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onerror = () =>
      shutdown(new Error("The model worker could not load"));
    worker.onmessage = (
      event: MessageEvent<{
        id: number;
        result?: SerializedObject;
        error?: string;
      }>,
    ) => {
      const request = pending.get(event.data.id);
      if (!request) return;
      pending.delete(event.data.id);
      clearTimeout(request.timer);
      if (event.data.error) request.reject(new Error(event.data.error));
      else if (event.data.result) request.resolve(event.data.result);
      else request.reject(new Error("Invalid model response"));
      if (!pending.size)
        idleTimer = setTimeout(
          () => shutdown(new Error("Model worker idle")),
          30000,
        );
    };
  }
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => shutdown(new Error("Model parsing timed out")),
      30000,
    );
    pending.set(id, { resolve, reject, timer });
    worker!.postMessage({ id, text });
  });
}
