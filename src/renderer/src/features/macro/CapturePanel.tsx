import { Button } from "@renderer/components/UI/buttons/Button";
import { Camera, ImagePlus } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { macroApi, macroCommand } from "./api";
import { Field, inputClass, Panel } from "./controls";
import type { CapturedFrame, ImageTemplate } from "./types";

type Region = { x: number; y: number; width: number; height: number };

export function decodeBgra(frame: CapturedFrame): Uint8Array {
  if (
    !Number.isInteger(frame.width) ||
    !Number.isInteger(frame.height) ||
    frame.width < 1 ||
    frame.height < 1 ||
    frame.width * frame.height > 16_777_216
  )
    throw new Error("The capture returned invalid image dimensions.");
  const binary = atob(frame.bgra);
  if (binary.length !== frame.width * frame.height * 4)
    throw new Error("The capture returned incomplete image data.");
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function cropTemplate(
  frame: CapturedFrame,
  bytes: Uint8Array,
  region: Region,
  name: string,
): ImageTemplate {
  const cropped = new Uint8Array(region.width * region.height * 4);
  for (let row = 0; row < region.height; row++) {
    const start = ((region.y + row) * frame.width + region.x) * 4;
    cropped.set(
      bytes.subarray(start, start + region.width * 4),
      row * region.width * 4,
    );
  }
  let binary = "";
  for (let offset = 0; offset < cropped.length; offset += 4096)
    binary += String.fromCharCode(...cropped.subarray(offset, offset + 4096));
  return {
    id: crypto.getRandomValues(new Uint32Array(1))[0] || 1,
    name: name.trim(),
    ...region,
    bgra: btoa(binary),
  };
}

export default function CapturePanel({
  sessionId,
  enabled,
  templates,
  onSaved,
  reportError,
}: {
  sessionId: string;
  enabled: boolean;
  templates: ImageTemplate[];
  onSaved: () => Promise<void>;
  reportError: (error: unknown) => void;
}) {
  const [previewEnabled, setPreviewEnabled] = useState(false);
  const [frame, setFrame] = useState<CapturedFrame | null>(null);
  const [region, setRegion] = useState<Region | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const decoded = useRef<Uint8Array | null>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const generation = useRef(0);
  useEffect(() => {
    const attempts = generation;
    attempts.current++;
    setFrame(null);
    setRegion(null);
    decoded.current = null;
    return () => {
      attempts.current++;
    };
  }, [sessionId, previewEnabled]);
  useEffect(() => {
    if (!frame || !canvas.current) return;
    try {
      const bytes = decodeBgra(frame);
      decoded.current = bytes;
      const rgba = new Uint8ClampedArray(bytes.length);
      for (let offset = 0; offset < bytes.length; offset += 4) {
        rgba[offset] = bytes[offset + 2];
        rgba[offset + 1] = bytes[offset + 1];
        rgba[offset + 2] = bytes[offset];
        rgba[offset + 3] = 255;
      }
      canvas.current
        .getContext("2d")
        ?.putImageData(new ImageData(rgba, frame.width, frame.height), 0, 0);
    } catch (error) {
      decoded.current = null;
      reportError(error);
    }
  }, [frame, reportError]);
  const point = (event: PointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(
        0,
        Math.min(
          frame!.width - 1,
          Math.floor(
            ((event.clientX - bounds.left) * frame!.width) / bounds.width,
          ),
        ),
      ),
      y: Math.max(
        0,
        Math.min(
          frame!.height - 1,
          Math.floor(
            ((event.clientY - bounds.top) * frame!.height) / bounds.height,
          ),
        ),
      ),
    };
  };
  const selectRegion = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!dragStart.current) return;
    const current = point(event);
    const start = dragStart.current;
    setRegion({
      x: Math.min(start.x, current.x),
      y: Math.min(start.y, current.y),
      width: Math.abs(current.x - start.x) + 1,
      height: Math.abs(current.y - start.y) + 1,
    });
  };
  const capture = async () => {
    const attempt = generation.current;
    setBusy(true);
    try {
      const result = await macroApi.capture(sessionId);
      if (generation.current === attempt) {
        setFrame(result);
        setRegion(null);
      }
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  };
  const saveTemplate = async () => {
    if (!frame || !decoded.current || !region) return;
    if (region.width > 256 || region.height > 256) {
      reportError(
        new Error("Choose a region no larger than 256 × 256 pixels."),
      );
      return;
    }
    setBusy(true);
    try {
      await macroCommand({
        action: "saveTemplate",
        template: cropTemplate(frame, decoded.current, region, name),
      });
      await onSaved();
      setName("");
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <Panel
        title="Window capture and image triggers"
        description="Capture a current frame, then drag over an indicator or landmark to create a template. Templates can be used in conditional actions or to detect a full backpack. Preview capture runs only when requested."
      >
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs flex items-center gap-2">
            <input
              type="checkbox"
              checked={previewEnabled}
              onChange={(event) => setPreviewEnabled(event.target.checked)}
            />
            Enable capture preview
          </label>
          <Button
            size="sm"
            variant="outline"
            disabled={!previewEnabled || !enabled || !sessionId || busy}
            onClick={() => void capture()}
          >
            <Camera size={14} className="mr-1" />
            Capture window
          </Button>
        </div>
        {previewEnabled && frame && (
          <div className="space-y-3">
            <div className="relative w-full max-w-3xl border border-[var(--color-border)] overflow-hidden rounded-[var(--control-radius)]">
              <canvas
                ref={canvas}
                width={frame.width}
                height={frame.height}
                className="block w-full h-auto cursor-crosshair touch-none"
                aria-label="Captured Roblox window. Drag to select an image template."
                onPointerDown={(event) => {
                  dragStart.current = point(event);
                  event.currentTarget.setPointerCapture(event.pointerId);
                  selectRegion(event);
                }}
                onPointerMove={selectRegion}
                onPointerUp={(event) => {
                  selectRegion(event);
                  dragStart.current = null;
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }}
                onPointerCancel={() => {
                  dragStart.current = null;
                }}
              />
              {region && (
                <div
                  className="absolute pointer-events-none border-2 border-[var(--accent-color)] bg-[var(--accent-color)]/10"
                  style={{
                    left: `${(region.x / frame.width) * 100}%`,
                    top: `${(region.y / frame.height) * 100}%`,
                    width: `${(region.width / frame.width) * 100}%`,
                    height: `${(region.height / frame.height) * 100}%`,
                  }}
                />
              )}
            </div>
            <p className="text-xs text-[var(--color-text-muted)]">
              {frame.width} × {frame.height} · Captured{" "}
              {new Date(frame.timestamp).toLocaleTimeString()}
              {region &&
                ` · Selection ${region.width} × ${region.height} at ${region.x}, ${region.y}`}
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-48 flex-1">
                <Field label="Template name">
                  <input
                    className={inputClass}
                    maxLength={80}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Full backpack, hive prompt, landmark…"
                  />
                </Field>
              </div>
              <Button
                size="sm"
                disabled={busy || !region || !name.trim()}
                onClick={() => void saveTemplate()}
              >
                <ImagePlus size={14} className="mr-1" />
                Save image template
              </Button>
            </div>
          </div>
        )}
      </Panel>
      <Panel
        title="Image templates"
        description="Templates use pixels you captured from the client. Recapture them after changing display scale, window size, or interface scale."
      >
        {templates.length ? (
          <div className="divide-y divide-[var(--color-border)]">
            {templates.map((template) => (
              <div
                className="flex items-center gap-3 py-2 text-xs"
                key={template.id}
              >
                <span className="flex-1 font-medium">{template.name}</span>
                <span className="text-[var(--color-text-muted)]">
                  {template.width} × {template.height}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    void macroCommand({
                      action: "deleteTemplate",
                      template: { ...template },
                    })
                      .then(onSaved)
                      .catch(reportError)
                      .finally(() => setBusy(false));
                  }}
                >
                  Delete
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[var(--color-text-muted)]">
            Select a region from a captured frame to add your first template.
          </p>
        )}
      </Panel>
    </div>
  );
}
