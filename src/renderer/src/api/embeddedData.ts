import JSON5 from "json5";
export function parseEmbeddedData(html: string, variable: string): unknown {
  if (
    html.length > 16 * 1024 * 1024 ||
    !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(variable)
  ) {
    throw new Error("Embedded data exceeds safe parsing limits");
  }
  const match = new RegExp(
    `\\b(?:var|let|const)\\s+${variable}\\s*=\\s*([\\[{])`,
  ).exec(html);
  if (!match) return null;
  const start = match.index + match[0].length - 1;
  let depth = 0;
  let quote = "";
  let escaped = false;
  for (let position = start; position < html.length; position += 1) {
    const character = html[position];
    if (quote) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = "";
      continue;
    }
    if (character === '"' || character === "'") quote = character;
    else if (character === "[" || character === "{") {
      depth += 1;
      if (depth > 128) throw new Error("Embedded data is too deeply nested");
    } else if (character === "]" || character === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON5.parse(html.slice(start, position + 1), (key, value) => {
            if (["__proto__", "prototype", "constructor"].includes(key))
              throw new Error("Unsafe embedded property");
            return value;
          });
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}
