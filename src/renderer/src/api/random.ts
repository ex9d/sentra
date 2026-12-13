import { Buffer } from "buffer";
export const randomUUID = (): string => globalThis.crypto.randomUUID();
export function randomBytes(size: number): Buffer {
  if (!Number.isInteger(size) || size < 1 || size > 65536)
    throw new Error("Invalid random byte count");
  return Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(size)));
}
