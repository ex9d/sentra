import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { nativeOperations } from "./nativeOperations";
import { operations } from "./roblox/operations";
it("every exposed facade operation has a concrete implementation", () => {
  const directory = join(process.cwd(), "src/renderer/src/api/facade");
  const names = readdirSync(directory)
    .filter((file) => file.endsWith(".ts"))
    .flatMap((file) =>
      [
        ...readFileSync(join(directory, file), "utf8").matchAll(
          /call(?:Void)?Api\(\s*"([a-z_]+)"/g,
        ),
      ].map((match) => match[1]),
    );
  const implemented = new Set([
    ...Object.keys(operations),
    ...Object.keys(nativeOperations),
  ]);
  expect(
    [...new Set(names)].filter((name) => !implemented.has(name)).sort(),
  ).toEqual([]);
});
