import { useEffect, useRef, useState } from "react";
import { Button } from "@renderer/components/UI/buttons/Button";
import { macroCommand } from "./api";
import { Panel } from "./controls";

interface PolicyResult {
  decisions: Array<Record<string, unknown>>;
  dispatchesInput: boolean;
  formula: string;
}

export default function PolicyInspector() {
  const [source, setSource] = useState("");
  const [result, setResult] = useState<PolicyResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  const evaluate = async () => {
    if (busy) return;
    setError("");
    setResult(null);
    const attempt = ++generation.current;
    try {
      if (new TextEncoder().encode(source).length > 1024 * 1024)
        throw new Error("Keep the observation batch below 1 MiB.");
      let policy: unknown;
      try {
        policy = JSON.parse(source);
      } catch {
        throw new Error("Enter valid observation JSON.");
      }
      setBusy(true);
      const next = await macroCommand<PolicyResult>({
        action: "inspectPolicy",
        policy,
      });
      if (attempt === generation.current) setResult(next);
    } catch (problem) {
      if (attempt === generation.current)
        setError(
          problem instanceof Error
            ? problem.message
            : "Could not evaluate these observations.",
        );
    } finally {
      if (attempt === generation.current) setBusy(false);
    }
  };
  return (
    <Panel
      title="Movement policy inspector"
      description="Use captured JSON observations with one monotonic millisecond clock. Reachability and scores must come from validated observations. This tool evaluates rules and sends no input."
    >
      <label className="block text-xs text-[var(--color-text-secondary)]">
        Captured observation batch
        <textarea
          aria-label="Captured observation batch"
          value={source}
          rows={8}
          onChange={(event) => {
            generation.current++;
            setSource(event.target.value);
            setResult(null);
            setError("");
            setBusy(false);
          }}
          className="mt-2 w-full rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-3 font-mono text-xs text-[var(--color-text-primary)]"
          placeholder='{"frames":[{"nowMs":0,"elapsedMs":0,"observation":null}]}'
          spellCheck={false}
        />
      </label>
      <Button
        size="sm"
        variant="outline"
        disabled={busy || !source.trim()}
        onClick={() => void evaluate()}
      >
        {busy ? "Evaluating…" : "Inspect decisions"}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
      {result && (
        <div className="space-y-2">
          <p className="text-xs text-[var(--color-text-muted)]">
            Decision trace · {result.formula} ·{" "}
            {result.dispatchesInput ? "Input enabled" : "Analysis only"}
          </p>
          <pre className="max-h-80 overflow-auto rounded-[var(--control-radius)] border border-[var(--color-border)] p-3 text-xs text-[var(--color-text-primary)]">
            {JSON.stringify(result.decisions, null, 2)}
          </pre>
        </div>
      )}
    </Panel>
  );
}
