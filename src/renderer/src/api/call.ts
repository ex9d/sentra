import { z } from "zod";
import { NativeError } from "./native";
import { nativeOperations } from "./nativeOperations";
import type { OperationMap } from "./operation";
import { operations } from "./roblox/operations";
const localOperations: OperationMap = operations;
const unitResponseSchema = z
  .union([z.null(), z.undefined()])
  .transform(() => undefined);
export function callVoidApi(name: string, ...args: unknown[]): Promise<void> {
  return callApi(name, unitResponseSchema, ...args);
}
export async function callApi<Result>(
  name: string,
  schema: z.ZodType<Result>,
  ...args: unknown[]
): Promise<Result> {
  const local = localOperations[name];
  const native = nativeOperations[name];
  if (!local && !native)
    throw new NativeError({
      code: "UNAVAILABLE",
      message: `This workflow is not available in the native application: ${name}`,
    });
  const result = native
    ? await native(...args)
    : await local.execute(...local.schema.parse(args));
  const validated = schema.safeParse(result);
  if (!validated.success) {
    throw new NativeError({
      code: "INVALID_RESPONSE",
      message: `Unexpected response for ${name}: ${validated.error.issues.map((issue) => issue.path.join(".") || "response").join(", ")}`,
    });
  }
  return validated.data;
}
