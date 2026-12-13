import { Globe, RotateCcw } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@renderer/components/UI/buttons/Button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogClose,
  DialogBody,
} from "../../../components/UI/dialogs/Dialog";
interface UserAgentSettingsModalProps {
  onClose: () => void;
  currentUserAgent: string;
  userAgentIndex: number;
  allUserAgents: string[];
  isLoadingUserAgent: boolean;
  isAutoSwapEnabled: boolean;
  autoSwapInterval: number;
  onRotateNext: () => Promise<void>;
  onSelectAgent: (index: number) => Promise<void>;
  onSaveRotation: (enabled: boolean, minutes: number) => Promise<void>;
}
export default function UserAgentSettingsModal({
  onClose,
  currentUserAgent,
  userAgentIndex,
  allUserAgents,
  isLoadingUserAgent,
  isAutoSwapEnabled,
  autoSwapInterval,
  onRotateNext,
  onSelectAgent,
  onSaveRotation,
}: UserAgentSettingsModalProps) {
  const [enabled, setEnabled] = useState<boolean>();
  const [interval, setIntervalDraft] = useState<string>();
  const [feedback, setFeedback] = useState<{
    text: string;
    error?: boolean;
    invalidInterval?: boolean;
  }>();
  const saving = useRef(false);
  const rotationEnabled = enabled ?? isAutoSwapEnabled;
  const rawInterval = interval ?? String(autoSwapInterval);
  const dirty =
    rotationEnabled !== isAutoSwapEnabled ||
    rawInterval !== String(autoSwapInterval);
  const unavailable = isLoadingUserAgent || !allUserAgents.length;
  const save = async () => {
    if (saving.current || unavailable || !dirty) return;
    const minutes = Number(rawInterval);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
      setFeedback({
        text: "Enter a whole number from 1 to 1440 minutes.",
        error: true,
        invalidInterval: true,
      });
      return;
    }
    saving.current = true;
    setFeedback(undefined);
    try {
      await onSaveRotation(rotationEnabled, minutes);
      setEnabled(undefined);
      setIntervalDraft(undefined);
      setFeedback({ text: "Rotation settings saved." });
    } catch (error) {
      setFeedback({
        text: `Rotation settings not saved${error instanceof Error ? `: ${error.message}` : "."}`,
        error: true,
      });
    } finally {
      saving.current = false;
    }
  };
  return (
    <Dialog
      isOpen
      onClose={() => {
        if (!saving.current) onClose();
      }}
    >
      <DialogContent
        aria-label="API User Agent Configuration"
        className="flex max-h-full max-w-md flex-col"
      >
        <DialogHeader className="shrink-0">
          <div className="flex items-center gap-2">
            <Globe className="w-5 h-5 text-[var(--accent-color-text)]" />
            <DialogTitle>API User Agent Configuration</DialogTitle>
          </div>
          <DialogClose
            aria-label="Close API User Agent settings"
            disabled={isLoadingUserAgent && saving.current}
          />
        </DialogHeader>
        <DialogBody className="min-h-0 space-y-4 overflow-y-auto px-4 py-3 styled-scrollbar">
          <p className="text-xs text-[var(--color-text-secondary)]">
            These settings apply to API requests. Browser sign-in uses the
            browser engine for your system.
          </p>
          <div className="flex items-center gap-3">
            <button
              onClick={onRotateNext}
              disabled={unavailable}
              className="px-4 py-2 text-sm font-medium rounded-[var(--control-radius)] text-[var(--accent-color-foreground)] bg-[var(--accent-color)] hover:brightness-110 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 shadow-[0_0_15px_rgba(var(--accent-color-rgb),0.3)]"
            >
              <RotateCcw
                size={14}
                className={isLoadingUserAgent ? "animate-spin" : ""}
              />
              Rotate to Next
            </button>
            <div className="text-xs text-[var(--color-text-muted)]">
              Current:{" "}
              <span className="font-semibold text-[var(--color-text-primary)]">
                #{userAgentIndex + 1}
              </span>{" "}
              of {allUserAgents.length}
            </div>
          </div>

          <div className="bg-[var(--color-surface-hover)] p-3 rounded-[var(--control-radius)] border border-[var(--color-border)]">
            <p className="text-3xs font-bold uppercase tracking-widest text-[var(--color-text-muted)] mb-1">
              Active API User Agent
            </p>
            <p className="text-xs text-[var(--color-text-primary)] break-words font-mono leading-relaxed">
              {currentUserAgent || "Loading..."}
            </p>
          </div>

          <div className="space-y-2">
            <label className="text-3xs font-bold uppercase tracking-widest text-[var(--color-text-muted)]">
              Select from {allUserAgents.length} Agents
            </label>
            <div className="h-48 overflow-y-auto border border-[var(--color-border)] rounded-[var(--control-radius)] bg-[var(--color-surface-muted)] styled-scrollbar divide-y divide-[var(--color-border)]/50">
              {allUserAgents.map((ua, index) => {
                const isActive = userAgentIndex === index;
                return (
                  <button
                    key={index}
                    onClick={() => onSelectAgent(index)}
                    disabled={isLoadingUserAgent || isActive}
                    className={`w-full text-left px-3 py-2.5 transition-colors disabled:opacity-50 flex items-start gap-3 group ${
                      isActive
                        ? "bg-[var(--accent-color)]/10 text-[var(--accent-color-text)] border-l-2 border-[var(--accent-color)]"
                        : "hover:bg-[var(--color-surface-hover)] text-[var(--color-text-secondary)]"
                    }`}
                  >
                    <span
                      className={`text-3xs font-bold mt-0.5 shrink-0 w-6 ${isActive ? "text-[var(--accent-color-text)]" : "text-[var(--color-text-muted)] group-hover:text-[var(--color-text-primary)]"}`}
                    >
                      #{index + 1}
                    </span>
                    <span className="text-xs break-words font-mono leading-tight">
                      {ua}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </DialogBody>

        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
          className="mx-4 mb-3 shrink-0 space-y-2 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-hover)] p-3.5"
        >
          <label className="flex items-center gap-2 text-xs font-semibold text-[var(--color-text-primary)]">
            <input
              type="checkbox"
              checked={rotationEnabled}
              disabled={unavailable}
              className="accent-[var(--accent-color)]"
              onChange={(event) => {
                setEnabled(event.target.checked);
                setFeedback(undefined);
              }}
            />
            Auto-rotate User Agents
          </label>
          <label className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-text-secondary)]">
            Rotation interval (minutes)
            <input
              type="number"
              min={1}
              max={1440}
              step={1}
              value={rawInterval}
              disabled={unavailable}
              aria-invalid={feedback?.invalidInterval || undefined}
              onChange={(event) => {
                setIntervalDraft(event.target.value);
                setFeedback(undefined);
              }}
              className="w-24 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] px-2 py-1 text-xs text-[var(--color-text-primary)] aria-invalid:border-red-400"
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-2xs text-[var(--color-text-muted)]">
              1–1440 minutes. Saving restarts the rotation timer.
            </p>
            <Button type="submit" size="sm" disabled={unavailable || !dirty}>
              {isLoadingUserAgent && saving.current
                ? "Saving…"
                : "Save rotation"}
            </Button>
          </div>
          {feedback && (
            <p
              role={feedback.error ? "alert" : "status"}
              className={`break-words text-xs ${feedback.error ? "text-red-400" : "text-[var(--color-text-secondary)]"}`}
            >
              {feedback.text}
            </p>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
