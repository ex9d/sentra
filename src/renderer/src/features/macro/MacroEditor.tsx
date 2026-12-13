import { Button } from "@renderer/components/UI/buttons/Button";
import {
  ArrowDown,
  ArrowUp,
  Clock3,
  Code2,
  Gauge,
  Keyboard,
  ListOrdered,
  MousePointer2,
  Plus,
  Repeat2,
  ScanEye,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import { macroActionLimit, macroFileSizeLimit } from "./api";
import { Field, inputClass, Panel } from "./controls";
import type {
  ImageTemplate,
  MacroAction,
  MacroActionKind,
  MacroProgram,
} from "./types";

export const actionKinds: MacroActionKind[] = [
  "wait",
  "keyDown",
  "keyUp",
  "mouseMove",
  "mouseDown",
  "mouseUp",
  "scroll",
  "waitImage",
  "ifImage",
];

const actionNames: Record<MacroActionKind, string> = {
  wait: "Wait",
  keyDown: "Key down",
  keyUp: "Key up",
  mouseMove: "Mouse move",
  mouseDown: "Mouse button down",
  mouseUp: "Mouse button up",
  scroll: "Scroll",
  waitImage: "Wait for image",
  ifImage: "If image is visible",
};

const actionIcons: Record<MacroActionKind, LucideIcon> = {
  wait: Clock3,
  keyDown: Keyboard,
  keyUp: Keyboard,
  mouseMove: MousePointer2,
  mouseDown: MousePointer2,
  mouseUp: MousePointer2,
  scroll: MousePointer2,
  waitImage: ScanEye,
  ifImage: ScanEye,
};

const keyOptions: Array<[number, string]> = [
  ...Array.from({ length: 26 }, (_, index): [number, string] => [
    index + 4,
    String.fromCharCode(65 + index),
  ]),
  ...Array.from({ length: 9 }, (_, index): [number, string] => [
    index + 30,
    String(index + 1),
  ]),
  [39, "0"],
  [40, "Enter"],
  [41, "Escape"],
  [42, "Backspace"],
  [43, "Tab"],
  [44, "Space"],
  [45, "-"],
  [46, "="],
  [47, "["],
  [48, "]"],
  [49, "\\"],
  [51, ";"],
  [52, "'"],
  [53, "`"],
  [54, ","],
  [55, "."],
  [56, "/"],
  ...Array.from({ length: 12 }, (_, index): [number, string] => [
    index + 58,
    `F${index + 1}`,
  ]),
  [74, "Home"],
  [75, "Page Up"],
  [76, "Delete"],
  [77, "End"],
  [78, "Page Down"],
  [79, "Right"],
  [80, "Left"],
  [81, "Down"],
  [82, "Up"],
  [224, "Left Ctrl"],
  [225, "Left Shift"],
  [226, "Left Alt / Option"],
  [227, "Left Meta / Command"],
  [228, "Right Ctrl"],
  [229, "Right Shift"],
  [230, "Right Alt / Option"],
  [231, "Right Meta / Command"],
];

const actionsSchema = z
  .array(
    z
      .object({
        kind: z.enum(actionKinds as [MacroActionKind, ...MacroActionKind[]]),
        key: z.number().int().min(0).max(255).optional(),
        x: z.number().finite().optional(),
        y: z.number().finite().optional(),
        delayMs: z.number().int().min(0).max(3_600_000).optional(),
        durationMs: z.number().int().min(0).max(3_600_000).optional(),
        templateId: z.number().int().positive().optional(),
        threshold: z.number().min(0).max(1).optional(),
        skipCount: z.number().int().min(0).optional(),
        invert: z.boolean().optional(),
      })
      .strict(),
  )
  .min(1)
  .max(macroActionLimit);

export function parseActionJson(source: string): MacroAction[] {
  if (new Blob([source]).size > macroFileSizeLimit)
    throw new Error("The action sequence must be 32 MiB or smaller.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new Error("The action sequence must be valid JSON.");
  }
  const result = actionsSchema.safeParse(parsed);
  if (!result.success)
    throw new Error(
      "Check the action types, numbers, and durations in the sequence.",
    );
  return result.data;
}

function newAction(
  kind: MacroActionKind,
  actions: readonly MacroAction[],
): MacroAction {
  if (kind === "wait") return { kind, durationMs: 500 };
  if (kind === "keyDown" || kind === "keyUp") return { kind, key: 26 };
  if (kind === "mouseDown" || kind === "mouseUp") {
    for (let index = actions.length - 1; index >= 0; index--) {
      const previous = actions[index];
      if (
        previous.kind === "mouseMove" ||
        previous.kind === "mouseDown" ||
        previous.kind === "mouseUp"
      )
        return { kind, key: 1, x: previous.x ?? 0, y: previous.y ?? 0 };
    }
    return { kind, key: 1, x: 0, y: 0 };
  }
  if (kind === "mouseMove") return { kind, x: 0, y: 0 };
  if (kind === "scroll") return { kind, x: 0, y: 1 };
  return {
    kind,
    threshold: 0.9,
    durationMs: 5000,
    ...(kind === "ifImage" ? { skipCount: 1 } : {}),
  };
}

export default function MacroEditor({
  program,
  onChange,
  templates,
  disabled,
}: {
  program: MacroProgram;
  onChange: (program: MacroProgram) => void;
  templates: ImageTemplate[];
  disabled: boolean;
}) {
  const [addingKind, setAddingKind] = useState<MacroActionKind>("wait");
  const [json, setJson] = useState<string | null>(null);
  const [error, setError] = useState("");
  const replaceAction = (index: number, patch: Partial<MacroAction>) => {
    onChange({
      ...program,
      actions: program.actions.map((action, current) =>
        current === index ? { ...action, ...patch } : action,
      ),
    });
  };
  const moveAction = (index: number, direction: -1 | 1) => {
    const actions = [...program.actions];
    const target = index + direction;
    [actions[index], actions[target]] = [actions[target], actions[index]];
    onChange({ ...program, actions });
  };
  return (
    <Panel
      title="Action sequence"
      description="Build your sequence step by step. Pair presses with releases, and add waits to control timing. Mouse positions use the client window."
    >
      <fieldset disabled={disabled} className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] px-3 py-2.5 text-xs text-[var(--color-text-secondary)]">
          <span className="flex items-center gap-2">
            <ListOrdered
              size={14}
              className="text-[var(--accent-color-text)]"
              aria-hidden="true"
            />
            <span className="font-medium tabular-nums text-[var(--color-text-primary)]">
              {program.actions.length.toLocaleString()}
            </span>
            actions
          </span>
          <span className="flex items-center gap-2">
            <Gauge
              size={14}
              className="text-[var(--color-text-muted)]"
              aria-hidden="true"
            />
            {program.speed}× speed
          </span>
          <span className="flex items-center gap-2">
            <Repeat2
              size={14}
              className="text-[var(--color-text-muted)]"
              aria-hidden="true"
            />
            {program.loops === 0
              ? "Continuous"
              : `${program.loops.toLocaleString()} ${program.loops === 1 ? "loop" : "loops"}`}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label="Macro name">
            <input
              className={inputClass}
              value={program.name}
              maxLength={128}
              onChange={(event) =>
                onChange({ ...program, name: event.target.value })
              }
            />
          </Field>
          <Field label="Playback speed">
            <input
              className={inputClass}
              type="number"
              min="0.1"
              max="10"
              step="0.1"
              value={program.speed}
              onChange={(event) =>
                onChange({ ...program, speed: Number(event.target.value) })
              }
            />
          </Field>
          <Field label="Loops (0 means continuous)">
            <input
              className={inputClass}
              type="number"
              min="0"
              max="1000000"
              value={program.loops}
              onChange={(event) =>
                onChange({ ...program, loops: Number(event.target.value) })
              }
            />
          </Field>
        </div>
        <Field label="Notes">
          <input
            className={inputClass}
            value={program.description ?? ""}
            maxLength={1024}
            onChange={(event) =>
              onChange({ ...program, description: event.target.value })
            }
          />
        </Field>
        <div className="flex flex-wrap items-center gap-2 border-y border-[var(--color-border)] py-3">
          <select
            aria-label="Action to add"
            className={`${inputClass} !w-auto min-w-40 flex-1 sm:flex-none`}
            value={addingKind}
            onChange={(event) =>
              setAddingKind(event.target.value as MacroActionKind)
            }
          >
            {actionKinds.map((kind) => (
              <option key={kind} value={kind}>
                {actionNames[kind]}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="default"
            disabled={
              json !== null || program.actions.length >= macroActionLimit
            }
            onClick={() =>
              onChange({
                ...program,
                actions: [
                  ...program.actions,
                  newAction(addingKind, program.actions),
                ],
              })
            }
          >
            <Plus size={14} className="mr-1" />
            Add action
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="sm:ml-auto"
            onClick={() => {
              setJson(
                json === null ? JSON.stringify(program.actions, null, 2) : null,
              );
              setError("");
            }}
          >
            <Code2 size={14} className="mr-1.5" aria-hidden="true" />
            {json === null ? "Edit as JSON" : "Close JSON editor"}
          </Button>
        </div>
        {json !== null ? (
          <div className="space-y-2">
            <textarea
              aria-label="Action JSON"
              className={`${inputClass} !h-72 py-3 font-mono text-xs resize-y`}
              spellCheck={false}
              value={json}
              onChange={(event) => setJson(event.target.value)}
            />
            {error && (
              <p role="alert" className="text-xs text-red-500">
                {error}
              </p>
            )}
            <Button
              size="sm"
              onClick={() => {
                try {
                  onChange({ ...program, actions: parseActionJson(json) });
                  setJson(null);
                  setError("");
                } catch (failure) {
                  setError(
                    failure instanceof Error
                      ? failure.message
                      : "Could not read the action sequence",
                  );
                }
              }}
            >
              Apply action JSON
            </Button>
          </div>
        ) : (
          <div className="max-h-[540px] space-y-3 overflow-y-auto pr-1 styled-scrollbar">
            {program.actions.slice(0, 200).map((action, index) => {
              const ActionIcon = actionIcons[action.kind];
              return (
                <div
                  key={index}
                  className="overflow-hidden rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] transition-colors hover:border-[var(--color-border-strong)]"
                >
                  <div className="flex items-center gap-2.5 border-b border-[var(--color-border)] px-3 py-2.5">
                    <span
                      className="flex size-7 shrink-0 items-center justify-center rounded-lg text-2xs font-semibold tabular-nums text-[var(--accent-color-text)]"
                      style={{
                        background:
                          "color-mix(in srgb, var(--accent-color) 10%, transparent)",
                      }}
                    >
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <ActionIcon
                      size={15}
                      className="shrink-0 text-[var(--color-text-muted)]"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--color-text-primary)]">
                      {actionNames[action.kind]}
                    </span>
                    {!!action.delayMs && (
                      <span className="hidden items-center gap-1 text-3xs tabular-nums text-[var(--color-text-muted)] sm:flex">
                        <Clock3 size={11} aria-hidden="true" />+{action.delayMs}{" "}
                        ms
                      </span>
                    )}
                    <Button
                      variant="ghost"
                      size="iconSm"
                      aria-label={`Move action ${index + 1} up`}
                      disabled={index === 0}
                      onClick={() => moveAction(index, -1)}
                    >
                      <ArrowUp size={13} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="iconSm"
                      aria-label={`Move action ${index + 1} down`}
                      disabled={index === program.actions.length - 1}
                      onClick={() => moveAction(index, 1)}
                    >
                      <ArrowDown size={13} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="iconSm"
                      aria-label={`Delete action ${index + 1}`}
                      onClick={() =>
                        onChange({
                          ...program,
                          actions: program.actions.filter(
                            (_, current) => current !== index,
                          ),
                        })
                      }
                    >
                      <Trash2 size={13} />
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 xl:grid-cols-4">
                    {(action.kind === "keyDown" || action.kind === "keyUp") && (
                      <Field label="Key">
                        <select
                          className={inputClass}
                          value={action.key}
                          onChange={(event) =>
                            replaceAction(index, {
                              key: Number(event.target.value),
                            })
                          }
                        >
                          {keyOptions.map(([key, name]) => (
                            <option key={key} value={key}>
                              {name}
                            </option>
                          ))}
                          {action.key !== undefined &&
                            !keyOptions.some(([key]) => key === action.key) && (
                              <option value={action.key}>
                                HID {action.key}
                              </option>
                            )}
                        </select>
                      </Field>
                    )}
                    {(action.kind === "mouseDown" ||
                      action.kind === "mouseUp") && (
                      <Field label="Button">
                        <select
                          className={inputClass}
                          value={action.key}
                          onChange={(event) =>
                            replaceAction(index, {
                              key: Number(event.target.value),
                            })
                          }
                        >
                          <option value={1}>Left</option>
                          <option value={2}>Right</option>
                          <option value={3}>Middle</option>
                        </select>
                      </Field>
                    )}
                    {(action.kind === "mouseMove" ||
                      action.kind === "mouseDown" ||
                      action.kind === "mouseUp" ||
                      action.kind === "scroll") && (
                      <>
                        <Field
                          label={
                            action.kind === "scroll" ? "Horizontal scroll" : "X"
                          }
                        >
                          <input
                            className={inputClass}
                            type="number"
                            value={action.x ?? 0}
                            onChange={(event) =>
                              replaceAction(index, {
                                x: Number(event.target.value),
                              })
                            }
                          />
                        </Field>
                        <Field
                          label={
                            action.kind === "scroll" ? "Vertical scroll" : "Y"
                          }
                        >
                          <input
                            className={inputClass}
                            type="number"
                            value={action.y ?? 0}
                            onChange={(event) =>
                              replaceAction(index, {
                                y: Number(event.target.value),
                              })
                            }
                          />
                        </Field>
                      </>
                    )}
                    <Field label="Delay before (ms)">
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        max="3600000"
                        value={action.delayMs ?? 0}
                        onChange={(event) =>
                          replaceAction(index, {
                            delayMs: Number(event.target.value),
                          })
                        }
                      />
                    </Field>
                    {(action.kind === "wait" ||
                      action.kind === "waitImage") && (
                      <Field
                        label={
                          action.kind === "waitImage"
                            ? "Timeout (ms)"
                            : "Wait (ms)"
                        }
                      >
                        <input
                          className={inputClass}
                          type="number"
                          min="0"
                          max="3600000"
                          value={action.durationMs ?? 0}
                          onChange={(event) =>
                            replaceAction(index, {
                              durationMs: Number(event.target.value),
                            })
                          }
                        />
                      </Field>
                    )}
                    {(action.kind === "waitImage" ||
                      action.kind === "ifImage") && (
                      <>
                        <Field label="Image template">
                          <select
                            className={inputClass}
                            value={action.templateId ?? ""}
                            onChange={(event) =>
                              replaceAction(index, {
                                templateId: Number(event.target.value),
                              })
                            }
                          >
                            <option value="" disabled>
                              Select template
                            </option>
                            {templates.map((template) => (
                              <option key={template.id} value={template.id}>
                                {template.name}
                              </option>
                            ))}
                          </select>
                        </Field>
                        <Field label="Match confidence">
                          <input
                            className={inputClass}
                            type="number"
                            min="0"
                            max="1"
                            step="0.01"
                            value={action.threshold ?? 0.9}
                            onChange={(event) =>
                              replaceAction(index, {
                                threshold: Number(event.target.value),
                              })
                            }
                          />
                        </Field>
                      </>
                    )}
                    {action.kind === "ifImage" && (
                      <Field label="Skip next actions when absent">
                        <input
                          className={inputClass}
                          type="number"
                          min="0"
                          value={action.skipCount ?? 1}
                          onChange={(event) =>
                            replaceAction(index, {
                              skipCount: Number(event.target.value),
                            })
                          }
                        />
                      </Field>
                    )}
                  </div>
                </div>
              );
            })}
            {!program.actions.length && (
              <div className="flex flex-col items-center rounded-[var(--control-radius)] border border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface-muted)] px-5 py-10 text-center">
                <span className="mb-3 flex size-12 items-center justify-center rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--accent-color-text)]">
                  <Keyboard size={22} aria-hidden="true" />
                </span>
                <p className="text-sm font-medium text-[var(--color-text-primary)]">
                  Your sequence starts here
                </p>
                <p className="mt-1.5 text-xs text-[var(--color-text-muted)]">
                  Record the client or add your first action.
                </p>
              </div>
            )}
            {program.actions.length > 200 && (
              <p className="text-xs text-[var(--color-text-muted)]">
                Showing the first 200 actions. Use the JSON editor to edit the
                complete sequence.
              </p>
            )}
          </div>
        )}
      </fieldset>
    </Panel>
  );
}
