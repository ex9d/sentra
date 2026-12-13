import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PATHS_DIR = path.join(ROOT, "paths");
const CATALOG_PATH = path.join(ROOT, "catalog.json");
const MANIFEST_PATH = path.join(ROOT, "SOURCE_MANIFEST.json");
const FORMAT_VERSION = "sentra-bss-routes-v1";

const KEY_CODES = {
  left: 4,
  right: 7,
  interact: 8,
  back: 22,
  forward: 26,
  jump: 44,
  camLeft: 54,
  camRight: 55,
  shift: 225,
};

const ROUTE_DIRS = [
  ["fields", "field"],
  ["returns", "return"],
  ["collections", "collect"],
];

function fail(message, sourcePath = "") {
  const prefix = sourcePath ? `${sourcePath}: ` : "";
  throw new Error(`${prefix}${message}`);
}

function tokenizeLuaRoute(text, sourcePath) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (text.startsWith("--", i)) {
      while (i < text.length && text[i] !== "\n") i += 1;
      continue;
    }
    if ("(){},=".includes(ch)) {
      tokens.push({ type: ch, value: ch, pos: i });
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let val = "";
      i += 1;
      while (i < text.length && text[i] !== quote) {
        if (text[i] === "\\") {
          i += 1;
          if (i >= text.length) fail("Unterminated escape in string", sourcePath);
          const esc = text[i];
          val += esc === "n" ? "\n" : esc === "t" ? "\t" : esc;
          i += 1;
        } else {
          val += text[i];
          i += 1;
        }
      }
      if (i >= text.length) fail("Unterminated string literal", sourcePath);
      i += 1;
      tokens.push({ type: "string", value: val, pos: i });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "-" && /[0-9]/.test(text[i + 1] ?? ""))) {
      const start = i;
      if (ch === "-") i += 1;
      while (i < text.length && /[0-9.]/.test(text[i])) i += 1;
      const num = Number(text.slice(start, i));
      if (!Number.isFinite(num)) fail(`Invalid number ${text.slice(start, i)}`, sourcePath);
      tokens.push({ type: "number", value: num, pos: start });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < text.length && /[A-Za-z0-9_]/.test(text[i])) i += 1;
      tokens.push({ type: "ident", value: text.slice(start, i), pos: start });
      continue;
    }
    fail(`Unexpected token '${ch}'`, sourcePath);
  }
  return tokens;
}

class Parser {
  constructor(tokens, sourcePath) {
    this.tokens = tokens;
    this.sourcePath = sourcePath;
    this.pos = 0;
  }

  peek(offset = 0) {
    return this.tokens[this.pos + offset] ?? null;
  }

  consume(expectedType = null, expectedValue = null) {
    const tok = this.peek();
    if (!tok) fail(`Unexpected end of route script`, this.sourcePath);
    if (expectedType && tok.type !== expectedType) {
      fail(`Expected ${expectedType} but found ${tok.type} (${tok.value})`, this.sourcePath);
    }
    if (expectedValue !== null && tok.value !== expectedValue) {
      fail(`Expected '${expectedValue}' but found '${tok.value}'`, this.sourcePath);
    }
    this.pos += 1;
    return tok;
  }

  parseRoute() {
    this.consume("ident", "return");
    this.consume("ident", "route");
    this.consume("(");
    const body = this.parseTable();
    this.consume(")");
    if (this.pos !== this.tokens.length) {
      fail(`Unexpected trailing token '${this.peek().value}'`, this.sourcePath);
    }
    return body;
  }

  parseTable() {
    this.consume("{");
    const obj = {};
    const list = [];
    let mode = null;
    while (this.peek() && this.peek().type !== "}") {
      if (this.peek().type === "ident" && this.peek(1)?.type === "=") {
        if (mode === "list") fail("Mixed table keys and array items", this.sourcePath);
        mode = "obj";
        const key = this.consume("ident").value;
        this.consume("=");
        obj[key] = this.parseValue();
      } else {
        if (mode === "obj") fail("Mixed object keys and array items", this.sourcePath);
        mode = "list";
        list.push(this.parseValue());
      }
      if (this.peek()?.type === ",") this.consume(",");
    }
    this.consume("}");
    return mode === "obj" ? obj : list;
  }

  parseValue() {
    const tok = this.peek();
    if (!tok) fail("Expected value", this.sourcePath);
    if (tok.type === "string" || tok.type === "number") {
      this.pos += 1;
      return tok.value;
    }
    if (tok.type === "{") {
      return this.parseTable();
    }
    if (tok.type === "ident") {
      const name = this.consume("ident").value;
      if (name === "true") return true;
      if (name === "false") return false;
      if (name === "HoneyDispenserDistance") return { honeyDispenser: true };
      this.consume("(");
      const args = [];
      while (this.peek() && this.peek().type !== ")") {
        args.push(this.parseValue());
        if (this.peek()?.type === ",") this.consume(",");
      }
      this.consume(")");
      return compileCall(name, args, this.sourcePath);
    }
    fail(`Unexpected token ${tok.type}`, this.sourcePath);
  }
}

function keyCode(name, sourcePath) {
  const code = KEY_CODES[name];
  if (!code) fail(`Unknown direction/key name '${name}'`, sourcePath);
  return code;
}

function expectCondition(cond, sourcePath) {
  if (!cond || typeof cond !== "object" || !cond.kind) {
    fail("Expected route condition", sourcePath);
  }
  return cond;
}

function expectStepList(steps, sourcePath) {
  if (!Array.isArray(steps)) fail("Expected array of route steps", sourcePath);
  return steps;
}

function compileCall(name, args, sourcePath) {
  switch (name) {
    case "ramp":
      if (args.length !== 0) fail("ramp() takes no arguments", sourcePath);
      return { op: "ramp" };
    case "cannon":
      if (args.length !== 0) fail("cannon() takes no arguments", sourcePath);
      return { op: "cannon" };
    case "keyDown":
      if (args.length !== 1 || typeof args[0] !== "string") {
        fail("keyDown(name) expects one string key", sourcePath);
      }
      return { op: "down", key: keyCode(args[0], sourcePath) };
    case "keyUp":
      if (args.length !== 1 || typeof args[0] !== "string") {
        fail("keyUp(name) expects one string key", sourcePath);
      }
      return { op: "up", key: keyCode(args[0], sourcePath) };
    case "tap":
      if (args.length !== 1 || typeof args[0] !== "string") {
        fail("tap(name) expects one string key", sourcePath);
      }
      return { op: "tap", key: keyCode(args[0], sourcePath) };
    case "wait":
      if (args.length !== 1 || !Number.isInteger(args[0]) || args[0] <= 0) {
        fail("wait(ms) expects a positive integer", sourcePath);
      }
      return { op: "wait", ms: args[0] };
    case "extraDelay":
      if (args.length !== 1 || !Number.isInteger(args[0]) || args[0] <= 0) {
        fail("extraDelay(ms) expects a positive integer", sourcePath);
      }
      return { op: "extraDelay", ms: args[0] };
    case "walk": {
      if (args.length < 1) fail("walk(tiles, ...keys) expects a distance", sourcePath);
      const dist = args[0];
      const tiles =
        typeof dist === "number" && Number.isFinite(dist) && dist > 0
          ? { fixed: dist }
          : dist && typeof dist === "object" && dist.honeyDispenser === true
            ? { honeyDispenser: true }
            : fail("Invalid walk distance", sourcePath);
      const keys = args.slice(1).map((dir) => keyCode(dir, sourcePath));
      return { op: "walk", tiles, keys };
    }
    case "method":
      if (args[0] !== "walk" && args[0] !== "cannon") {
        fail(`Unknown move method '${args[0]}'`, sourcePath);
      }
      return { kind: "method", value: args[0] };
    case "beesLess":
      return { kind: "beesLess", value: args[0] };
    case "beesMore":
      return { kind: "beesMore", value: args[0] };
    case "hiveIs":
      return { kind: "hiveIs", value: args[0] };
    case "anyOf":
      return {
        kind: "any",
        conditions: args.map((c) => expectCondition(c, sourcePath)),
      };
    case "when":
      if (args.length !== 2) fail("when(condition, steps) expects 2 arguments", sourcePath);
      return {
        op: "if",
        condition: expectCondition(args[0], sourcePath),
        yes: expectStepList(args[1], sourcePath),
        no: [],
      };
    case "branch":
      if (args.length !== 3) fail("branch(condition, yesSteps, noSteps) expects 3 arguments", sourcePath);
      return {
        op: "if",
        condition: expectCondition(args[0], sourcePath),
        yes: expectStepList(args[1], sourcePath),
        no: expectStepList(args[2], sourcePath),
      };
    default:
      fail(`Unknown Sentra route helper '${name}()'`, sourcePath);
  }
}

function validateBranchBalance(steps, routeKey, held = new Set()) {
  const active = new Set(held);
  for (const step of steps) {
    if (step.op === "down") {
      active.add(step.key);
    } else if (step.op === "up") {
      active.delete(step.key);
    } else if (step.op === "walk" && Array.isArray(step.keys)) {
      for (const key of step.keys) active.delete(key);
    } else if (step.op === "if") {
      const yesOut = validateBranchBalance(step.yes, routeKey, active);
      const noOut = validateBranchBalance(step.no ?? [], routeKey, active);
      const same =
        yesOut.size === noOut.size && [...yesOut].every((key) => noOut.has(key));
      if (!same) {
        throw new Error(`${routeKey}: unbalanced held keys across branch`);
      }
      active.clear();
      for (const key of yesOut) active.add(key);
    }
  }
  return active;
}

function buildCatalog() {
  const routes = {};
  const manifestRoutes = [];
  const counts = { fields: 0, returns: 0, collections: 0 };

  for (const [dirName, expectedKind] of ROUTE_DIRS) {
    const dirPath = path.join(PATHS_DIR, dirName);
    const files = fs
      .readdirSync(dirPath)
      .filter((name) => name.endsWith(".lua"))
      .sort();
    counts[dirName] = files.length;
    for (const file of files) {
      const relFile = path.posix.join("paths", dirName, file);
      const absFile = path.join(dirPath, file);
      const raw = fs.readFileSync(absFile);
      const sha256 = crypto.createHash("sha256").update(raw).digest("hex");
      const parsed = new Parser(
        tokenizeLuaRoute(raw.toString("utf8"), relFile),
        relFile,
      ).parseRoute();

      if (typeof parsed.key !== "string" || !parsed.key.startsWith(`${expectedKind}:`)) {
        fail(`Expected key prefix '${expectedKind}:', got '${parsed.key}'`, relFile);
      }
      if (parsed.kind !== expectedKind) {
        fail(`Expected kind '${expectedKind}', got '${parsed.kind}'`, relFile);
      }
      if (routes[parsed.key]) {
        fail(`Duplicate route key '${parsed.key}'`, relFile);
      }
      const steps = expectStepList(parsed.steps, relFile);
      const remaining = validateBranchBalance(steps, parsed.key);
      if (remaining.size > 0) {
        fail(`Unclosed held keys [${[...remaining].join(", ")}]`, relFile);
      }
      routes[parsed.key] = {
        file: relFile,
        sha256,
        steps,
      };
      manifestRoutes.push({
        key: parsed.key,
        kind: parsed.kind,
        target: parsed.target,
        file: relFile,
        sha256,
      });
    }
  }

  const orderedRoutes = Object.fromEntries(
    Object.keys(routes)
      .sort()
      .map((key) => [key, routes[key]]),
  );
  manifestRoutes.sort((a, b) => a.key.localeCompare(b.key));

  if (counts.fields !== 17 || counts.returns !== 17 || counts.collections !== 31) {
    throw new Error(
      `Expected 17 field, 17 return, and 31 collect routes; found ${JSON.stringify(counts)}`,
    );
  }

  return {
    catalogText: `${JSON.stringify({ commit: FORMAT_VERSION, routes: orderedRoutes }, null, 2)}\n`,
    manifestText: `${JSON.stringify(
      {
        format: FORMAT_VERSION,
        paths: manifestRoutes,
      },
      null,
      2,
    )}\n`,
    count: manifestRoutes.length,
  };
}

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--check")) {
  throw new Error("Usage: node generate_catalog.mjs [--check]");
}

const { catalogText, manifestText, count } = buildCatalog();
if (args[0] === "--check") {
  const existingCatalog = fs.existsSync(CATALOG_PATH)
    ? fs.readFileSync(CATALOG_PATH, "utf8")
    : null;
  const existingManifest = fs.existsSync(MANIFEST_PATH)
    ? fs.readFileSync(MANIFEST_PATH, "utf8")
    : null;
  if (existingCatalog !== catalogText || existingManifest !== manifestText) {
    throw new Error(
      "Sentra route catalog or manifest is out of date; run: node native/macro/routes/generate_catalog.mjs",
    );
  }
  console.log(`Verified ${count}/${count} Sentra Lua routes (catalog + manifest up to date).`);
} else {
  fs.writeFileSync(CATALOG_PATH, catalogText, "utf8");
  fs.writeFileSync(MANIFEST_PATH, manifestText, "utf8");
  console.log(`Compiled ${count}/${count} Sentra Lua routes -> catalog.json`);
}
