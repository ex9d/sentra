import { delimiter, join } from "node:path";
import { homedir } from "node:os";
import { run } from "@tauri-apps/cli";
process.env.PATH = [join(homedir(), ".cargo", "bin"), process.env.PATH]
  .filter(Boolean)
  .join(delimiter);
await run(process.argv.slice(2), "sentra");
