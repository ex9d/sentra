import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { URL } from "node:url";
import {
  compareContracts,
  registeredCommands,
  rendererContracts,
  rustContracts,
} from "./check-contracts.mjs";
const renderer = rendererContracts(`export interface NativeCommands {
  example: Command<{ accountIds: string[]; path?: string; password: string | null }, void>;
  empty: Command<Record<string, never>, string>;
}`);
const native = rustContracts(`#[tauri::command]
pub async fn example(app: AppHandle, state: State<'_, Arc<AppState>>, account_ids: Vec<String>, path: Option<String>, password: Option<String>) -> Result<()> { Ok(()) }
#[tauri::command]
pub fn empty() -> Result<String> { Ok(String::new()) }`);
const registered = registeredCommands(
  "tauri::generate_handler![config::example, crate::commands::files::empty,]",
);
test("checks injected arguments, camelCase names, nested types, and nullable inputs", () => {
  assert.deepEqual(compareContracts(renderer, native, registered), []);
});
test("rejects missing registrations and extra renderer arguments", () => {
  const changed = new Map(renderer);
  changed.set(
    "empty",
    new Map([["unexpected", { optional: false, type: "string" }]]),
  );
  const failures = compareContracts(changed, native, ["example"]);
  assert(failures.includes("empty: not registered"));
  assert(failures.includes("empty.unexpected: unknown renderer argument"));
});
test("rejects optionality drift and duplicate registrations", () => {
  const changed = new Map(renderer);
  changed.set("example", new Map(renderer.get("example")));
  changed.get("example").set("path", { optional: false, type: "string" });
  const failures = compareContracts(changed, native, [
    ...registered,
    "example",
  ]);
  assert(failures.includes("example.path: optional/nullability mismatch"));
  assert(failures.includes("Duplicate native command registration"));
});
test("rejects unsupported contracts instead of silently skipping them", () => {
  assert.throws(() =>
    rendererContracts(
      "export interface NativeCommands { call: Command<UnknownInput, void> }",
    ),
  );
  assert.throws(() => registeredCommands(""));
  assert.throws(() =>
    rustContracts(
      "#[tauri::command] pub fn duplicate() -> Result<()> {} #[tauri::command] pub fn duplicate() -> Result<()> {}",
    ),
  );
});

test("grants fullscreen control only to the local main window", async () => {
  const readJson = async (path) =>
    JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
  const [config, capability] = await Promise.all([
    readJson("../src-tauri/tauri.conf.json"),
    readJson("../src-tauri/capabilities/main.json"),
  ]);
  assert.deepEqual(config.app.security.capabilities, ["main"]);
  assert.equal(capability.identifier, "main");
  assert.deepEqual(capability.windows, ["main"]);
  assert(!capability.webviews?.length);
  assert.equal(capability.local ?? true, true);
  assert.equal(capability.remote, undefined);
  assert(capability.permissions.includes("core:window:allow-is-fullscreen"));
  assert(capability.permissions.includes("core:window:allow-set-fullscreen"));
});
