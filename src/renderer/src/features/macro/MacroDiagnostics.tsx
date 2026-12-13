import CapturePanel from "./CapturePanel";
import { Button } from "@renderer/components/UI/buttons/Button";
import { Camera } from "lucide-react";
import ModelPanel from "./ModelPanel";
import PolicyInspector from "./PolicyInspector";
import {
  capabilityLabel,
  type MacroCapabilities,
  type ImageTemplate,
} from "./types";
import { Metric, Panel } from "./controls";

export default function MacroDiagnostics({
  capabilities,
  onCapture,
}: {
  capabilities?: MacroCapabilities;
  onCapture: () => void;
}) {
  return (
    <div className="space-y-4">
      <Panel
        title="Compatibility"
        description="Independent runtime state is separate from input accepted by Roblox. Background and minimized playback remain disabled until application behavior has been verified."
      >
        <dl className="grid grid-cols-2 lg:grid-cols-3 gap-4">
          <Metric
            label="Platform"
            value={capabilities?.platform ?? "Unavailable"}
          />
          <Metric
            label="Input backend"
            value={capabilities?.backend ?? "Unavailable"}
          />
          <Metric
            label="Focused input"
            value={capabilityLabel(capabilities?.input)}
          />
          <Metric
            label="Recording"
            value={capabilityLabel(capabilities?.recording)}
          />
          <Metric
            label="Capture"
            value={capabilityLabel(capabilities?.capture)}
          />
          <Metric
            label="Background input"
            value={capabilityLabel(capabilities?.background)}
          />
          <Metric
            label="Minimized input"
            value={capabilityLabel(capabilities?.minimized)}
          />
          <Metric
            label="Keyboard isolation"
            value={capabilityLabel(capabilities?.keyboardIsolation)}
          />
          <Metric
            label="Mouse isolation"
            value={capabilityLabel(capabilities?.mouseIsolation)}
          />
        </dl>
      </Panel>
      <details className="rounded-[var(--content-radius)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
        <summary className="cursor-pointer text-xs font-medium">
          Verification details
        </summary>
        <div className="mt-3 space-y-3">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="text-[var(--color-text-muted)] border-b border-[var(--color-border)]">
                  <th className="py-2 pr-3">Scenario</th>
                  <th className="py-2">Roblox observation</th>
                </tr>
              </thead>
              <tbody>
                {[
                  "Focused keyboard and mouse",
                  "Unfocused keyboard and mouse",
                  "Minimized input and capture",
                  "Independent simultaneous clients",
                  "Physical keyboard and mouse isolation",
                  "Foreground changes and held-key cleanup",
                  "Frame freshness under load",
                ].map((scenario) => (
                  <tr
                    key={scenario}
                    className="border-b border-[var(--color-border)]"
                  >
                    <td className="py-2 pr-3">{scenario}</td>
                    <td className="py-2 text-[var(--color-text-muted)]">
                      Not tested
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button size="sm" variant="outline" onClick={onCapture}>
            <Camera size={13} className="mr-1" />
            Inspect captured frame
          </Button>
        </div>
      </details>
    </div>
  );
}

export function MacroCaptureSettings({
  sessionId,
  captureReady,
  templates,
  refresh,
  reportError,
}: {
  sessionId: string;
  captureReady: boolean;
  templates: ImageTemplate[];
  refresh: () => Promise<void>;
  reportError: (failure: unknown) => void;
}) {
  return (
    <div className="space-y-4">
      <CapturePanel
        sessionId={sessionId}
        enabled={captureReady}
        templates={templates}
        onSaved={refresh}
        reportError={reportError}
      />
      <ModelPanel
        sessionId={sessionId}
        captureReady={captureReady}
        reportError={reportError}
      />
      <details className="rounded-[var(--control-radius)] border border-[var(--color-border)] p-4">
        <summary className="cursor-pointer text-sm text-[var(--color-text-secondary)]">
          Movement diagnostics
        </summary>
        <div className="mt-4">
          <PolicyInspector />
        </div>
      </details>
    </div>
  );
}
