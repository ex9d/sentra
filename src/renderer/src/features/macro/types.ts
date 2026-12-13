import type { NativeSession } from "@renderer/api/native";

export type MacroActionKind =
  | "wait"
  | "keyDown"
  | "keyUp"
  | "mouseMove"
  | "mouseDown"
  | "mouseUp"
  | "scroll"
  | "waitImage"
  | "ifImage";

export interface MacroAction {
  kind: MacroActionKind;
  key?: number;
  x?: number;
  y?: number;
  delayMs?: number;
  durationMs?: number;
  templateId?: number;
  threshold?: number;
  skipCount?: number;
  invert?: boolean;
}

export interface MacroProgram {
  version: 2;
  id: string;
  name: string;
  description?: string;
  actions: MacroAction[];
  speed: number;
  loops: number;
  accountId?: string;
}

export interface PlanterSchedule {
  id: string;
  name: string;
  field: string;
  programId: string;
  builtin?: PlanterFieldRoute;
  rotation?: PlanterRotation;
  intervalMinutes: number;
  nextDueAt: number;
  enabled: boolean;
}

export type PlanterLane = 1 | 2 | 3;

export interface PlanterRotation {
  lane: PlanterLane;
  startMinute: number;
  durationMinutes: number;
}

export interface PlanterFieldRoute {
  readyImageId?: number;
  resultImageId?: number;
}

export type CollectionCategory =
  | "dispenser"
  | "bugRun"
  | "quest"
  | "buff"
  | "memoryMatch"
  | "misc";

export const BUILTIN_COLLECTION_ITEMS = [
  {
    key: "honeydis",
    label: "Honey Dispenser",
    category: "dispenser",
    group: "Dispensers",
    intervalMinutes: 60,
  },
  {
    key: "treatdis",
    label: "Treat Dispenser",
    category: "dispenser",
    group: "Dispensers",
    intervalMinutes: 60,
  },
  {
    key: "blueberrydis",
    label: "Blueberry Dispenser",
    category: "dispenser",
    group: "Dispensers",
    intervalMinutes: 240,
  },
  {
    key: "strawberrydis",
    label: "Strawberry Dispenser",
    category: "dispenser",
    group: "Dispensers",
    intervalMinutes: 240,
  },
  {
    key: "coconutdis",
    label: "Coconut Dispenser",
    category: "dispenser",
    group: "Dispensers",
    intervalMinutes: 240,
  },
  {
    key: "gluedis",
    label: "Glue Dispenser",
    category: "dispenser",
    group: "Dispensers",
    intervalMinutes: 1320,
  },
  {
    key: "royaljellydis",
    label: "Royal Jelly Dispenser",
    category: "dispenser",
    group: "Dispensers",
    intervalMinutes: 1320,
  },
  {
    key: "antpass",
    label: "Ant Pass Dispenser",
    category: "dispenser",
    group: "Passes & Quests",
    intervalMinutes: 120,
  },
  {
    key: "robopass",
    label: "Robo Pass Dispenser",
    category: "dispenser",
    group: "Passes & Quests",
    intervalMinutes: 1320,
  },
  {
    key: "clock",
    label: "Wealth Clock",
    category: "buff",
    group: "Buffs",
    intervalMinutes: 60,
  },
  {
    key: "stickerstack",
    label: "Sticker Stack",
    category: "buff",
    group: "Buffs",
    intervalMinutes: 60,
  },
  {
    key: "windshrine",
    label: "Wind Shrine",
    category: "buff",
    group: "Buffs",
    intervalMinutes: 60,
  },
  {
    key: "normalmm",
    label: "Normal Memory Match",
    category: "memoryMatch",
    group: "Memory Match",
    intervalMinutes: 120,
  },
  {
    key: "megamm",
    label: "Mega Memory Match",
    category: "memoryMatch",
    group: "Memory Match",
    intervalMinutes: 120,
  },
  {
    key: "nightmm",
    label: "Night Memory Match",
    category: "memoryMatch",
    group: "Memory Match",
    intervalMinutes: 120,
  },
  {
    key: "extrememm",
    label: "Extreme Memory Match",
    category: "memoryMatch",
    group: "Memory Match",
    intervalMinutes: 120,
  },
  {
    key: "wintermm",
    label: "Winter Memory Match",
    category: "memoryMatch",
    group: "Memory Match",
    intervalMinutes: 120,
  },
  {
    key: "stockings",
    label: "Stockings",
    category: "misc",
    group: "Beesmas",
    intervalMinutes: 60,
  },
  {
    key: "wreath",
    label: "Honey Wreath",
    category: "misc",
    group: "Beesmas",
    intervalMinutes: 60,
  },
  {
    key: "feast",
    label: "Beesmas Feast",
    category: "misc",
    group: "Beesmas",
    intervalMinutes: 90,
  },
  {
    key: "gingerbread",
    label: "Gingerbread House",
    category: "misc",
    group: "Beesmas",
    intervalMinutes: 120,
  },
  {
    key: "snowmachine",
    label: "Snow Machine",
    category: "misc",
    group: "Beesmas",
    intervalMinutes: 120,
  },
  {
    key: "candles",
    label: "Candles",
    category: "misc",
    group: "Beesmas",
    intervalMinutes: 240,
  },
  {
    key: "samovar",
    label: "Samovar",
    category: "misc",
    group: "Beesmas",
    intervalMinutes: 360,
  },
  {
    key: "lidart",
    label: "Onett's Lid Art",
    category: "misc",
    group: "Beesmas",
    intervalMinutes: 480,
  },
  {
    key: "honeystorm",
    label: "Honeystorm",
    category: "misc",
    group: "Miscellaneous",
    intervalMinutes: 360,
  },
  {
    key: "stickerprinter",
    label: "Sticker Printer",
    category: "misc",
    group: "Miscellaneous",
    intervalMinutes: 60,
  },
  {
    key: "blender",
    label: "Blender",
    category: "misc",
    group: "Miscellaneous",
    intervalMinutes: 60,
  },
  {
    key: "honeylb",
    label: "Honey Leaderboard",
    category: "misc",
    group: "Miscellaneous",
    intervalMinutes: 60,
  },
  {
    key: "gummybeacon",
    label: "Gummy Beacon",
    category: "misc",
    group: "Miscellaneous",
    intervalMinutes: 60,
  },
  {
    key: "rbpdelevel",
    label: "Robo Bear Delevel",
    category: "misc",
    group: "Miscellaneous",
    intervalMinutes: 60,
  },
] as const satisfies ReadonlyArray<{
  key: string;
  label: string;
  category: CollectionCategory;
  group: string;
  intervalMinutes: number;
}>;

export type BuiltinCollectionKey =
  (typeof BUILTIN_COLLECTION_ITEMS)[number]["key"];

export const BUILTIN_COLLECTION_KEYS = BUILTIN_COLLECTION_ITEMS.map(
  (item) => item.key,
) as [BuiltinCollectionKey, ...BuiltinCollectionKey[]];

export interface CollectionSchedule {
  id: string;
  name: string;
  category: CollectionCategory;
  programId: string;
  builtin?: BuiltinCollectionKey;
  intervalMinutes: number;
  nextDueAt: number;
  enabled: boolean;
}

export interface MovementCalibration {
  speedStudsPerSecond: number;
  keyDelayMs: number;
  legStuds: number;
}

export interface BssAccountSettings {
  moveSpeed: number;
  keyDelayMs: number;
  sprinklerSlot: number | null;
  navigation?: {
    enabled: boolean;
    preferredHiveSlot: number;
    beeCount: number;
    maxResets: number;
    moveMethod?: "walk" | "cannon";
    fastPineReturn?: boolean;
    claimMethod?: "preferredFirst" | "firstAvailable";
  };
}

export interface MacroPreferences {
  startDelaySeconds: number;
  loadTimeoutSeconds: number;
  detectionFps: 1 | 2 | 4;
}

export const GATHER_FIELD_POSITIONS = [
  "topLeft",
  "top",
  "topRight",
  "left",
  "center",
  "right",
  "bottomLeft",
  "bottom",
  "bottomRight",
] as const;
export type GatherFieldPosition = (typeof GATHER_FIELD_POSITIONS)[number];
export const FIELD_OFFSET_STUDS = { min: 1, max: 16, default: 8 } as const;

export interface BssProfile {
  automaticNavigation?: boolean;
  field: string;
  fieldPosition?: GatherFieldPosition;
  fieldOffsetStuds?: number;
  pattern: "rectangle" | "snake" | "stationary" | "script";
  scriptPattern?: { name: string; source: string } | null;
  scriptAlignment?: number;
  scriptStartYaw?: number;
  scriptHighAlignment?: boolean;
  scriptCameraTaps?: boolean;
  toolClicks?: boolean;
  gatherShiftLock?: boolean;
  gatherSeconds: number;
  minimumGatherSeconds?: number;
  moveMs: number;
  movement?: MovementCalibration;
  rows: number;
  patternWidth?: number;
  patternLength?: number;
  patternRepetitions?: number;
  patternRotation?: number;
  patternInvert?: boolean;
  sprinklerSlot?: number | null;
  consumables?: Array<{
    id: string;
    slot: number;
    intervalSeconds: number;
    enabled: boolean;
  }>;
  loops: number;
  routeProgramId?: string;
  returnProgramId?: string;
  convertSeconds: number;
  backpackTemplateId?: number;
  backpackThreshold?: number;
  planters: PlanterSchedule[];
  collections?: CollectionSchedule[];
  fieldRotation?: GatherField[];
  fieldDefaults?: GatherField[];
  jobPriority?: "earliestDue" | "plantersFirst" | "collectionsFirst";
}

export type GatherField = Omit<
  BssProfile,
  | "loops"
  | "planters"
  | "collections"
  | "fieldRotation"
  | "fieldDefaults"
  | "jobPriority"
  | "automaticNavigation"
> & { id: string };

export interface MacroTarget {
  pid: number;
  windowId: number;
  focused: boolean;
  minimized: boolean;
  visible: boolean;
  width: number;
  height: number;
}

export interface MacroRuntime {
  id: number;
  accountId: string;
  sessionId: string;
  programId: string;
  state:
    | "idle"
    | "running"
    | "paused"
    | "completed"
    | "stopped"
    | "recording"
    | "error";
  statusAvailable?: boolean;
  actionIndex: number;
  loop: number;
  elapsedMs: number;
  error?: string | null;
  heldKeys: number;
  heldButtons: number;
  recordingActions?: number;
  task?: string;
  target: MacroTarget;
}

export type Capability = boolean | string;
export interface MacroCapabilities {
  platform: string;
  backend: string;
  input: Capability;
  recording: Capability;
  capture: Capability;
  background: Capability;
  minimized: Capability;
  keyboardIsolation: Capability;
  mouseIsolation: Capability;
  permissionRequired: string[];
  emergencyHotkey: string;
}

export interface CapturedFrame {
  width: number;
  height: number;
  bgra: string;
  timestamp: number;
}

export interface ImageTemplate {
  id: number;
  name: string;
  width: number;
  height: number;
  bgra: string;
  x: number;
  y: number;
}

export interface MacroSnapshot {
  reporting?: { status: unknown };
  capabilities: MacroCapabilities;
  sessions: NativeSession[];
  programs: MacroProgram[];
  runtimes: MacroRuntime[];
  profiles: Record<string, BssProfile>;
  accountSettings?: Record<string, BssAccountSettings>;
  templates: ImageTemplate[];
  recording?: number | null;
  migrationErrors?: Array<{
    id?: string;
    name?: string;
    error: string;
    kind?: "profile" | "accountSetup" | "accountSetupRecord";
    accountId?: string;
  }>;
  logs: Array<{
    timestamp?: number;
    level?: string;
    task?: string;
    message: string;
    accountId?: string;
  }>;
}

export const canUse = (capability: Capability | undefined) =>
  capability === true || capability === "supported";

export function capabilityLabel(capability: Capability | undefined): string {
  if (capability === true) return "Supported";
  if (capability === false) return "Unsupported";
  return capability || "Not tested";
}

export const defaultBssProfile = (): BssProfile => ({
  field: "Sunflower",
  fieldPosition: "center",
  fieldOffsetStuds: FIELD_OFFSET_STUDS.default,
  pattern: "rectangle",
  toolClicks: true,
  gatherShiftLock: false,
  gatherSeconds: 300,
  moveMs: 500,
  rows: 4,
  loops: 1,
  convertSeconds: 0,
  planters: [],
});

export const BSS_FIELDS = [
  "Sunflower",
  "Dandelion",
  "Mushroom",
  "Blue Flower",
  "Clover",
  "Spider",
  "Bamboo",
  "Strawberry",
  "Pineapple",
  "Stump",
  "Cactus",
  "Pumpkin",
  "Pine Tree",
  "Rose",
  "Mountain Top",
  "Coconut",
  "Pepper",
];
