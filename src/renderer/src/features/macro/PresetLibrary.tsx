import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Copy,
  Download,
  FolderOpen,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { z } from "zod";
import { Button } from "@renderer/components/UI/buttons/Button";
import {
  downloadBssProfile,
  macroCommand,
  parseBssProfileDraftValue,
  readBssProfileFile,
} from "./api";
import { Field, inputClass, Panel } from "./controls";
import type { BssProfile } from "./types";

const metadataSchema = z.object({
  id: z.string().min(1).max(128),
  name: z
    .string()
    .trim()
    .min(1)
    .refine((name) => Array.from(name).length <= 64),
  updatedAt: z.number().int().min(0).max(8640000000000000),
});
const listSchema = z
  .array(metadataSchema)
  .max(12)
  .refine(
    (presets) =>
      new Set(presets.map((preset) => preset.id)).size === presets.length,
  );
export type MacroPresetMetadata = z.infer<typeof metadataSchema>;
type Operation =
  | "save"
  | "update"
  | "load"
  | "rename"
  | "delete"
  | "duplicate"
  | "import"
  | "export";
const operationLabels: Record<Operation, string> = {
  save: "Saving preset…",
  update: "Updating preset…",
  load: "Loading preset into settings…",
  rename: "Renaming preset…",
  delete: "Deleting preset…",
  duplicate: "Duplicating saved preset…",
  import: "Importing file as preset…",
  export: "Exporting saved preset…",
};

export default function PresetLibrary({
  profile,
  accountId,
  disabled,
  onImported,
  onError,
  onNotice,
  onWorkingChange,
}: {
  profile: BssProfile;
  accountId: string;
  disabled: boolean;
  onImported: (profile: BssProfile) => void;
  onError: (error: unknown) => void;
  onNotice: (message: string) => void;
  onWorkingChange: (busy: boolean) => void;
}) {
  const [presets, setPresets] = useState<MacroPresetMetadata[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [newName, setNewName] = useState("");
  const [renameName, setRenameName] = useState("");
  const [loading, setLoading] = useState(!!accountId);
  const [listFailed, setListFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState<Operation | null>(null);
  const mounted = useRef(false);
  const accountEpoch = useRef(0);
  const operationGeneration = useRef(0);
  const listGeneration = useRef(0);
  const operationActive = useRef(false);
  const listActive = useRef(!!accountId);
  const selectedRef = useRef("");
  const fileInput = useRef<HTMLInputElement>(null);
  const current = useRef({
    profile,
    accountId,
    disabled,
    onImported,
    onError,
    onNotice,
    onWorkingChange,
  });

  useLayoutEffect(() => {
    current.current = {
      profile,
      accountId,
      disabled,
      onImported,
      onError,
      onNotice,
      onWorkingChange,
    };
  }, [
    profile,
    accountId,
    disabled,
    onImported,
    onError,
    onNotice,
    onWorkingChange,
  ]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      accountEpoch.current += 1;
      operationGeneration.current += 1;
      listGeneration.current += 1;
      if (operationActive.current) current.current.onWorkingChange(false);
    };
  }, []);
  useLayoutEffect(() => {
    accountEpoch.current += 1;
    operationGeneration.current += 1;
    selectedRef.current = "";
    listActive.current = !!accountId;
    setPresets([]);
    setSelectedId("");
    setRenameName("");
    setNewName("");
    setLoading(!!accountId);
    setListFailed(false);
  }, [accountId]);
  useLayoutEffect(() => {
    operationGeneration.current += 1;
  }, [disabled]);

  useEffect(() => {
    const request = ++listGeneration.current;
    const epoch = accountEpoch.current;
    if (!accountId) return;
    listActive.current = true;
    setLoading(true);
    setListFailed(false);
    const isCurrent = () =>
      mounted.current &&
      epoch === accountEpoch.current &&
      request === listGeneration.current &&
      current.current.accountId === accountId;
    void macroCommand<unknown>({ action: "listPresets", accountId })
      .then((value) => {
        if (!isCurrent()) return;
        const parsed = listSchema.safeParse(value);
        if (!parsed.success)
          throw new Error(
            "The preset list returned invalid metadata. Refresh it and try again.",
          );
        setPresets(parsed.data);
        const selected = parsed.data.find(
          (preset) => preset.id === selectedRef.current,
        );
        selectedRef.current = selected?.id ?? "";
        setSelectedId(selected?.id ?? "");
        setRenameName(selected?.name ?? "");
      })
      .catch((error) => {
        if (isCurrent()) {
          setListFailed(true);
          current.current.onError(error);
        }
      })
      .finally(() => {
        if (isCurrent()) {
          listActive.current = false;
          setLoading(false);
        }
      });
    return () => {
      listGeneration.current += 1;
    };
  }, [accountId, refresh]);

  const selected = presets.find((preset) => preset.id === selectedId);
  const blocked = disabled || !!pending || loading || listFailed || !accountId;
  const validName = (name: string) =>
    !!name.trim() && Array.from(name.trim()).length <= 64;
  const run = async (operation: Operation, file?: File) => {
    const context = current.current;
    if (
      context.disabled ||
      operationActive.current ||
      listActive.current ||
      listFailed ||
      !context.accountId
    )
      return;
    const target = presets.find((preset) => preset.id === selectedRef.current);
    const createsPreset = ["save", "duplicate", "import"].includes(operation);
    if (operation !== "save" && operation !== "import" && !target) return;
    if (operation === "import" && !file) return;
    const name = createsPreset ? newName.trim() : renameName.trim();
    if ((createsPreset || operation === "rename") && !validName(name)) {
      context.onError(
        new Error("Choose a preset name from 1 to 64 characters."),
      );
      return;
    }
    if (createsPreset && presets.length >= 12) return;
    operationActive.current = true;
    const attempt = ++operationGeneration.current;
    const epoch = accountEpoch.current;
    const targetAccount = context.accountId;
    setPending(operation);
    context.onWorkingChange(true);
    const isCurrent = () =>
      mounted.current &&
      epoch === accountEpoch.current &&
      attempt === operationGeneration.current &&
      current.current.accountId === targetAccount &&
      !current.current.disabled;
    let templateCommitted = false;
    try {
      if (operation === "load") {
        const draft = parseBssProfileDraftValue(
          await macroCommand<BssProfile>({
            action: "loadPreset",
            accountId: targetAccount,
            program: { id: target!.id },
          }),
        );
        if (!isCurrent() || current.current.profile !== context.profile) return;
        current.current.onImported(draft);
        current.current.onNotice(
          "Preset loaded into settings. Review it, then Save profile to keep these changes.",
        );
      } else if (operation === "export") {
        const saved = await macroCommand<BssProfile>({
          action: "exportPreset",
          accountId: targetAccount,
          program: { id: target!.id },
        });
        if (!isCurrent()) return;
        downloadBssProfile(saved);
        current.current.onNotice("Saved preset exported.");
      } else if (operation === "delete") {
        await macroCommand({
          action: "deletePreset",
          accountId: targetAccount,
          program: { id: target!.id },
        });
        templateCommitted = true;
        if (!isCurrent()) return;
        setPresets((entries) =>
          entries.filter((preset) => preset.id !== target!.id),
        );
        selectedRef.current = "";
        setSelectedId("");
        setRenameName("");
        current.current.onNotice("Preset deleted.");
      } else {
        const updating = operation === "update";
        // File parsing belongs to the account and name captured at selection.
        // It creates a library entry without replacing or saving the draft.
        const imported =
          operation === "import" ? await readBssProfileFile(file!) : undefined;
        if (!isCurrent()) return;
        const value = await macroCommand<unknown>({
          action:
            operation === "rename"
              ? "renamePreset"
              : operation === "duplicate"
                ? "duplicatePreset"
                : "savePreset",
          accountId: targetAccount,
          program:
            operation === "save" || operation === "import"
              ? { name }
              : { id: target!.id, name: updating ? target!.name : name },
          ...(operation === "save" || updating || operation === "import"
            ? { profile: imported ?? structuredClone(context.profile) }
            : {}),
        });
        templateCommitted = true;
        if (!isCurrent()) return;
        const parsed = metadataSchema.safeParse(value);
        if (!parsed.success)
          throw new Error(
            "The preset operation returned invalid metadata. Refresh the list and try again.",
          );
        const saved = parsed.data;
        if (
          (!createsPreset && saved.id !== target!.id) ||
          (createsPreset && presets.some((preset) => preset.id === saved.id))
        )
          throw new Error(
            "The preset operation returned invalid metadata. Refresh the list and try again.",
          );
        setPresets((entries) =>
          entries.some((preset) => preset.id === saved.id)
            ? entries.map((preset) => (preset.id === saved.id ? saved : preset))
            : [...entries, saved],
        );
        selectedRef.current = saved.id;
        setSelectedId(saved.id);
        setRenameName(saved.name);
        if (createsPreset) setNewName("");
        current.current.onNotice(
          operation === "save"
            ? "Preset saved."
            : operation === "duplicate"
              ? "Saved preset duplicated."
              : operation === "import"
                ? "File imported as a preset. Current settings are unchanged."
                : updating
                  ? "Preset updated."
                  : "Preset renamed.",
        );
      }
    } catch (error) {
      if (isCurrent()) current.current.onError(error);
    } finally {
      operationActive.current = false;
      // Metadata mutations keep their original account scope. The busy gate
      // remains held until the native request settles, even after a switch.
      if (mounted.current) {
        // Returning to the original account can start a list read before its
        // earlier write commits. Fetch fresh metadata without applying the
        // stale operation's selection or notice to the new account scope.
        if (
          templateCommitted &&
          !isCurrent() &&
          current.current.accountId === targetAccount
        ) {
          listGeneration.current += 1;
          listActive.current = true;
          setLoading(true);
          setRefresh((version) => version + 1);
        }
        setPending(null);
        current.current.onWorkingChange(false);
      }
    }
  };

  return (
    <Panel
      title="Preset library"
      description="Account-only copies. Use New preset name for saving, duplication or file import. Loading changes the editor draft; Save profile applies it."
    >
      <div className="grid gap-3 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)]">
        <div className="min-w-0 space-y-1">
          <div className="flex h-7 items-center justify-between gap-2">
            <span className="text-xs text-[var(--color-text-secondary)]">
              Saved presets{" "}
              <span className="text-[var(--color-text-muted)]">
                {presets.length}/12
              </span>
            </span>
            <Button
              type="button"
              variant="ghost"
              size="iconSm"
              className="h-7 w-7"
              aria-label="Refresh preset list"
              title="Refresh preset list"
              disabled={disabled || !!pending || loading || !accountId}
              onClick={() => setRefresh((version) => version + 1)}
            >
              <RefreshCw size={13} />
            </Button>
          </div>
          <select
            aria-label="Saved Macro preset"
            size={5}
            className={`${inputClass} !h-40 !px-1 !py-1 [&>option]:rounded [&>option]:px-2 [&>option]:py-1.5 [&>option:checked]:bg-[var(--color-surface-hover)] [&>option:checked]:text-[var(--accent-color-text)]`}
            value={selectedId}
            disabled={blocked || !presets.length}
            onChange={(event) => {
              const next = presets.find(
                (preset) => preset.id === event.target.value,
              );
              selectedRef.current = next?.id ?? "";
              setSelectedId(next?.id ?? "");
              setRenameName(next?.name ?? "");
            }}
          >
            <option value="">
              {loading
                ? "Reading presets…"
                : !accountId
                  ? "Choose an account"
                  : presets.length
                    ? "Choose a preset"
                    : "No saved presets"}
            </option>
            {presets.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.name}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0 space-y-3">
          <div className="space-y-1.5">
            <Field label="New preset name">
              <input
                className={inputClass}
                value={newName}
                maxLength={64}
                disabled={blocked}
                onChange={(event) => setNewName(event.target.value)}
                placeholder="Name a new copy"
              />
            </Field>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 px-2.5 text-xs"
                aria-label="Save new preset"
                title="Save current settings as a new preset"
                disabled={
                  blocked || !validName(newName) || presets.length >= 12
                }
                onClick={() => void run("save")}
              >
                <Plus size={13} className="mr-1.5" />
                Save new
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept="application/json,.json"
                aria-label="Import preset profile file"
                className="hidden"
                disabled={
                  blocked || !validName(newName) || presets.length >= 12
                }
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void run("import", file);
                }}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 px-2.5 text-xs"
                aria-label="Import file as preset"
                title="Import file as a named preset"
                disabled={
                  blocked || !validName(newName) || presets.length >= 12
                }
                onClick={() => fileInput.current?.click()}
              >
                <Upload size={13} className="mr-1.5" />
                Import
              </Button>
            </div>
          </div>
          <div className="space-y-2 border-t border-[var(--color-border)] pt-2">
            <div className="grid grid-cols-2 gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                aria-label="Load into settings"
                title="Load selected preset into the settings draft"
                disabled={blocked || !selected}
                onClick={() => void run("load")}
              >
                <FolderOpen size={13} className="mr-1.5" />
                Load
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                aria-label="Update selected preset"
                title="Replace selected preset with current settings"
                disabled={blocked || !selected}
                onClick={() => void run("update")}
              >
                <Save size={13} className="mr-1.5" />
                Update
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                aria-label="Duplicate saved preset"
                title="Duplicate selected preset using the new name"
                disabled={
                  blocked ||
                  !selected ||
                  !validName(newName) ||
                  presets.length >= 12
                }
                onClick={() => void run("duplicate")}
              >
                <Copy size={13} className="mr-1.5" />
                Duplicate
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2 text-xs"
                aria-label="Export saved preset"
                title="Export selected saved preset"
                disabled={blocked || !selected}
                onClick={() => void run("export")}
              >
                <Download size={13} className="mr-1.5" />
                Export
              </Button>
            </div>
            {selected && (
              <div className="flex items-end gap-1">
                <div className="min-w-0 flex-1">
                  <Field label="Selected preset name">
                    <input
                      className={inputClass}
                      value={renameName}
                      maxLength={64}
                      disabled={blocked}
                      onChange={(event) => setRenameName(event.target.value)}
                    />
                  </Field>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="iconSm"
                  aria-label="Rename preset"
                  title="Rename preset"
                  disabled={
                    blocked ||
                    !validName(renameName) ||
                    renameName.trim() === selected.name
                  }
                  onClick={() => void run("rename")}
                >
                  <Pencil size={14} />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="iconSm"
                  className="!text-red-400"
                  aria-label="Delete preset"
                  title="Delete preset"
                  disabled={blocked}
                  onClick={() => void run("delete")}
                >
                  <Trash2 size={14} />
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-2xs text-[var(--color-text-muted)]">
        <span>
          {accountId
            ? "Load edits the draft. Save profile to apply."
            : "Choose an account to use its presets."}
        </span>
        {selected && (
          <span title={new Date(selected.updatedAt).toLocaleString()}>
            Updated {new Date(selected.updatedAt).toLocaleDateString()}
          </span>
        )}
      </div>
      {listFailed && (
        <p role="alert" className="text-xs text-red-400">
          Preset list unavailable. Refresh to retry.
        </p>
      )}
      {pending && (
        <p role="status" className="text-xs text-[var(--color-text-muted)]">
          {operationLabels[pending]}
        </p>
      )}
    </Panel>
  );
}
