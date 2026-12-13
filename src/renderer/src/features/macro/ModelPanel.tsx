import { invokeNative } from "@renderer/api/native";
import { Button } from "@renderer/components/UI/buttons/Button";
import { FolderOpen, Play, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { macroCommand } from "./api";
import { decodeBgra } from "./CapturePanel";
import { Field, inputClass, Metric, Panel } from "./controls";

export interface ModelManifest {
  path: string;
  name: string;
  version: string;
  sha256: string;
  inputWidth: number;
  inputHeight: number;
  classes: string[];
  objectness: boolean;
  confidence: number;
  nmsThreshold: number;
  license: string;
}

interface DetectionResult {
  clientId: number | string;
  timestamp: number;
  inferenceUs: number;
  sourceWidth: number;
  sourceHeight: number;
  bgra?: string;
  detections: Array<{
    classId: number;
    confidence: number;
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
}

function DetectionPreview({
  result,
  model,
  reportError,
}: {
  result: DetectionResult;
  model: ModelManifest;
  reportError: (error: unknown) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!result.bgra || !canvas.current) return;
    try {
      const bytes = decodeBgra({
        width: result.sourceWidth,
        height: result.sourceHeight,
        bgra: result.bgra,
        timestamp: result.timestamp,
      });
      const context = canvas.current.getContext("2d");
      if (!context) return;
      const pixels = new Uint8ClampedArray(bytes.length);
      for (let offset = 0; offset < bytes.length; offset += 4) {
        pixels[offset] = bytes[offset + 2];
        pixels[offset + 1] = bytes[offset + 1];
        pixels[offset + 2] = bytes[offset];
        pixels[offset + 3] = 255;
      }
      context.putImageData(
        new ImageData(pixels, result.sourceWidth, result.sourceHeight),
        0,
        0,
      );
      context.strokeStyle = "#22c55e";
      context.fillStyle = "#22c55e";
      context.lineWidth = 2;
      context.font = "14px system-ui";
      for (const detection of result.detections) {
        context.strokeRect(
          detection.x,
          detection.y,
          detection.width,
          detection.height,
        );
        context.fillText(
          `${model.classes[detection.classId] ?? detection.classId} ${(detection.confidence * 100).toFixed(0)}%`,
          detection.x + 3,
          Math.max(16, detection.y - 4),
        );
      }
    } catch (error) {
      reportError(error);
    }
  }, [result, model, reportError]);
  return (
    <canvas
      className="max-w-full h-auto border border-[var(--color-border)] rounded-[var(--control-radius)]"
      ref={canvas}
      width={result.sourceWidth}
      height={result.sourceHeight}
      aria-label="Detection bounding boxes on the captured source frame"
    />
  );
}

export default function ModelPanel({
  sessionId,
  captureReady,
  reportError,
}: {
  sessionId: string;
  captureReady: boolean;
  reportError: (error: unknown) => void;
}) {
  const [status, setStatus] = useState<{
    available: boolean;
    models: ModelManifest[];
  } | null>(null);
  const [selectedSha, setSelectedSha] = useState("");
  const [loadedSha, setLoadedSha] = useState("");
  const [busy, setBusy] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [preview, setPreview] = useState(false);
  const [result, setResult] = useState<DetectionResult | null>(null);
  const [manifest, setManifest] = useState<ModelManifest>({
    path: "",
    name: "",
    version: "1",
    sha256: "",
    inputWidth: 640,
    inputHeight: 640,
    classes: [],
    objectness: false,
    confidence: 0.5,
    nmsThreshold: 0.45,
    license: "",
  });
  const mounted = useRef(true);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const next = await macroCommand<{
      available: boolean;
      models: ModelManifest[];
    }>({ action: "modelsStatus" });
    if (mounted.current) setStatus(next);
  }, []);
  useEffect(() => {
    const attempts = generation;
    mounted.current = true;
    void refresh().catch(reportError);
    return () => {
      mounted.current = false;
      attempts.current++;
    };
  }, [refresh, reportError]);
  useEffect(() => {
    generation.current++;
    setResult(null);
  }, [sessionId, selectedSha]);
  const selected = status?.models.find((model) => model.sha256 === selectedSha);
  const operation = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } catch (error) {
      reportError(error);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const patch = (changes: Partial<ModelManifest>) =>
    setManifest((current) => ({ ...current, ...changes }));
  return (
    <Panel
      title="Models"
      description="Import a model with its export dimensions, class order, output layout, integrity hash, and license. A shared native model session serves detection requests from tracked clients."
    >
      {status && !status.available && (
        <p className="text-xs text-amber-500">
          ONNX unavailable · import only. Loading and detection are disabled.
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex-1 min-w-48">
          <Field label="Detection model">
            <select
              className={inputClass}
              value={selectedSha}
              disabled={busy}
              onChange={(event) => setSelectedSha(event.target.value)}
            >
              <option value="">Choose an imported model</option>
              {status?.models.map((model) => (
                <option key={model.sha256} value={model.sha256}>
                  {model.name} · {model.version}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => setShowImport((current) => !current)}
        >
          <Upload size={13} className="mr-1" />
          Import model
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !selected || !status?.available}
          onClick={() =>
            void operation(async () => {
              await macroCommand({ action: "loadModel", model: selected });
              if (mounted.current) setLoadedSha(selectedSha);
            })
          }
        >
          Verify and load
        </Button>
        <Button
          size="sm"
          disabled={
            busy ||
            !selected ||
            !sessionId ||
            !status?.available ||
            !captureReady ||
            loadedSha !== selectedSha
          }
          onClick={() =>
            void operation(async () => {
              const attempt = generation.current;
              const detections = await macroCommand<DetectionResult>({
                action: "detect",
                sessionId,
                model: selected,
              });
              if (mounted.current && attempt === generation.current)
                setResult(detections);
            })
          }
        >
          <Play size={13} className="mr-1" />
          Detect current frame
        </Button>
      </div>
      {selected && (
        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <Metric label="Model version" value={selected.version} />
          <Metric
            label="Input dimensions"
            value={`${selected.inputWidth} × ${selected.inputHeight}`}
          />
          <Metric label="Classes" value={selected.classes.length} />
          <Metric label="SHA-256" value={selected.sha256} />
          <Metric label="License" value={selected.license} />
          <Metric
            label="Load status"
            value={
              loadedSha === selectedSha ? "Verified and loaded" : "Not loaded"
            }
          />
        </dl>
      )}
      {showImport && (
        <div className="p-3 border border-[var(--color-border)] rounded-[var(--control-radius)] space-y-3">
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Field label="ONNX file">
                <input
                  className={inputClass}
                  value={manifest.path}
                  readOnly
                  placeholder="Choose a local .onnx file"
                />
              </Field>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void operation(async () => {
                  const path = await invokeNative("file_pick", {
                    purpose: "macroModel",
                  });
                  if (path && mounted.current) patch({ path });
                })
              }
            >
              <FolderOpen size={13} className="mr-1" />
              Choose ONNX file
            </Button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Field label="Model name">
              <input
                className={inputClass}
                value={manifest.name}
                maxLength={128}
                onChange={(event) => patch({ name: event.target.value })}
              />
            </Field>
            <Field label="Model version">
              <input
                className={inputClass}
                value={manifest.version}
                maxLength={80}
                onChange={(event) => patch({ version: event.target.value })}
              />
            </Field>
            <Field label="Model license">
              <input
                className={inputClass}
                value={manifest.license}
                maxLength={256}
                onChange={(event) => patch({ license: event.target.value })}
              />
            </Field>
            <Field label="Input width">
              <input
                className={inputClass}
                type="number"
                min="32"
                max="4096"
                value={manifest.inputWidth}
                onChange={(event) =>
                  patch({ inputWidth: Number(event.target.value) })
                }
              />
            </Field>
            <Field label="Input height">
              <input
                className={inputClass}
                type="number"
                min="32"
                max="4096"
                value={manifest.inputHeight}
                onChange={(event) =>
                  patch({ inputHeight: Number(event.target.value) })
                }
              />
            </Field>
            <Field label="Confidence threshold">
              <input
                className={inputClass}
                type="number"
                min="0"
                max="1"
                step="0.01"
                value={manifest.confidence}
                onChange={(event) =>
                  patch({ confidence: Number(event.target.value) })
                }
              />
            </Field>
            <Field label="NMS threshold">
              <input
                className={inputClass}
                type="number"
                min="0"
                max="1"
                step="0.01"
                value={manifest.nmsThreshold}
                onChange={(event) =>
                  patch({ nmsThreshold: Number(event.target.value) })
                }
              />
            </Field>
          </div>
          <Field label="Expected SHA-256">
            <input
              className={`${inputClass} font-mono`}
              value={manifest.sha256}
              maxLength={64}
              onChange={(event) =>
                patch({ sha256: event.target.value.trim().toLowerCase() })
              }
              placeholder="64-character hash from the model export"
            />
          </Field>
          <Field label="Classes in model output order, separated by commas">
            <input
              className={inputClass}
              value={manifest.classes.join(",")}
              onChange={(event) =>
                patch({ classes: event.target.value.split(",") })
              }
              placeholder="token, planter, sprinkler…"
            />
          </Field>
          <label className="text-xs flex items-center gap-2">
            <input
              type="checkbox"
              checked={manifest.objectness}
              onChange={(event) => patch({ objectness: event.target.checked })}
            />
            Output includes a separate objectness score
          </label>
          <Button
            size="sm"
            disabled={
              busy ||
              !manifest.path ||
              !manifest.name.trim() ||
              !manifest.version.trim() ||
              !manifest.license.trim() ||
              !/^[0-9a-f]{64}$/.test(manifest.sha256) ||
              !manifest.classes.some((name) => name.trim())
            }
            onClick={() =>
              void operation(async () => {
                await macroCommand({
                  action: "importModel",
                  model: {
                    ...manifest,
                    classes: manifest.classes.map((name) => name.trim()),
                  },
                });
                await refresh();
                if (mounted.current) {
                  setSelectedSha(manifest.sha256);
                  setLoadedSha("");
                  setShowImport(false);
                }
              })
            }
          >
            Import and verify model
          </Button>
        </div>
      )}
      <label className="text-xs flex items-center gap-2">
        <input
          type="checkbox"
          checked={preview}
          onChange={(event) => setPreview(event.target.checked)}
        />
        Show detection frame and bounding boxes
      </label>
      {result && selected && (
        <div className="space-y-3">
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Metric label="Source client" value={result.clientId} />
            <Metric
              label="Frame captured"
              value={new Date(result.timestamp).toLocaleTimeString()}
            />
            <Metric
              label="Inference latency"
              value={`${(result.inferenceUs / 1000).toFixed(2)} ms`}
            />
            <Metric
              label="Source dimensions"
              value={`${result.sourceWidth} × ${result.sourceHeight}`}
            />
          </dl>
          {preview && result.bgra && (
            <DetectionPreview
              result={result}
              model={selected}
              reportError={reportError}
            />
          )}
          <div className="overflow-x-auto">
            <table className="text-xs w-full text-left">
              <thead className="text-[var(--color-text-muted)]">
                <tr>
                  <th className="py-2">Class</th>
                  <th>Confidence</th>
                  <th>Bounds</th>
                </tr>
              </thead>
              <tbody>
                {result.detections.map((detection, index) => (
                  <tr
                    key={index}
                    className="border-t border-[var(--color-border)]"
                  >
                    <td className="py-2">
                      {selected.classes[detection.classId] ?? detection.classId}
                    </td>
                    <td>{(detection.confidence * 100).toFixed(1)}%</td>
                    <td>
                      {Math.round(detection.x)}, {Math.round(detection.y)} ·{" "}
                      {Math.round(detection.width)} ×{" "}
                      {Math.round(detection.height)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!result.detections.length && (
              <p className="text-xs text-[var(--color-text-muted)] py-3">
                No detections met this model's confidence threshold in the
                captured frame.
              </p>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
}
