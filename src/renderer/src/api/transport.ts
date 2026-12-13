import { Buffer } from "buffer";
import { z } from "zod";
import {
  invokeNative,
  type NativeHttpRequest,
  type NativeHttpResponse,
} from "./native";
interface RequestOptions {
  method?: string;
  url: string;
  cookie?: string;
  body?: unknown;
  headers?: Record<string, string>;
  returnHeaders?: boolean;
  csrf?: boolean;
}
export class RequestError extends Error {
  constructor(
    message: string,
    public statusCode?: number,
    public headers?: Record<string, string | string[]>,
    public body?: string,
  ) {
    super(message);
    this.name = "RequestError";
  }
}
function check(response: NativeHttpResponse): void {
  if (response.status < 200 || response.status >= 300) {
    throw new RequestError(
      `Request failed with status ${response.status}`,
      response.status,
      response.headers,
      response.body,
    );
  }
}
export async function safeRequest<Result>(
  options: RequestOptions,
): Promise<Result> {
  const response = await invokeNative("roblox_http", {
    request: {
      url: options.url,
      method: options.method ?? "GET",
      credential: options.cookie,
      headers: { "content-type": "application/json", ...options.headers },
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
      csrf: options.csrf,
    },
  });
  check(response);
  const data = response.body ? JSON.parse(response.body) : {};
  return (
    options.returnHeaders ? { data, headers: response.headers } : data
  ) as Result;
}
export async function request<Result>(
  schema: z.ZodType<Result>,
  options: RequestOptions,
): Promise<Result> {
  return schema.parse(await safeRequest<unknown>(options));
}
export async function requestWithCsrf<Result>(
  schema: z.ZodType<Result>,
  options: RequestOptions,
): Promise<Result> {
  return request(schema, { ...options, csrf: true });
}
export async function safeFetchText(url: string): Promise<string> {
  const response = await invokeNative("roblox_http", { request: { url } });
  check(response);
  return response.body;
}
export async function safeFetchBuffer(url: string): Promise<Buffer> {
  const response = await invokeNative("roblox_http", {
    request: { url, binary: true },
  });
  check(response);
  return Buffer.from(response.body, "base64");
}
export function isAllowedRobloxHost(host: string): boolean {
  return (
    host === "roblox.com" ||
    host.endsWith(".roblox.com") ||
    host.endsWith(".rbxcdn.com")
  );
}
export async function nativeFetch(
  input: string | URL | Request,
  options?: RequestInit,
): Promise<Response> {
  const headers = new Headers(
    options?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  const cookieHeader = headers.get("cookie");
  headers.delete("cookie");
  headers.delete("user-agent");
  // Only sanitized browser headers enter Request; native code owns credentials.
  const inputRequest = new Request(input, { ...options, headers });
  if (inputRequest.signal.aborted)
    throw new DOMException("Request aborted", "AbortError");
  const request: NativeHttpRequest = {
    url: inputRequest.url,
    method: inputRequest.method,
    headers: Object.fromEntries(inputRequest.headers.entries()),
    credential: cookieHeader?.replace(/^\.ROBLOSECURITY=/, ""),
    body: inputRequest.body ? await inputRequest.text() : undefined,
    binary: true,
    csrf:
      Boolean(cookieHeader) && !["GET", "HEAD"].includes(inputRequest.method),
  };
  if (inputRequest.signal.aborted)
    throw new DOMException("Request aborted", "AbortError");
  const response = await invokeNative("roblox_http", { request });
  if (inputRequest.signal.aborted)
    throw new DOMException("Request aborted", "AbortError");
  return new Response(
    response.status === 204 ||
      response.status === 205 ||
      response.status === 304 ||
      request.method === "HEAD"
      ? null
      : Uint8Array.from(Buffer.from(response.body, "base64")),
    {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    },
  );
}
