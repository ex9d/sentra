import { readConfig } from "@renderer/api/data";
import { invokeNative } from "@renderer/api/native";
import { randomUUID } from "@renderer/api/random";
import type { Account } from "@renderer/types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Save, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { z } from "zod";
import { ConfirmModal } from "@renderer/components/UI/dialogs/ConfirmModal";

const presetSchema = z.object({
  id: z.guid(),
  name: z.string().trim().min(1).max(60),
  placeId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  privateServerTarget: z.string().max(4096),
  accountIds: z.array(z.string().min(1).max(128)).max(30),
});
export type LaunchPreset = z.infer<typeof presetSchema>;
const presetKey = ["native", "launchPresets"] as const;
const control =
  "h-8 w-full min-w-0 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2 text-2xs text-[var(--color-text-primary)] outline-none focus:border-[var(--accent-color)] disabled:opacity-50";

export default function LaunchPresets({
  accounts,
  selectedIds,
  placeId,
  privateServerTarget,
  onLoad,
  disabled,
  privacyMode,
}: {
  accounts: Account[];
  selectedIds: Set<string>;
  placeId: string;
  privateServerTarget: string;
  onLoad: (preset: LaunchPreset, selectedIds: Set<string>) => void;
  disabled?: boolean;
  privacyMode?: boolean;
}) {
  const queries = useQueryClient();
  const presets = useQuery({
    queryKey: presetKey,
    queryFn: async () =>
      z
        .array(presetSchema)
        .max(50)
        .parse(await readConfig("launchPresets")),
  });
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [deleting, setDeleting] = useState<LaunchPreset | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const list = presets.data ?? [];
  const current = list.find((preset) => preset.id === selected);
  const blocked = disabled || busy || presets.isLoading || presets.isError;

  const load = (id: string) => {
    const preset = list.find((entry) => entry.id === id);
    setSelected(id);
    setName(preset?.name ?? "");
    setNotice(null);
    setFailure(null);
    if (!preset) return;
    const existing = new Set(accounts.map((account) => account.id));
    const selectedAccounts = new Set(
      preset.accountIds.filter((accountId) => existing.has(accountId)),
    );
    onLoad(preset, selectedAccounts);
    const missing = preset.accountIds.length - selectedAccounts.size;
    setNotice(
      missing
        ? `Loaded. ${missing} removed account selection${missing === 1 ? " was" : "s were"} skipped.`
        : "Loaded. Use Launch to start the selected accounts.",
    );
  };
  const mutate = async (
    action: "add" | "remove",
    value: LaunchPreset | string,
  ) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    setNotice(null);
    try {
      await invokeNative("config_list_edit", {
        key: "launchPresets",
        action,
        value,
      });
      queries.setQueryData<LaunchPreset[]>(presetKey, (old = []) => {
        if (action === "remove")
          return old.filter((preset) => preset.id !== value);
        const saved = value as LaunchPreset;
        return old.some((preset) => preset.id === saved.id)
          ? old.map((preset) => (preset.id === saved.id ? saved : preset))
          : [...old, saved];
      });
      void queries.invalidateQueries({ queryKey: presetKey });
      if (action === "add") {
        setSelected((value as LaunchPreset).id);
        setName((value as LaunchPreset).name);
        setNotice("Launch preset saved.");
      } else {
        setSelected("");
        setName("");
        setNotice("Launch preset removed.");
      }
    } catch (error) {
      setFailure(
        privacyMode
          ? "Could not save the hidden launch preset."
          : error instanceof Error
            ? error.message
            : "Could not save the launch preset.",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const save = () => {
    if (blocked || inFlight.current) return;
    const ids = accounts
      .filter((account) => selectedIds.has(account.id))
      .map((account) => account.id);
    const result = presetSchema.safeParse({
      id: current?.id ?? randomUUID(),
      name: name.trim(),
      placeId: /^\d+$/.test(placeId.trim()) ? Number(placeId) : 0,
      privateServerTarget: privateServerTarget.trim(),
      accountIds: ids,
    });
    if (!result.success) {
      setFailure(
        !name.trim()
          ? "Name the launch preset first."
          : "Use a valid Place ID and at most 30 saved accounts.",
      );
      return;
    }
    if (!current && list.length >= 50) {
      setFailure(
        "Save at most 50 launch presets. Remove one before adding another.",
      );
      return;
    }
    void mutate("add", result.data);
  };

  return (
    <section
      aria-label="Launch presets"
      className="mt-3 space-y-2 border-t border-[var(--color-border)] pt-3"
    >
      <label
        className="block text-3xs font-bold uppercase tracking-wider text-[var(--color-text-muted)]"
        htmlFor="watcher-saved-launch"
      >
        Saved launches
      </label>
      <select
        id="watcher-saved-launch"
        className={control}
        value={current ? selected : ""}
        onChange={(event) => load(event.target.value)}
        disabled={blocked}
      >
        <option value="">New launch preset</option>
        {list.map((preset, index) => (
          <option key={preset.id} value={preset.id}>
            {privacyMode ? `Hidden preset ${index + 1}` : preset.name}
          </option>
        ))}
      </select>
      <input
        aria-label="Launch preset name"
        maxLength={60}
        type={privacyMode ? "password" : "text"}
        autoComplete="off"
        placeholder="Preset name"
        className={control}
        value={name}
        onChange={(event) => setName(event.target.value)}
        disabled={blocked}
      />
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={save}
          disabled={blocked}
          className="pressable flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--color-border)] px-2 py-1.5 text-2xs text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] disabled:opacity-50"
        >
          <Save size={12} />
          {busy ? "Saving…" : current ? "Update preset" : "Save preset"}
        </button>
        <button
          type="button"
          aria-label="Delete launch preset"
          onClick={() => current && setDeleting(current)}
          disabled={blocked || !current}
          className="pressable rounded-lg border border-[var(--color-border)] p-2 text-[var(--color-text-muted)] hover:text-red-400 disabled:opacity-50"
        >
          <Trash2 size={12} />
        </button>
      </div>
      <p className="text-3xs leading-relaxed text-[var(--color-text-muted)]">
        Saves the target and selected accounts in your vault. Loading a preset
        does not launch clients.
      </p>
      {presets.isLoading && (
        <p role="status" className="text-3xs text-[var(--color-text-muted)]">
          Loading saved launches…
        </p>
      )}
      {presets.isError && (
        <p role="alert" className="text-3xs text-red-400">
          Could not load saved launches.{" "}
          <button
            type="button"
            onClick={() => void presets.refetch()}
            className="underline"
          >
            Retry
          </button>
        </p>
      )}
      {failure && (
        <p role="alert" className="break-words text-3xs text-red-400">
          {failure}
        </p>
      )}
      {notice && (
        <p role="status" className="text-3xs text-[var(--color-text-muted)]">
          {notice}
        </p>
      )}
      <ConfirmModal
        isOpen={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting && !blocked) void mutate("remove", deleting.id);
        }}
        title="Delete launch preset"
        message={
          privacyMode
            ? "Remove this hidden saved launch?"
            : `Remove “${deleting?.name ?? ""}”? Running clients are unaffected.`
        }
        confirmText="Delete preset"
        isDangerous
      />
    </section>
  );
}
