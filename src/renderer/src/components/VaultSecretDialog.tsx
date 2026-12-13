import { LockKeyhole } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { secretPrompt } from "../api/secrets";
import { Dialog, DialogContent } from "./UI/dialogs/Dialog";
export default function VaultSecretDialog() {
  const prompt = useSyncExternalStore(
    secretPrompt.subscribe,
    secretPrompt.snapshot,
  );
  const [password, setPassword] = useState("");
  useEffect(() => {
    setPassword("");
  }, [prompt]);
  useEffect(() => () => secretPrompt.finish(null), []);
  return (
    <Dialog
      isOpen={Boolean(prompt)}
      onClose={() => secretPrompt.finish(null)}
      overlayClassName="z-system"
    >
      <DialogContent
        role="dialog"
        aria-modal="true"
        aria-labelledby="secret-title"
        className="p-6"
      >
        <LockKeyhole
          size={26}
          className="mb-4 text-[var(--accent-color-text)]"
        />
        <h2 id="secret-title" className="text-lg font-semibold">
          Confirm secret access
        </h2>
        <p className="mt-2 text-sm leading-6 text-[var(--color-text-muted)]">
          {prompt?.message}
        </p>
        <form
          className="mt-5 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            secretPrompt.finish(password);
            setPassword("");
          }}
        >
          <label className="block text-sm">
            Current PIN or master password
            <input
              autoFocus
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="mt-2 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-strong)] px-3 py-2 outline-none focus:border-[var(--accent-color)]"
            />
          </label>
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => secretPrompt.finish(null)}
              className="rounded-lg border border-[var(--color-border)] px-4 py-2 text-sm"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[var(--accent-color)] px-4 py-2 text-sm font-semibold text-white"
            >
              Continue
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
