import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import ts from "typescript";
export function rendererContracts(source) {
  const file = ts.createSourceFile(
    "native.ts",
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const declaration = file.statements.find(
    (statement) =>
      ts.isInterfaceDeclaration(statement) &&
      statement.name.text === "NativeCommands",
  );
  if (!declaration) throw new Error("NativeCommands interface is missing");
  const commands = new Map();
  for (const member of declaration.members) {
    if (
      !ts.isPropertySignature(member) ||
      !member.type ||
      !ts.isTypeReferenceNode(member.type) ||
      member.type.typeName.getText(file) !== "Command"
    ) {
      throw new Error(
        "NativeCommands must contain named Command<Input, Output> properties",
      );
    }
    const name = member.name.getText(file);
    const input = member.type.typeArguments?.[0];
    const parameters = new Map();
    if (input && ts.isTypeLiteralNode(input)) {
      for (const parameter of input.members) {
        if (!ts.isPropertySignature(parameter) || !parameter.type)
          throw new Error(`Unsupported input declaration: ${name}`);
        const type = parameter.type.getText(file);
        parameters.set(parameter.name.getText(file), {
          optional:
            Boolean(parameter.questionToken) ||
            /\b(null|undefined)\b/.test(type),
          type,
        });
      }
    } else if (
      !input ||
      input.getText(file).replace(/\s/g, "") !== "Record<string,never>"
    ) {
      throw new Error(`Unsupported input declaration: ${name}`);
    }
    if (commands.has(name))
      throw new Error(`Duplicate renderer command: ${name}`);
    commands.set(name, parameters);
  }
  return commands;
}
function splitParameters(source) {
  const parameters = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if ("<([{".includes(character)) depth += 1;
    else if (">)]}".includes(character)) depth -= 1;
    else if (character === "," && depth === 0) {
      parameters.push(source.slice(start, index).trim());
      start = index + 1;
    }
  }
  parameters.push(source.slice(start).trim());
  return parameters.filter(Boolean);
}
export function rustContracts(source) {
  const commands = new Map();
  const declarations = source.matchAll(
    /#\[tauri::command\]\s*pub\s+(?:async\s+)?fn\s+(\w+)\s*\(([\s\S]*?)\)\s*->/g,
  );
  for (const declaration of declarations) {
    const parameters = new Map();
    for (const parameter of splitParameters(declaration[2])) {
      const match = parameter.match(/^(\w+)\s*:\s*(.+)$/s);
      if (!match) throw new Error(`Unsupported native parameter: ${parameter}`);
      const [, name, type] = match;
      if (/^(State\s*<|AppHandle\b|WebviewWindow\b|Window\b)/.test(type))
        continue;
      parameters.set(
        name.replace(/_([a-z])/g, (_, character) => character.toUpperCase()),
        { optional: /^Option\s*</.test(type), type },
      );
    }
    if (commands.has(declaration[1]))
      throw new Error(`Duplicate native command: ${declaration[1]}`);
    commands.set(declaration[1], parameters);
  }
  return commands;
}
export function registeredCommands(source) {
  const registration = source.match(
    /tauri::generate_handler!\s*\[([\s\S]*?)\]/,
  );
  if (!registration) throw new Error("Native command registration is missing");
  return registration[1]
    .split(",")
    .map((value) => value.trim().split("::").at(-1))
    .filter(Boolean);
}
export function compareContracts(renderer, native, registered) {
  const failures = [];
  const registrations = new Set(registered);
  if (registrations.size !== registered.length)
    failures.push("Duplicate native command registration");
  const names = new Set([
    ...renderer.keys(),
    ...native.keys(),
    ...registrations,
  ]);
  for (const name of names) {
    if (!renderer.has(name))
      failures.push(`${name}: missing renderer contract`);
    if (!native.has(name)) failures.push(`${name}: missing native command`);
    if (!registrations.has(name)) failures.push(`${name}: not registered`);
    const frontend = renderer.get(name);
    const backend = native.get(name);
    if (!frontend || !backend) continue;
    for (const parameter of new Set([...frontend.keys(), ...backend.keys()])) {
      const frontendParameter = frontend.get(parameter);
      const backendParameter = backend.get(parameter);
      if (!frontendParameter)
        failures.push(`${name}.${parameter}: missing renderer argument`);
      else if (!backendParameter)
        failures.push(`${name}.${parameter}: unknown renderer argument`);
      else if (frontendParameter.optional !== backendParameter.optional)
        failures.push(`${name}.${parameter}: optional/nullability mismatch`);
    }
  }
  return failures;
}
async function main() {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  const commandDirectory = join(root, "src-tauri/src/commands");
  const sources = await Promise.all(
    (await readdir(commandDirectory))
      .filter((file) => file.endsWith(".rs"))
      .map((file) => readFile(join(commandDirectory, file), "utf8")),
  );
  const renderer = rendererContracts(
    await readFile(join(root, "src/renderer/src/api/native.ts"), "utf8"),
  );
  const native = rustContracts(sources.join("\n"));
  const registered = registeredCommands(
    await readFile(join(root, "src-tauri/src/desktop.rs"), "utf8"),
  );
  const failures = compareContracts(renderer, native, registered);
  if (failures.length) throw new Error(failures.join("\n"));
  console.log(
    `Verified ${renderer.size} native command registrations and top-level argument names/nullability.`,
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
