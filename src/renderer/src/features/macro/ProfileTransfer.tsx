import { useLayoutEffect, useRef, useState } from "react";
import { ClipboardCopy, ClipboardPaste, Download, Upload } from "lucide-react";
import { Button } from "@renderer/components/UI/buttons/Button";
import {
  downloadBssProfile,
  macroCommand,
  parseBssProfileValue,
  readBssProfileFile,
} from "./api";
import { Panel } from "./controls";
import type { BssProfile } from "./types";

export default function ProfileTransfer({
  profile,
  accountId,
  disabled = false,
  onImported,
  onCommitted,
  onError,
  onNotice,
  onWorkingChange,
}: {
  profile: BssProfile;
  accountId: string;
  disabled?: boolean;
  onImported?: (saved: BssProfile) => void;
  onCommitted?: (accountId: string, saved: BssProfile) => void;
  onError: (error: unknown) => void;
  onNotice?: (message: string) => void;
  onWorkingChange?: (working: boolean) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const activeAccount = useRef(accountId);
  const mounted = useRef(false);
  const importing = useRef(false);
  const workingCallback = useRef(onWorkingChange);
  const [pending, setPending] = useState<
    "file" | "clipboardImport" | "clipboardCopy" | null
  >(null);

  useLayoutEffect(() => {
    workingCallback.current = onWorkingChange;
  }, [onWorkingChange]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current += 1;
      workingCallback.current?.(false);
    };
  }, []);
  useLayoutEffect(() => {
    activeAccount.current = accountId;
    generation.current += 1;
  }, [accountId, disabled]);

  const importProfile = async (
    read: () => Promise<BssProfile>,
    kind: "file" | "clipboardImport",
  ) => {
    if (disabled || importing.current || !accountId) return;
    const operation = ++generation.current;
    const targetAccount = accountId;
    const current = () =>
      mounted.current &&
      generation.current === operation &&
      activeAccount.current === targetAccount;
    importing.current = true;
    setPending(kind);
    workingCallback.current?.(true);
    try {
      const imported = await read();
      if (!current()) return;
      // Native validation and encrypted persistence happen before replacing
      // the editor. Importing never activates a client or starts playback.
      const saved = parseBssProfileValue(
        await macroCommand<BssProfile>({
          action: "saveProfile",
          accountId: targetAccount,
          profile: imported,
        }),
      );
      // The save belongs to its original account even if the user switched
      // accounts while it was pending. Update that cache without replacing
      // the newly selected account's editor or showing a stale notice.
      if (mounted.current) onCommitted?.(targetAccount, saved);
      if (!current()) return;
      onImported?.(saved);
      onNotice?.("Profile imported and saved for the selected account.");
    } catch (error) {
      if (current()) onError(error);
    } finally {
      importing.current = false;
      // An account switch invalidates editor callbacks, but a native save
      // already in flight must finish before the parent enables playback.
      if (mounted.current) {
        setPending(null);
        workingCallback.current?.(false);
      }
    }
  };

  const copyProfile = async () => {
    if (disabled || importing.current) return;
    const operation = ++generation.current;
    const targetAccount = accountId;
    importing.current = true;
    setPending("clipboardCopy");
    workingCallback.current?.(true);
    const current = () =>
      mounted.current &&
      generation.current === operation &&
      activeAccount.current === targetAccount;
    try {
      await macroCommand({
        action: "copyProfile",
        profile: parseBssProfileValue(profile),
      });
      if (current()) onNotice?.("Profile copied to clipboard.");
    } catch (error) {
      if (current()) onError(error);
    } finally {
      importing.current = false;
      if (mounted.current) {
        setPending(null);
        workingCallback.current?.(false);
      }
    }
  };

  return (
    <Panel
      title="Profile transfer"
      description="Imports replace and save this account's profile. Routes and images must exist locally. Exports contain gameplay settings only."
    >
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          aria-label="Import Gather profile file"
          className="hidden"
          disabled={disabled || !!pending || !accountId}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file)
              void importProfile(() => readBssProfileFile(file), "file");
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 px-2 text-xs"
          aria-label={
            pending === "file" ? "Importing profile…" : "Import profile"
          }
          title="Import and save a profile file"
          disabled={disabled || !!pending || !accountId}
          onClick={() => fileInput.current?.click()}
        >
          <Upload size={14} className="mr-1.5" />
          {pending === "file" ? "Importing…" : "Import"}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 px-2 text-xs"
          aria-label="Export profile"
          title="Export current profile to a file"
          disabled={disabled || !!pending}
          onClick={() => {
            try {
              downloadBssProfile(profile);
              onNotice?.("Profile exported.");
            } catch (error) {
              onError(error);
            }
          }}
        >
          <Download size={14} className="mr-1.5" />
          Export
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 px-2 text-xs"
          aria-label={
            pending === "clipboardCopy" ? "Copying profile…" : "Copy profile"
          }
          title="Copy current profile to clipboard"
          disabled={disabled || !!pending}
          onClick={() => void copyProfile()}
        >
          <ClipboardCopy size={14} className="mr-1.5" />
          {pending === "clipboardCopy" ? "Copying…" : "Copy"}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 px-2 text-xs"
          aria-label={
            pending === "clipboardImport"
              ? "Importing clipboard…"
              : "Import from clipboard"
          }
          title="Import and save a profile from clipboard"
          disabled={disabled || !!pending || !accountId}
          onClick={() =>
            void importProfile(
              async () =>
                parseBssProfileValue(
                  await macroCommand({ action: "pasteProfile" }),
                ),
              "clipboardImport",
            )
          }
        >
          <ClipboardPaste size={14} className="mr-1.5" />
          {pending === "clipboardImport" ? "Importing…" : "Paste"}
        </Button>
      </div>
      <p className="text-2xs text-[var(--color-text-muted)]">
        Import and Paste replace the saved profile.
      </p>
    </Panel>
  );
}
