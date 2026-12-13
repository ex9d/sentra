import { invokeNative } from "@renderer/api/native";
import { z } from "zod";
import {
  BSS_FIELDS,
  BUILTIN_COLLECTION_KEYS,
  FIELD_OFFSET_STUDS,
  GATHER_FIELD_POSITIONS,
} from "./types";
import {
  DAY_MINUTES,
  MAX_PLANTER_BLOCKS_PER_LANE,
  MAX_PLANTER_TRACKS,
  PLANTER_LANES,
  ROTATION_STEP_MINUTES,
  planterLayoutIssue,
} from "./planterSettings";
import type {
  BssProfile,
  GatherField,
  CapturedFrame,
  ImageTemplate,
  MacroProgram,
  MacroSnapshot,
  PlanterRotation,
} from "./types";

export interface MacroCommand {
  action: string;
  accountId?: string;
  sessionId?: string;
  programId?: string;
  contextId?: number;
  program?: unknown;
  profile?: BssProfile;
  profileBase?: Pick<BssProfile, "planters" | "collections">;
  template?: ImageTemplate;
  all?: boolean;
  model?: unknown;
  policy?: unknown;
}

export async function macroCommand<T = unknown>(
  args: MacroCommand,
): Promise<T> {
  const result = await invokeNative("macro_command", args);
  if (
    args.all &&
    ["pause", "resume", "stop", "release"].includes(args.action) &&
    result &&
    typeof result === "object" &&
    "errors" in result &&
    Array.isArray(result.errors) &&
    result.errors.length
  ) {
    const messages = result.errors.map((failure: unknown) =>
      failure && typeof failure === "object" && "error" in failure
        ? String(failure.error)
        : "A macro could not complete the requested action.",
    );
    throw new Error([...new Set(messages)].join("\n"));
  }
  return result as T;
}

export const macroApi = {
  snapshot: () => macroCommand<MacroSnapshot>({ action: "snapshot" }),
  save: (program: unknown) =>
    macroCommand<MacroProgram>({ action: "save", program }),
  recordStop: () => macroCommand<MacroProgram>({ action: "recordStop" }),
  capture: (sessionId: string) =>
    macroCommand<CapturedFrame>({ action: "capture", sessionId }),
};

export const importSizeLimit = 4 * 1024 * 1024;
export const macroFileSizeLimit = 32 * 1024 * 1024;
export const macroActionLimit = 100_000;

export async function readMacroFile(file: File): Promise<unknown> {
  if (file.size > macroFileSizeLimit)
    throw new Error("Macro files must be 32 MiB or smaller.");
  const source = await file.text();
  if (new Blob([source]).size > macroFileSizeLimit)
    throw new Error("Macro files must be 32 MiB or smaller.");
  try {
    return JSON.parse(source);
  } catch {
    throw new Error("This file does not contain valid macro JSON.");
  }
}

export function downloadMacro(program: MacroProgram): void {
  if (!program.actions.length || program.actions.length > macroActionLimit)
    throw new Error("A macro needs between 1 and 100,000 actions.");
  const file = new Blob([JSON.stringify(program, null, 2)], {
    type: "application/json",
  });
  if (file.size > macroFileSizeLimit)
    throw new Error(
      "This macro exceeds 32 MiB. Shorten the action sequence before exporting.",
    );
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${program.name.replace(/[^\p{L}\p{N}_-]+/gu, "_") || "macro"}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const optionalReference = z
  .string()
  .max(128)
  .nullish()
  .transform((value) => value ?? undefined);
const optionalPlanterImage = z
  .number()
  .int()
  .min(1)
  .max(0xffffffff)
  .nullish()
  .transform((value) => value ?? undefined);
// Only gameplay settings cross the file boundary. Unknown fields are stripped,
// including account metadata accidentally attached to a profile at runtime.
const bssBaseProfileSchema = z.object({
  automaticNavigation: z.boolean().optional(),
  field: z.enum(BSS_FIELDS),
  fieldPosition: z.enum(GATHER_FIELD_POSITIONS).default("center"),
  fieldOffsetStuds: z
    .number()
    .int()
    .min(FIELD_OFFSET_STUDS.min)
    .max(FIELD_OFFSET_STUDS.max)
    .default(FIELD_OFFSET_STUDS.default),
  pattern: z.enum(["rectangle", "snake", "stationary", "script"]),
  scriptPattern: z
    .object({
      name: z.string().min(1).max(128),
      source: z
        .string()
        .min(1)
        .max(256 * 1024),
    })
    .nullish(),
  scriptAlignment: z.number().min(-200).max(200).optional(),
  scriptStartYaw: z.number().int().min(0).max(7).optional(),
  scriptHighAlignment: z.boolean().optional(),
  scriptCameraTaps: z.boolean().optional(),
  toolClicks: z.boolean().default(true),
  gatherShiftLock: z.boolean().default(false),
  gatherSeconds: z.number().int().min(1).max(3600),
  minimumGatherSeconds: z.number().int().min(0).max(3600).optional(),
  moveMs: z.number().int().min(50).max(10000),
  movement: z
    .object({
      speedStudsPerSecond: z.number().min(1).max(200),
      keyDelayMs: z.number().int().min(0).max(500),
      legStuds: z.number().min(0.25).max(200),
    })
    .nullish()
    .transform((value) => value ?? undefined),
  rows: z.number().int().min(1).max(20),
  patternWidth: z.number().min(0.1).max(100).optional(),
  patternLength: z.number().min(0.1).max(100).optional(),
  patternRepetitions: z.number().int().min(1).max(1000).optional(),
  patternRotation: z
    .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
    .optional(),
  patternInvert: z.boolean().optional(),
  sprinklerSlot: z.number().int().min(1).max(9).nullish(),
  consumables: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        slot: z.number().int().min(1).max(9),
        intervalSeconds: z.number().int().min(1).max(86400),
        enabled: z.boolean(),
      }),
    )
    .max(8)
    .optional(),
  loops: z.number().int().min(0).max(100000),
  jobPriority: z
    .enum(["earliestDue", "plantersFirst", "collectionsFirst"])
    .optional(),
  routeProgramId: optionalReference,
  returnProgramId: optionalReference,
  convertSeconds: z.number().int().min(0).max(600),
  backpackTemplateId: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER)
    .nullish()
    .transform((value) => value ?? undefined),
  backpackThreshold: z.number().min(0).max(1).optional(),
  planters: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        name: z.string().max(128),
        field: z.string(),
        programId: z.string().max(128),
        builtin: z
          .object({
            readyImageId: optionalPlanterImage,
            resultImageId: optionalPlanterImage,
          })
          .strict()
          .nullish()
          .transform((value) => value ?? undefined),
        rotation: z
          .object({
            lane: z.number().int().min(1).max(MAX_PLANTER_TRACKS),
            startMinute: z
              .number()
              .int()
              .min(0)
              .max(DAY_MINUTES - ROTATION_STEP_MINUTES),
            durationMinutes: z
              .number()
              .int()
              .min(ROTATION_STEP_MINUTES)
              .max(DAY_MINUTES),
          })
          .strict()
          .transform(
            ({ lane, ...timing }): PlanterRotation => ({
              ...timing,
              lane: PLANTER_LANES[lane - 1],
            }),
          )
          .nullish()
          .transform((value) => value ?? undefined),
        intervalMinutes: z.number().int().min(1).max(43200),
        nextDueAt: z.number().int().min(0).max(8640000000000000),
        enabled: z.boolean(),
      }),
    )
    .max(MAX_PLANTER_TRACKS * MAX_PLANTER_BLOCKS_PER_LANE),
  collections: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        name: z.string().min(1).max(128),
        category: z.enum([
          "dispenser",
          "bugRun",
          "quest",
          "buff",
          "memoryMatch",
          "misc",
        ]),
        programId: z.string().max(128),
        builtin: z.enum(BUILTIN_COLLECTION_KEYS).optional(),
        intervalMinutes: z.number().int().min(1).max(43200),
        nextDueAt: z.number().int().min(0).max(8640000000000000),
        enabled: z.boolean(),
      }),
    )
    .max(16)
    .optional(),
});
const gatherFieldSchema = bssBaseProfileSchema
  .omit({
    loops: true,
    planters: true,
    collections: true,
    jobPriority: true,
    automaticNavigation: true,
  })
  .extend({ id: z.string().min(1).max(128) });
const bssProfileDraftSchema = bssBaseProfileSchema
  .extend({
    fieldRotation: z.array(gatherFieldSchema).max(16).optional(),
    fieldDefaults: z.array(gatherFieldSchema).max(17).optional(),
  })
  .superRefine((profile, context) => {
    const layoutIssue = planterLayoutIssue(profile.planters);
    if (layoutIssue) {
      context.addIssue({
        code: "custom",
        path: ["planters"],
        message: layoutIssue,
      });
    }
    const planterIds = new Set<string>();
    for (const [index, job] of profile.planters.entries()) {
      const ready = job.builtin?.readyImageId;
      const result = job.builtin?.resultImageId;
      if (
        !job.id.trim() ||
        planterIds.has(job.id) ||
        ((job.enabled || job.builtin) &&
          !BSS_FIELDS.some((field) => field === job.field)) ||
        (ready !== undefined && ready === result) ||
        (job.enabled &&
          (job.builtin ? !ready || !result : !job.programId.trim()))
      ) {
        context.addIssue({
          code: "custom",
          path: ["planters", index],
          message: "Choose a unique planter track, field and interaction.",
        });
      }
      planterIds.add(job.id);
    }
    const builtinTargets = new Set<string>();
    for (const [index, job] of (profile.collections ?? []).entries()) {
      if (
        (job.builtin && (job.programId !== "" || job.intervalMinutes < 60)) ||
        (job.enabled &&
          (job.builtin
            ? builtinTargets.has(job.builtin)
            : !job.programId.trim()))
      ) {
        context.addIssue({
          code: "custom",
          path: ["collections", index],
          message: "Choose a unique routine matching the travel mode.",
        });
      }
      if (job.enabled && job.builtin) builtinTargets.add(job.builtin);
    }
    const ids = new Set<string>();
    for (const [index, field] of (profile.fieldRotation ?? []).entries()) {
      if (!field.id.trim() || ids.has(field.id)) {
        context.addIssue({
          code: "custom",
          path: ["fieldRotation", index, "id"],
          message: "Each field needs a unique card ID.",
        });
      }
      ids.add(field.id);
    }
    const defaults = new Set<string>();
    for (const [index, field] of (profile.fieldDefaults ?? []).entries()) {
      if (!field.id.trim() || defaults.has(field.field))
        context.addIssue({
          code: "custom",
          path: ["fieldDefaults", index],
          message: "Use one default per field.",
        });
      defaults.add(field.field);
    }
  });
const bssProfileSchema = bssProfileDraftSchema.superRefine(
  (profile, context) => {
    for (const [index, job] of profile.planters.entries()) {
      if (job.enabled && !!job.builtin !== !!profile.automaticNavigation) {
        context.addIssue({
          code: "custom",
          path: ["planters", index],
          message: "Choose a planter path matching the travel mode.",
        });
      }
    }
    for (const [index, job] of (profile.collections ?? []).entries()) {
      if (
        job.enabled &&
        (job.builtin
          ? !profile.automaticNavigation
          : !!profile.automaticNavigation)
      ) {
        context.addIssue({
          code: "custom",
          path: ["collections", index],
          message: "Choose a routine matching the travel mode.",
        });
      }
    }
  },
);

export function parseGatherField(value: unknown): GatherField {
  const parsed = gatherFieldSchema.safeParse(value);
  if (!parsed.success)
    throw new Error("Copy a valid Sentra gathering field first.");
  return parsed.data;
}
const bssProfileEnvelope = z
  .object({
    format: z.literal("sentra-bss-profile"),
    version: z.literal(1),
    profile: bssProfileSchema,
  })
  .strict();

export function serializeBssProfile(profile: BssProfile): string {
  const parsed = bssProfileSchema.safeParse(profile);
  if (!parsed.success)
    throw new Error(
      "Correct the Gather settings before exporting this profile.",
    );
  const source = JSON.stringify(
    { format: "sentra-bss-profile", version: 1, profile: parsed.data },
    null,
    2,
  );
  if (new Blob([source]).size > importSizeLimit)
    throw new Error(
      "This profile exceeds 4 MiB. Remove unused script patterns or field cards before exporting.",
    );
  return source;
}

export function parseBssProfileValue(value: unknown): BssProfile {
  const parsed = bssProfileSchema.safeParse(value);
  if (!parsed.success)
    throw new Error(
      "The profile returned invalid settings. Your current settings were kept.",
    );
  return parsed.data;
}

/** Load existing drafts for repair without changing their selected routines. */
export function parseBssProfileDraftValue(value: unknown): BssProfile {
  const parsed = bssProfileDraftSchema.safeParse(value);
  if (!parsed.success)
    throw new Error(
      "The profile returned invalid settings. Your current settings were kept.",
    );
  return parsed.data;
}

export async function readBssProfileFile(file: File): Promise<BssProfile> {
  if (file.size > importSizeLimit)
    throw new Error("Profile files must be 4 MiB or smaller.");
  const source = await file.text();
  if (new Blob([source]).size > importSizeLimit)
    throw new Error("Profile files must be 4 MiB or smaller.");
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    throw new Error("This file does not contain valid profile JSON.");
  }
  const parsed = bssProfileEnvelope.safeParse(value);
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === "version"))
      throw new Error(
        "This profile version is not supported. Use a version 1 export.",
      );
    throw new Error("Choose a valid Sentra Gather profile export.");
  }
  return parsed.data.profile;
}

export function downloadBssProfile(profile: BssProfile): void {
  const url = URL.createObjectURL(
    new Blob([serializeBssProfile(profile)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "sentra-gather-profile.json";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
