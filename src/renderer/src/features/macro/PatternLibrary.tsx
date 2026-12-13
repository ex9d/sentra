import { useEffect, useRef, useState } from "react";
import { BookOpen, Upload } from "lucide-react";
import { Button } from "@renderer/components/UI/buttons/Button";
import { macroCommand } from "./api";
import { Field, inputClass, Panel } from "./controls";
import type { BssProfile } from "./types";

type Source = {
  id: string;
  name: string;
  source: string;
  sha256?: string;
  builtin?: boolean;
  defaults?: Record<string, unknown>;
};
type Compiled = {
  name: string;
  durationMs: number;
  interrupted: boolean;
  metadata: {
    width: number;
    length: number;
    repetitions: number;
    alignment: number;
    commentSettings?: Record<string, unknown> | null;
  };
  warnings: string[];
};

const FIELD_ALIAS_MAP: Record<string, string> = {
  sunflower: "Sunflower",
  dandelion: "Dandelion",
  mushroom: "Mushroom",
  blueflower: "Blue Flower",
  "blue flower": "Blue Flower",
  clover: "Clover",
  spider: "Spider",
  bamboo: "Bamboo",
  strawberry: "Strawberry",
  pineapple: "Pineapple",
  stump: "Stump",
  cactus: "Cactus",
  pumpkin: "Pumpkin",
  pinetree: "Pine Tree",
  "pine tree": "Pine Tree",
  rose: "Rose",
  mountaintop: "Mountain Top",
  "mountain top": "Mountain Top",
  coconut: "Coconut",
  pepper: "Pepper",
};

const gatherTimeHint = (value: unknown) =>
  typeof value === "number" && value >= 1 && value <= 3600
    ? Math.round(value)
    : undefined;

const startYawHint = (value: unknown) =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= 0 &&
  value <= 7
    ? value
    : undefined;

function previewPattern(source: Source, profile: BssProfile, exact: boolean) {
  return macroCommand<Compiled>({
    action: "previewPattern",
    program: {
      source: source.source,
      settings: {
        speedStudsPerSecond: profile.movement?.speedStudsPerSecond ?? 32,
        keyDelayMs: profile.movement?.keyDelayMs ?? 50,
        width: exact ? (profile.patternWidth ?? null) : null,
        length: exact ? (profile.patternLength ?? null) : null,
        repetitions: exact ? (profile.patternRepetitions ?? null) : null,
        alignment: exact ? (profile.scriptAlignment ?? null) : null,
        iteration: 1,
        startYaw: profile.scriptStartYaw ?? 0,
        highAlignment: profile.scriptHighAlignment ?? false,
        cameraTaps: profile.scriptCameraTaps ?? true,
        allowDriftFallback: true,
        interruptAfterMs: profile.gatherSeconds * 1000,
      },
    },
  });
}

export default function PatternLibrary({
  profile,
  onChange,
  disabled = false,
}: {
  profile: BssProfile;
  onChange: (profile: BssProfile) => void;
  disabled?: boolean;
}) {
  const [sources, setSources] = useState<Source[]>([]);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [issues, setIssues] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const generation = useRef(0);
  const current = useRef({ profile, disabled });
  current.current = { profile, disabled };
  const working = useRef(false);
  useEffect(() => {
    mounted.current = true;
    void macroCommand<{
      patterns: Source[];
      issues: Array<{ name: string; message: string }>;
    }>({ action: "patternSources" })
      .then((catalog) => {
        if (!mounted.current) return;
        setSources(catalog?.patterns ?? []);
        setSelected(catalog?.patterns?.[0]?.id ?? "");
        setIssues(
          (catalog?.issues ?? []).map(
            (issue) => `${issue.name}: ${issue.message}`,
          ),
        );
      })
      .catch((failure) => {
        if (mounted.current)
          setError(
            failure instanceof Error ? failure.message : String(failure),
          );
      })
      .finally(() => {
        if (mounted.current) setLoading(false);
      });
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    generation.current++;
  }, [disabled, profile]);
  const applySource = async (source: Source, applyFieldDefaults = false) => {
    if (current.current.disabled || working.current) return;
    const profile = current.current.profile;
    working.current = true;
    const operation = ++generation.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const defaults = applyFieldDefaults ? source.defaults : undefined;
      const compiled = await previewPattern(
        source,
        {
          ...profile,
          gatherSeconds:
            gatherTimeHint(defaults?.seconds) ?? profile.gatherSeconds,
          scriptStartYaw: startYawHint(defaults?.yaw) ?? profile.scriptStartYaw,
        },
        false,
      );
      if (!mounted.current || generation.current !== operation) return;
      const metadata = compiled.metadata;
      if (
        !metadata ||
        ![
          metadata.width,
          metadata.length,
          metadata.repetitions,
          metadata.alignment,
          compiled.durationMs,
        ].every(Number.isFinite)
      )
        throw new Error("The pattern returned invalid settings.");
      if (
        metadata.width < 0.1 ||
        metadata.width > 100 ||
        metadata.length < 0.1 ||
        metadata.length > 100 ||
        !Number.isInteger(metadata.repetitions) ||
        metadata.repetitions < 1 ||
        metadata.repetitions > 1000
      )
        throw new Error(
          "This pattern's declared dimensions exceed the supported Gather controls.",
        );
      const hint = {
        ...(source.defaults ?? {}),
        ...(metadata.commentSettings ?? {}),
      };
      const nextProfile: BssProfile = {
        ...profile,
        pattern: "script",
        patternWidth: metadata.width,
        patternLength: metadata.length,
        patternRepetitions: metadata.repetitions,
        scriptAlignment: metadata.alignment,
        scriptStartYaw: profile.scriptStartYaw ?? 0,
        scriptHighAlignment: profile.scriptHighAlignment ?? false,
        scriptCameraTaps: profile.scriptCameraTaps ?? true,
        patternRotation: 0,
        patternInvert: false,
      };
      if (applyFieldDefaults) {
        if (typeof hint.field === "string") {
          const field = hint.field.trim().toLowerCase().replace(/\s+/g, "");
          if (Object.hasOwn(FIELD_ALIAS_MAP, field))
            nextProfile.field = FIELD_ALIAS_MAP[field];
        }
        nextProfile.gatherSeconds =
          gatherTimeHint(hint.seconds) ?? profile.gatherSeconds;
        if (
          typeof hint.backpackPercent === "number" &&
          hint.backpackPercent >= 0 &&
          hint.backpackPercent <= 100
        ) {
          nextProfile.backpackThreshold =
            Math.round(hint.backpackPercent) / 100;
        }
        nextProfile.scriptStartYaw =
          startYawHint(hint.yaw) ?? nextProfile.scriptStartYaw;
        // The declaration is a field default, not a command or a reason to
        // change the account's travel mode. Only automatic travel can use it.
        if (
          typeof hint.shiftLock === "boolean" &&
          (profile.automaticNavigation || !hint.shiftLock)
        ) {
          nextProfile.gatherShiftLock = hint.shiftLock;
        }
      }
      const checked = await previewPattern(source, nextProfile, true);
      if (
        !mounted.current ||
        generation.current !== operation ||
        current.current.profile !== profile ||
        current.current.disabled
      )
        return;
      const deadline = nextProfile.gatherSeconds * 1000;
      if (!Number.isFinite(checked.durationMs) || checked.durationMs <= 0)
        throw new Error("The script must generate a timed pattern.");
      if (checked.durationMs > deadline && !checked.interrupted)
        throw new Error(
          `Gather time must be at least ${Math.ceil(checked.durationMs / 1000)} seconds for this pattern.`,
        );
      if (checked.interrupted && checked.durationMs > deadline + 15000)
        throw new Error(
          "The script takes more than 15 seconds to finish after its interrupt checkpoint. Increase Gather time or shorten the cleanup path.",
        );
      const name = checked.name || source.name;
      onChange({
        ...nextProfile,
        scriptPattern: { name, source: source.source },
      });
      const messages = [
        applyFieldDefaults
          ? `Selected ${name} with field defaults.`
          : `Selected ${name}.`,
      ];
      if (hint.shiftLock === true) {
        if (!nextProfile.automaticNavigation) {
          messages.push(
            "Shift Lock requires Automatic travel (Game → Routing).",
          );
        } else if (!nextProfile.gatherShiftLock) {
          messages.push(
            "Turn on Shift Lock for this field to match the pattern's defaults.",
          );
        } else if (applyFieldDefaults) {
          messages.push("Shift Lock enabled for this field.");
        }
      }
      setNotice(messages.join(" "));
    } catch (failure) {
      if (mounted.current && generation.current === operation)
        setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const importFile = async (file: File) => {
    const operation = ++generation.current;
    setError("");
    try {
      if (file.size > 256 * 1024)
        throw new Error("Choose a Lua pattern smaller than 256 KiB.");
      const source = await file.text();
      if (new Blob([source]).size > 256 * 1024)
        throw new Error("Choose a Lua pattern smaller than 256 KiB.");
      if (
        mounted.current &&
        operation === generation.current &&
        !current.current.disabled
      )
        await applySource({
          id: crypto.randomUUID(),
          name: file.name.replace(/\.lua$/i, ""),
          source,
        });
    } catch (failure) {
      if (mounted.current && generation.current === operation)
        setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  const selectedSource = sources.find(({ id }) => id === selected);
  return (
    <Panel
      title="Pattern library"
      description="Choose an installed script or import Lua. Scripts save with this account's profile. Start from your calibrated field position and camera direction; navigation routes are separate."
    >
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-40 flex-1">
          <Field label="Installed gather pattern">
            <select
              className={inputClass}
              disabled={disabled || busy || loading}
              value={selected}
              onChange={(event) => {
                setSelected(event.target.value);
                setNotice("");
                setError("");
              }}
            >
              <option value="">
                {loading
                  ? "Reading pattern library…"
                  : "Choose an installed pattern"}
              </option>
              {sources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          disabled={disabled || busy || !selected}
          onClick={() => selectedSource && void applySource(selectedSource)}
        >
          <BookOpen size={14} className="mr-1.5" />
          {busy ? "Compiling pattern…" : "Use pattern"}
        </Button>
        {selectedSource?.defaults && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 text-xs"
            disabled={disabled || busy || !selected}
            onClick={() => void applySource(selectedSource, true)}
          >
            With defaults
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 text-xs"
          disabled={disabled || busy}
          onClick={() => input.current?.click()}
        >
          <Upload size={14} className="mr-1.5" />
          Import Lua
        </Button>
        <input
          ref={input}
          type="file"
          accept=".lua,text/plain"
          aria-label="Import Lua pattern file"
          className="hidden"
          disabled={disabled || busy}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void importFile(file);
          }}
        />
      </div>
      <p className="text-2xs text-[var(--color-text-muted)]">
        {sources.length} installed
        {profile.pattern === "script" && profile.scriptPattern
          ? ` · Using ${profile.scriptPattern.name}`
          : ""}
      </p>
      {!notice && selectedSource?.defaults?.shiftLock === true && (
        <p className="text-xs text-[var(--color-text-secondary)]">
          This pattern recommends Shift Lock.{" "}
          {!profile.automaticNavigation
            ? "It requires Automatic travel in Game → Routing."
            : !profile.gatherShiftLock &&
              "Use With defaults to enable it for this field."}
        </p>
      )}
      {notice && (
        <p role="status" className="text-xs text-[var(--accent-color-text)]">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
      {issues.length > 0 && (
        <details className="text-xs text-[var(--color-text-muted)]">
          <summary>Patterns needing review</summary>
          {issues.map((issue) => (
            <p key={issue} className="mt-2">
              {issue}
            </p>
          ))}
        </details>
      )}
    </Panel>
  );
}
