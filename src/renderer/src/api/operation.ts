import type { z } from "zod";
export interface LocalOperation {
  schema: z.ZodType<any[]>;
  execute: (...args: any[]) => unknown | Promise<unknown>;
}
export type OperationMap = Record<string, LocalOperation>;
