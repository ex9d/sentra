import { useLayoutEffect, useRef, useState } from "react";
import { Eye, EyeOff, RotateCcw, Save, Send, Trash2 } from "lucide-react";
import { z } from "zod";
import { Button } from "@renderer/components/UI/buttons/Button";
import { macroCommand } from "./api";
import { Field, inputClass, Panel } from "./controls";

const levelSchema = z.enum(["info", "warn", "error"]);
const configSchema = z.object({
  enabled: z.boolean(),
  hasWebhook: z.boolean(),
  minimumLevel: levelSchema,
  includeAccount: z.boolean(),
});
const statusSchema = z.object({
  queued: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  sent: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  dropped: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  lastError: z.string().nullable(),
});
const reportingSchema = z.object({
  config: configSchema,
  status: statusSchema,
});
const testSchema = z.object({ ok: z.literal(true), status: statusSchema });
type ReportingConfig = z.infer<typeof configSchema>;
type ReportingStatus = z.infer<typeof statusSchema>;

export interface MacroReportingSettingsProps {
  accountId?: string;
  disabled?: boolean;
  onWorkingChange?: (working: boolean) => void;
  deliveryStatus?: unknown;
}

export default function MacroReportingSettings({
  accountId = "",
  disabled = false,
  onWorkingChange,
  deliveryStatus,
}: MacroReportingSettingsProps) {
  const [saved, setSaved] = useState<ReportingConfig | null>(null);
  const [status, setStatus] = useState<ReportingStatus | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [minimumLevel, setMinimumLevel] = useState<"info" | "warn" | "error">(
    "info",
  );
  const [includeAccount, setIncludeAccount] = useState(false);
  const [clearWebhook, setClearWebhook] = useState(false);
  const [showUrl, setShowUrl] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<"save" | "test" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const mounted = useRef(false);
  const generation = useRef(0);
  const working = useRef(false);
  const inFlight = useRef<Promise<unknown> | null>(null);
  const current = useRef({ accountId, disabled, onWorkingChange });

  useLayoutEffect(() => {
    const parsed = statusSchema.safeParse(deliveryStatus);
    if (parsed.success && !working.current) setStatus(parsed.data);
  }, [deliveryStatus]);

  useLayoutEffect(() => {
    current.current = { accountId, disabled, onWorkingChange };
  });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current += 1;
      if (working.current) current.current.onWorkingChange?.(false);
    };
  }, []);
  useLayoutEffect(() => {
    const operation = ++generation.current;
    const target = accountId;
    const isCurrent = () =>
      mounted.current &&
      operation === generation.current &&
      current.current.accountId === target;
    setLoading(true);
    setSaved(null);
    setStatus(null);
    setWebhookUrl("");
    setShowUrl(false);
    setClearWebhook(false);
    setEnabled(false);
    setMinimumLevel("info");
    setIncludeAccount(false);
    setNotice("");
    setError("");
    void (async () => {
      // A prior scope's save may still commit. Read after it settles so an
      // account switch cannot seed the form from an older global config.
      try {
        await inFlight.current;
      } catch {
        // The operation has its own safe error feedback.
      }
      if (!isCurrent()) return;
      try {
        const result = reportingSchema.parse(
          await macroCommand({ action: "getReporting" }),
        );
        if (!isCurrent()) return;
        setSaved(result.config);
        setStatus(result.status);
        setEnabled(result.config.enabled);
        setMinimumLevel(result.config.minimumLevel);
        setIncludeAccount(result.config.includeAccount);
      } catch {
        if (isCurrent()) setError("Could not load webhook settings. Retry.");
      } finally {
        if (isCurrent()) setLoading(false);
      }
    })();
    return () => {
      generation.current += 1;
    };
  }, [accountId, reload]);

  const trimmedUrl = webhookUrl.trim();
  const hasWebhook = !!trimmedUrl || (!!saved?.hasWebhook && !clearWebhook);
  const blocked = disabled || loading || pending !== null || !saved;
  const dirty =
    !!saved &&
    (enabled !== saved.enabled ||
      minimumLevel !== saved.minimumLevel ||
      includeAccount !== saved.includeAccount ||
      !!trimmedUrl ||
      clearWebhook);

  const submit = async (action: "save" | "test") => {
    const context = current.current;
    if (context.disabled || loading || working.current || !saved) return;
    setError("");
    setNotice("");
    if ((enabled || action === "test") && !hasWebhook) {
      setError("Add a Discord webhook URL first.");
      return;
    }
    if (trimmedUrl) {
      try {
        const parsed = new URL(trimmedUrl);
        if (
          trimmedUrl.length > 512 ||
          parsed.protocol !== "https:" ||
          parsed.username ||
          parsed.password ||
          parsed.port ||
          parsed.search ||
          parsed.hash ||
          !["discord.com", "discordapp.com"].includes(parsed.hostname) ||
          !/^\/api\/(?:v\d{1,2}\/)?webhooks\/\d{1,32}\/[A-Za-z0-9_.-]{1,256}\/?$/.test(
            parsed.pathname,
          )
        )
          throw new Error();
      } catch {
        setError("Enter a valid HTTPS Discord webhook URL.");
        return;
      }
    }
    const operation = ++generation.current;
    const target = context.accountId;
    const isCurrent = () =>
      mounted.current &&
      operation === generation.current &&
      current.current.accountId === target;
    const config = {
      enabled,
      minimumLevel,
      includeAccount,
      ...(trimmedUrl ? { webhookUrl: trimmedUrl } : {}),
      ...(clearWebhook ? { clearWebhook: true } : {}),
    };
    working.current = true;
    setPending(action);
    context.onWorkingChange?.(true);
    const request = macroCommand({
      action: action === "save" ? "saveReporting" : "testReporting",
      program: { config },
      ...(target ? { accountId: target } : {}),
    });
    inFlight.current = request;
    try {
      const response = await request;
      if (!isCurrent()) return;
      if (action === "save") {
        const result = reportingSchema.parse(response);
        setSaved(result.config);
        setStatus(result.status);
        setEnabled(result.config.enabled);
        setMinimumLevel(result.config.minimumLevel);
        setIncludeAccount(result.config.includeAccount);
        setWebhookUrl("");
        setShowUrl(false);
        setClearWebhook(false);
        setNotice("Saved.");
      } else {
        const result = testSchema.parse(response);
        setStatus(result.status);
        setNotice("Test sent.");
      }
    } catch {
      // Backend/transport errors can contain request URLs. Never echo them.
      if (isCurrent())
        setError(
          action === "save"
            ? "Could not save webhook settings. Try again."
            : "Test failed. Check the webhook and try again.",
        );
    } finally {
      if (inFlight.current === request) inFlight.current = null;
      working.current = false;
      if (mounted.current) {
        setPending(null);
        current.current.onWorkingChange?.(false);
      }
    }
  };

  return (
    <Panel
      title="Discord webhook"
      description="Blank URL keeps the saved webhook. Save stores these settings; Send test uses the current form without saving."
    >
      <div className="flex items-center justify-between gap-2">
        <label className="inline-flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[var(--accent-color)]"
            checked={enabled}
            disabled={blocked}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          Webhook logs
        </label>
        <Button
          type="button"
          size="iconSm"
          variant="ghost"
          aria-label="Refresh webhook settings"
          title={dirty ? "Save changes before refreshing" : "Refresh"}
          disabled={disabled || loading || pending !== null || dirty}
          onClick={() => setReload((value) => value + 1)}
        >
          <RotateCcw size={14} />
        </Button>
      </div>
      <fieldset disabled={blocked} className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0 sm:col-span-2">
          <Field label="Webhook URL">
            <span className="flex min-w-0 items-center gap-1">
              <input
                className={inputClass}
                type={showUrl ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                maxLength={2048}
                value={webhookUrl}
                placeholder={
                  clearWebhook
                    ? "Removal pending"
                    : saved?.hasWebhook
                      ? "Saved webhook · paste to replace"
                      : "Paste a Discord webhook URL"
                }
                onChange={(event) => {
                  setWebhookUrl(event.target.value);
                  if (event.target.value.trim()) setClearWebhook(false);
                }}
              />
              <Button
                type="button"
                size="iconSm"
                variant="ghost"
                disabled={!webhookUrl}
                aria-label={showUrl ? "Hide webhook URL" : "Show webhook URL"}
                onClick={() => setShowUrl((value) => !value)}
              >
                {showUrl ? <EyeOff size={14} /> : <Eye size={14} />}
              </Button>
              {saved?.hasWebhook && (
                <Button
                  type="button"
                  size="iconSm"
                  variant="ghost"
                  aria-label={
                    clearWebhook ? "Keep saved webhook" : "Remove saved webhook"
                  }
                  title={
                    clearWebhook ? "Keep saved webhook" : "Remove saved webhook"
                  }
                  onClick={() => {
                    setClearWebhook((value) => !value);
                    setWebhookUrl("");
                    setShowUrl(false);
                    setEnabled(false);
                  }}
                >
                  {clearWebhook ? (
                    <RotateCcw size={14} />
                  ) : (
                    <Trash2 size={14} />
                  )}
                </Button>
              )}
            </span>
          </Field>
        </div>
        <Field label="Minimum level">
          <select
            className={inputClass}
            value={minimumLevel}
            onChange={(event) =>
              setMinimumLevel(levelSchema.parse(event.target.value))
            }
          >
            <option value="info">Info</option>
            <option value="warn">Warnings</option>
            <option value="error">Errors</option>
          </select>
        </Field>
        <label className="inline-flex min-h-8 items-center gap-2 self-end text-xs">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[var(--accent-color)]"
            checked={includeAccount}
            onChange={(event) => setIncludeAccount(event.target.checked)}
          />
          Include account names
        </label>
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          disabled={blocked || !dirty}
          onClick={() => void submit("save")}
        >
          <Save size={13} className="mr-1.5" />
          {pending === "save" ? "Saving…" : "Save"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={blocked || !hasWebhook}
          title="Send a test with these settings without saving"
          onClick={() => void submit("test")}
        >
          <Send size={13} className="mr-1.5" />
          {pending === "test" ? "Sending…" : "Send test"}
        </Button>
        {loading && (
          <span
            role="status"
            className="text-xs text-[var(--color-text-muted)]"
          >
            Loading…
          </span>
        )}
        {status && (
          <span className="ml-auto text-2xs tabular-nums text-[var(--color-text-muted)]">
            {status.sent} sent · {status.queued} queued · {status.dropped}{" "}
            skipped
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
      {!error && status?.lastError && (
        <p role="status" className="text-xs text-amber-500">
          Delivery needs attention. Check the webhook.
        </p>
      )}
      {notice && (
        <p role="status" className="text-xs text-[var(--accent-color-text)]">
          {notice}
        </p>
      )}
    </Panel>
  );
}
