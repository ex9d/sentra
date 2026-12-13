#!/usr/bin/env node
/** Supplied-data utilities. No weights, downloads, game access or Python runtime. */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  readFile,
  writeFile,
  appendFile,
  mkdir,
  realpath,
  stat,
  readdir,
} from "node:fs/promises";
import {
  resolve,
  relative,
  dirname,
  extname,
  basename,
  join,
  isAbsolute,
  sep,
} from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

const IMAGE_SUFFIXES = new Set([".png", ".jpg", ".jpeg", ".bmp", ".webp"]);
function insist(condition, message) {
  if (!condition) throw new Error(message);
}
export async function sha256File(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
function execute(file, args, input) {
  return new Promise((accept, reject) => {
    const child = spawn(file, args, {
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
    });
    let stdout = "",
      stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("The model tool exceeded its time limit"));
    }, 3_600_000);
    child.stdout.on("data", (bytes) => {
      stdout += bytes;
      if (stdout.length > 8 * 1024 * 1024) child.kill();
    });
    child.stderr.on("data", (bytes) => {
      if (stderr.length < 65536) stderr += bytes;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      code === 0
        ? accept(stdout)
        : reject(
            new Error(stderr.trim() || `Model tool exited with code ${code}`),
          );
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
export async function imageDimensions(path) {
  let sharp;
  try {
    sharp = (await import("sharp")).default;
  } catch (error) {
    if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
  }
  let width, height;
  if (sharp) {
    const image = sharp(path, {
      limitInputPixels: 16384 * 16384,
      failOn: "warning",
    });
    ({ width, height } = await image.metadata());
    await image.stats(); // Decode the supplied image; metadata alone is insufficient.
  } else {
    insist(
      process.platform === "darwin",
      "Image checks require the optional Node package sharp on this platform.",
    );
    const output = await execute("/usr/bin/sips", [
      "-g",
      "pixelWidth",
      "-g",
      "pixelHeight",
      path,
    ]);
    width = Number(/pixelWidth:\s*(\d+)/.exec(output)?.[1]);
    height = Number(/pixelHeight:\s*(\d+)/.exec(output)?.[1]);
  }
  insist(
    Number.isInteger(width) &&
      Number.isInteger(height) &&
      width > 0 &&
      height > 0 &&
      width <= 16384 &&
      height <= 16384,
    "Unsupported or unreadable image dimensions",
  );
  return [width, height];
}
async function dataset(filename) {
  const source = await realpath(filename);
  const specification = JSON.parse(await readFile(source, "utf8"));
  const names = specification.names;
  insist(
    Array.isArray(names) &&
      names.length > 0 &&
      names.every((name) => typeof name === "string" && name.trim()),
    "Dataset names must be a nonempty list of class names",
  );
  insist(
    new Set(names).size === names.length,
    "Dataset class names must be unique",
  );
  insist(
    specification.root === undefined || typeof specification.root === "string",
    "Dataset root must be a path",
  );
  const root = await realpath(
    resolve(dirname(source), specification.root ?? "."),
  );
  insist((await stat(root)).isDirectory(), "Dataset root must be a directory");
  return { root, specification };
}
async function contained(root, path) {
  const actual = await realpath(resolve(root, path));
  const delta = relative(root, actual);
  insist(
    delta !== ".." && !delta.startsWith(`..${sep}`) && !isAbsolute(delta),
    "Dataset paths must stay inside the declared root",
  );
  return actual;
}
export function parseLabels(text, classes) {
  const labels = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const values = line.trim().split(/\s+/);
    insist(
      values.length === 5 && /^\d+$/.test(values[0]),
      `Invalid label at line ${index + 1}`,
    );
    const [category, x, y, width, height] = values.map(Number);
    insist(
      Number.isInteger(category) &&
        category < classes &&
        [x, y, width, height].every(Number.isFinite),
      `Invalid class or coordinate at line ${index + 1}`,
    );
    insist(
      width > 0 &&
        height > 0 &&
        x - width / 2 >= -1e-6 &&
        y - height / 2 >= -1e-6 &&
        x + width / 2 <= 1 + 1e-6 &&
        y + height / 2 <= 1 + 1e-6,
      `Annotation leaves the image at line ${index + 1}`,
    );
    labels.push([category, x, y, width, height]);
  }
  return labels;
}
async function files(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) result.push(...(await files(path)));
    else if (IMAGE_SUFFIXES.has(extname(path).toLowerCase())) result.push(path);
  }
  return result.sort();
}
export async function validateDataset(filename) {
  const { root, specification } = await dataset(filename);
  const report = { classes: specification.names, splits: {} };
  const seen = new Map();
  for (const split of ["train", "val"]) {
    const directory = await contained(
      root,
      specification[split] ?? `images/${split}`,
    );
    insist(
      (await stat(directory)).isDirectory() &&
        basename(dirname(directory)) === "images",
      "Use the YOLO images/train and images/val directory layout",
    );
    const images = await files(directory);
    insist(images.length > 0, `The ${split} split contains no images`);
    const counts = Array(specification.names.length).fill(0);
    let negatives = 0;
    for (const image of images) {
      await contained(root, image);
      await imageDimensions(image);
      const digest = await sha256File(image);
      insist(
        !seen.has(digest),
        "Duplicate screenshot or train/validation leakage",
      );
      seen.set(digest, image);
      const label = join(
        root,
        "labels",
        basename(directory),
        relative(directory, image).replace(/\.[^.]+$/, ".txt"),
      );
      await contained(root, label);
      const labels = parseLabels(await readFile(label, "utf8"), counts.length);
      if (!labels.length) negatives++;
      for (const [category] of labels) counts[category]++;
    }
    report.splits[split] = {
      images: images.length,
      negative_images: negatives,
      objects_per_class: counts,
    };
  }
  return { root, specification, report };
}
function argumentsFrom(argv) {
  const [command, ...rest] = argv;
  const options = {},
    positional = [];
  for (let index = 0; index < rest.length; index++) {
    const token = rest[index];
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const values = [];
    while (index + 1 < rest.length && !rest[index + 1].startsWith("--"))
      values.push(rest[++index]);
    insist(values.length > 0, `Missing value for ${token}`);
    insist(!Object.hasOwn(options, token.slice(2)), `Repeated option ${token}`);
    options[token.slice(2)] = values;
  }
  return { command, options, positional };
}
function one(args, key, fallback) {
  const values = args.options[key];
  insist(values === undefined || values.length === 1, `Choose one --${key}`);
  const value = values?.[0] ?? fallback;
  insist(value !== undefined, `Missing --${key}`);
  return value;
}
async function backend(args, request) {
  const filename = await realpath(one(args, "backend"));
  insist(
    !/\.(py|pyw)$/i.test(filename),
    "Choose a native or Node backend; Python backends are not supported",
  );
  const node = /\.(mjs|cjs|js)$/i.test(filename);
  const output = await execute(
    node ? process.execPath : filename,
    node ? [filename] : [],
    JSON.stringify({ schemaVersion: 1, command: args.command, ...request }) +
      "\n",
  );
  const result = JSON.parse(output);
  insist(
    result &&
      typeof result === "object" &&
      !Array.isArray(result) &&
      !result.error,
    "The backend returned an invalid result",
  );
  return result;
}
export async function run(argv) {
  if (!argv.length || argv.includes("--help"))
    return {
      usage:
        "node model_pipeline.mjs validate DATASET | annotate DATASET IMAGE LABELS --category N --box X Y WIDTH HEIGHT | export --weights MODEL.onnx --name NAME --version VERSION --license LICENSE --dataset-id ID --classes CLASS... [--size 640] | train/evaluate/benchmark/quantize ... --backend NATIVE_OR_NODE_EXECUTABLE",
      backend:
        "Receives schemaVersion:1 JSON on stdin; returns JSON on stdout. No Python or automatic package/model downloads. See docs/macro/MODEL_TOOLS.md.",
    };
  const args = argumentsFrom(argv);
  if (args.command === "validate")
    return (await validateDataset(args.positional[0])).report;
  if (args.command === "annotate") {
    const { specification } = await dataset(args.positional[0]);
    const image = await realpath(args.positional[1]);
    const [width, height] = await imageDimensions(image);
    const category = Number(one(args, "category"));
    const box = args.options.box?.map(Number);
    insist(
      Number.isInteger(category) &&
        category >= 0 &&
        category < specification.names.length,
      "Unknown annotation class",
    );
    insist(
      box?.length === 4 && box.every(Number.isFinite),
      "Provide --box X Y WIDTH HEIGHT",
    );
    const [x, y, w, h] = box;
    insist(
      x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= width && y + h <= height,
      "Provide a positive pixel box wholly inside the image",
    );
    const target = resolve(args.positional[2]);
    let current = "";
    try {
      current = await readFile(target, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    parseLabels(current, specification.names.length);
    await mkdir(dirname(target), { recursive: true });
    const row = [
      (x + w / 2) / width,
      (y + h / 2) / height,
      w / width,
      h / height,
    ]
      .map((value) => value.toFixed(8))
      .join(" ");
    await appendFile(
      target,
      `${current && !current.endsWith("\n") ? "\n" : ""}${category} ${row}\n`,
    );
    return { labels: target, class: specification.names[category] };
  }
  if (args.command === "export") {
    let model = await realpath(one(args, "weights"));
    if (extname(model).toLowerCase() !== ".onnx")
      model = await realpath(
        (await backend(args, { weights: model, options: args.options })).onnx,
      );
    insist(
      extname(model).toLowerCase() === ".onnx" &&
        (await stat(model)).size > 0 &&
        (await stat(model)).size <= 512 * 1024 * 1024,
      "Supply a nonempty ONNX model up to 512 MiB",
    );
    const size = Number(one(args, "size", "640")),
      confidence = Number(one(args, "confidence", "0.4")),
      nms = Number(one(args, "nms", "0.5"));
    const classes = args.options.classes;
    insist(
      Number.isInteger(size) &&
        size >= 32 &&
        size <= 1536 &&
        size % 32 === 0 &&
        Number.isFinite(confidence) &&
        confidence >= 0 &&
        confidence <= 1 &&
        Number.isFinite(nms) &&
        nms >= 0 &&
        nms <= 1,
      "Invalid dimensions or confidence/NMS threshold",
    );
    insist(
      classes?.length &&
        classes.every((value) => value.trim()) &&
        new Set(classes).size === classes.length,
      "Supply unique --classes",
    );
    const digest = await sha256File(model);
    const manifest = {
      schemaVersion: 1,
      name: one(args, "name"),
      version: one(args, "version"),
      path: basename(model),
      sha256: digest,
      inputWidth: size,
      inputHeight: size,
      classes,
      objectness: false,
      confidence,
      nmsThreshold: nms,
      license: one(args, "license"),
      dataset: one(args, "dataset-id"),
      validation: { onnxSchema: "not checked", accuracy: "not evaluated" },
    };
    const destination = model.replace(/\.onnx$/i, ".manifest.json");
    try {
      await stat(destination);
      throw new Error(
        "Choose a model without an existing manifest; original files are retained",
      );
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await writeFile(destination, JSON.stringify(manifest, null, 2) + "\n", {
      flag: "wx",
    });
    return {
      onnx: model,
      manifest: destination,
      sha256: digest,
      notice:
        "Integrity manifest only; ONNX schema and accuracy were not checked",
    };
  }
  insist(
    ["train", "evaluate", "benchmark", "quantize"].includes(args.command),
    "Unknown model command; use --help",
  );
  // These frameworks have no installed non-Python equivalent. Require an
  // explicitly supplied implementation rather than pretending to train a model.
  one(args, "backend");
  const request = { options: args.options, positional: args.positional };
  if (["train", "evaluate"].includes(args.command)) {
    const size = Number(one(args, "size", "640"));
    insist(
      Number.isInteger(size) && size >= 32 && size <= 1536 && size % 32 === 0,
      "Choose an image size divisible by32 between32 and1536",
    );
    one(args, "output");
    const data = await validateDataset(args.positional[0]);
    request.dataset = {
      root: data.root,
      specification: data.specification,
      report: data.report,
    };
    request.pretrained = false;
    if (args.command === "train") {
      const architecture = await realpath(one(args, "architecture"));
      const epochs = Number(one(args, "epochs", "100")),
        workers = Number(one(args, "workers", "1"));
      insist(
        /\.ya?ml$/i.test(architecture) &&
          !/(^|\n)\s*download\s*:/.test(await readFile(architecture, "utf8")),
        "Supply a local architecture YAML without download actions",
      );
      insist(
        Number.isInteger(epochs) &&
          epochs >= 1 &&
          epochs <= 10000 &&
          Number.isInteger(workers) &&
          workers >= 0 &&
          workers <= 8,
        "Invalid epochs or worker count",
      );
    } else await realpath(one(args, "weights"));
  }
  if (args.command === "benchmark") {
    await realpath(args.positional[0]);
    await imageDimensions(await realpath(args.positional[1]));
    const iterations = Number(one(args, "iterations", "50"));
    insist(
      Number.isInteger(iterations) && iterations >= 1 && iterations <= 10000,
      "Choose1–10000 measured iterations",
    );
  }
  if (args.command === "quantize") {
    const original = await realpath(args.positional[0]);
    const output = resolve(one(args, "output"));
    insist(original !== output, "Choose a separate output model");
    try {
      await stat(output);
      throw new Error(
        "Choose a new output path so the original model is retained",
      );
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  const result = await backend(args, request);
  if (args.command === "quantize") {
    const output = await realpath(result.model);
    insist(
      output !== (await realpath(args.positional[0])) &&
        (await stat(output)).size > 0,
      "Backend must produce a separate nonempty model",
    );
    result.sha256 = await sha256File(output);
  }
  return result;
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  run(process.argv.slice(2))
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
