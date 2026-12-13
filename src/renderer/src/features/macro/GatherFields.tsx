import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  ClipboardPaste,
  Copy,
  GripVertical,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
import { macroCommand, parseGatherField } from "./api";
import { Button } from "@renderer/components/UI/buttons/Button";
import { Field, Help, inputClass } from "./controls";
import {
  addGatherField,
  MAX_GATHER_FIELDS,
  profileFields,
  reorderGatherField,
  replaceGatherField,
  saveGatherDefault,
} from "./gatherFieldSettings";
import { BSS_FIELDS, type BssProfile, type GatherField } from "./types";

const fieldZones = [
  [
    "Starter Zone",
    ["Sunflower", "Dandelion", "Mushroom", "Blue Flower", "Clover"],
  ],
  ["5 Bee Zone", ["Spider", "Bamboo", "Strawberry"]],
  ["10 Bee Zone", ["Pineapple", "Stump"]],
  ["15 Bee Zone", ["Cactus", "Pumpkin", "Pine Tree", "Rose"]],
  ["25 Bee Zone", ["Mountain Top"]],
  ["35 Bee Zone", ["Coconut", "Pepper"]],
] as const satisfies ReadonlyArray<
  readonly [string, readonly (typeof BSS_FIELDS)[number][]]
>;

function fieldDuration(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

const patternName = (field: GatherField) =>
  field.pattern === "script"
    ? (field.scriptPattern?.name ?? "Script")
    : field.pattern.charAt(0).toUpperCase() + field.pattern.slice(1);

export default function GatherFields({
  profile,
  selectedId,
  onSelect,
  onChange,
  disabled,
  selectionOnly = false,
  renderEditor,
}: {
  profile: BssProfile;
  selectedId: string;
  onSelect: (id: string) => void;
  onChange: (profile: BssProfile) => void;
  disabled: boolean;
  selectionOnly?: boolean;
  renderEditor?: () => ReactNode;
}) {
  const fields = profileFields(profile);
  const selected = fields.findIndex((field) => field.id === selectedId);
  const index = selected < 0 ? 0 : selected;
  const atLimit = fields.length >= MAX_GATHER_FIELDS;
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(true);
  const [fieldToAdd, setFieldToAdd] = useState<
    (typeof BSS_FIELDS)[number] | null
  >(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const active = fields[index];
  const savedDefault = profile.fieldDefaults?.find(
    (field) => field.field === active.field,
  );
  const mounted = useRef(true);
  const working = useRef(false);
  const current = useRef({ profile, disabled, id: active.id });
  current.current = { profile, disabled, id: active.id };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!menuId) return;
    const dismiss = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setMenuId(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuId(null);
        menuButton.current?.focus();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [menuId]);
  const clipboard = async (paste: boolean) => {
    if (disabled || working.current) return;
    working.current = true;
    setPending(true);
    setMessage("");
    const snapshot = current.current;
    const valid = () =>
      mounted.current &&
      !current.current.disabled &&
      current.current.profile === snapshot.profile &&
      current.current.id === snapshot.id;
    try {
      if (paste) {
        const field = parseGatherField(
          await macroCommand({ action: "pasteField" }),
        );
        if (valid()) {
          onChange(replaceGatherField(snapshot.profile, snapshot.id, field));
          setMessage("Field pasted. Save to apply.");
        }
      } else {
        await macroCommand({
          action: "copyField",
          program: parseGatherField(active),
        });
        if (valid()) setMessage("Field copied.");
      }
    } catch (error) {
      if (valid())
        setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      working.current = false;
      if (mounted.current) setPending(false);
    }
  };
  const add = (duplicate: boolean, field?: (typeof BSS_FIELDS)[number]) => {
    if (disabled || working.current) return;
    const result = addGatherField(profile, fields[index].id, duplicate, field);
    if (!result) return;
    onChange(result.profile);
    onSelect(result.selectedId);
    setEditorOpen(true);
    setFieldToAdd(null);
  };
  const move = (direction: number) => {
    if (disabled || working.current || !profile.fieldRotation?.length) return;
    const target = index + direction;
    if (target < 0 || target >= fields.length) return;
    const next = [...fields];
    [next[index], next[target]] = [next[target], next[index]];
    onChange({ ...profile, fieldRotation: next });
  };
  const remove = () => {
    if (disabled || working.current || fields.length <= 1) return;
    const next = fields.filter((_, position) => position !== index);
    onChange({ ...profile, fieldRotation: next });
    onSelect(next[Math.min(index, next.length - 1)].id);
  };
  const act = (action: () => void) => {
    setMenuId(null);
    action();
  };
  return (
    <section className="space-y-2" aria-label="Gather fields">
      <div className="flex min-h-7 items-center gap-2">
        <h3 className="flex-1 text-xs font-semibold">
          {selectionOnly ? "Fields" : "Gather order"}
          <span className="ml-2 font-normal text-[var(--color-text-muted)]">
            {fields.length}/{MAX_GATHER_FIELDS}
          </span>
        </h3>
        {!selectionOnly && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled || pending || atLimit}
            aria-expanded={renderEditor ? fieldToAdd !== null : undefined}
            onClick={() =>
              act(() => {
                if (!renderEditor) add(false);
                else
                  setFieldToAdd((current) =>
                    current
                      ? null
                      : (BSS_FIELDS.find(
                          (name) => !fields.some((item) => item.field === name),
                        ) ?? BSS_FIELDS[0]),
                  );
              })
            }
          >
            <Plus size={14} className="mr-1" /> Add field
          </Button>
        )}
        <Help label="Gather fields">
          {selectionOnly
            ? "Select a field to edit its hotbar settings."
            : "Fields run in order. Drag to reorder; use the pencil to edit. Each field keeps its own settings, routes and backpack trigger."}
        </Help>
      </div>
      {fieldToAdd !== null && (
        <div
          role="group"
          aria-label="Add gather field"
          className="flex flex-wrap items-end gap-2 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface)] p-2.5"
        >
          <div className="min-w-36 flex-1">
            <Field label="Field to add">
              <select
                className={inputClass}
                disabled={disabled || pending}
                value={fieldToAdd}
                onChange={(event) => {
                  const field = BSS_FIELDS.find(
                    (name) => name === event.target.value,
                  );
                  if (field) setFieldToAdd(field);
                }}
              >
                {fieldZones.map(([zone, names]) => (
                  <optgroup key={zone} label={zone}>
                    {names.map((name) => (
                      <option key={name}>{name}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </Field>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={disabled || pending || atLimit}
            onClick={() => add(false, fieldToAdd)}
          >
            Add selected field
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setFieldToAdd(null)}
          >
            Cancel
          </Button>
        </div>
      )}
      <div className="space-y-1.5" aria-label="Gather field order">
        {fields.map((field, position) => {
          const editing = position === index;
          const expanded = menuId === field.id && editing;
          return (
            <div
              key={field.id}
              role="group"
              aria-label={`Gather field ${position + 1}: ${field.field}`}
              className={`min-w-0 rounded-[var(--control-radius)] border ${editing ? "border-[var(--accent-color)]/65 bg-[var(--color-surface-hover)]" : "border-[var(--color-border)] bg-[var(--color-surface-muted)]"}`}
            >
              <div className="flex min-w-0 items-center">
                <button
                  type="button"
                  disabled={disabled || pending}
                  draggable={
                    !disabled && !pending && !selectionOnly && fields.length > 1
                  }
                  onDragStart={(event) => {
                    if (disabled || pending || selectionOnly) {
                      event.preventDefault();
                      return;
                    }
                    setMenuId(null);
                    setDragging(field.id);
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", field.id);
                  }}
                  onDragOver={(event) => {
                    if (dragging && !disabled && !pending)
                      event.preventDefault();
                  }}
                  onDrop={(event) => {
                    if (!dragging || disabled || pending || selectionOnly)
                      return;
                    event.preventDefault();
                    event.stopPropagation();
                    onChange(reorderGatherField(profile, dragging, field.id));
                    setDragging(null);
                  }}
                  onDragEnd={() => setDragging(null)}
                  aria-label={`Edit gather field ${position + 1}: ${field.field}`}
                  aria-pressed={editing}
                  aria-expanded={
                    renderEditor ? editing && editorOpen : undefined
                  }
                  onClick={() => {
                    setMenuId(null);
                    if (renderEditor) setEditorOpen(!editing || !editorOpen);
                    onSelect(field.id);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                >
                  {!selectionOnly && fields.length > 1 && (
                    <GripVertical
                      size={12}
                      className="shrink-0 text-[var(--color-text-muted)]"
                    />
                  )}
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] text-3xs tabular-nums text-[var(--color-text-muted)]">
                    {position + 1}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 text-xs">
                    <span className="min-w-0 truncate tabular-nums text-[var(--color-text-secondary)]">
                      {fieldDuration(field.gatherSeconds)} ·{" "}
                      {patternName(field)}
                    </span>
                    <span className="min-w-0 truncate font-medium">
                      {field.field}
                    </span>
                  </span>
                  <Pencil
                    size={12}
                    className={`shrink-0 ${editing ? "text-[var(--accent-color-text)]" : "text-[var(--color-text-muted)]"}`}
                  />
                </button>
                {!selectionOnly && (
                  <div
                    ref={expanded ? menu : undefined}
                    className="relative shrink-0"
                  >
                    <Button
                      ref={expanded ? menuButton : undefined}
                      type="button"
                      variant="ghost"
                      size="iconSm"
                      className="mr-1"
                      aria-label={`Actions for gather field ${position + 1}: ${field.field}`}
                      aria-expanded={expanded}
                      disabled={disabled || pending}
                      onClick={() => {
                        onSelect(field.id);
                        if (!editing) setEditorOpen(false);
                        setMenuId(expanded ? null : field.id);
                      }}
                    >
                      <MoreHorizontal size={15} />
                    </Button>
                    {expanded && (
                      <div
                        role="group"
                        aria-label="Selected field actions"
                        className="absolute right-0 top-full z-30 mt-1 w-52 space-y-0.5 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface)] p-1 shadow-lg"
                      >
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="w-full justify-start gap-2"
                          disabled={disabled || pending || atLimit}
                          onClick={() => act(() => add(true))}
                        >
                          <Copy size={13} /> Duplicate field
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="w-full justify-start gap-2"
                          aria-label="Move field earlier"
                          disabled={disabled || pending || index === 0}
                          onClick={() => act(() => move(-1))}
                        >
                          <ArrowUp size={13} /> Move earlier
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="w-full justify-start gap-2"
                          aria-label="Move field later"
                          disabled={
                            disabled || pending || index === fields.length - 1
                          }
                          onClick={() => act(() => move(1))}
                        >
                          <ArrowDown size={13} /> Move later
                        </Button>
                        <div className="my-1 border-t border-[var(--color-border)]" />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="w-full justify-start gap-2"
                          disabled={disabled || pending}
                          onClick={() => act(() => void clipboard(false))}
                        >
                          <Copy size={13} /> Copy field
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="w-full justify-start gap-2"
                          disabled={disabled || pending}
                          onClick={() => act(() => void clipboard(true))}
                        >
                          <ClipboardPaste size={13} /> Paste field
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="w-full justify-start gap-2"
                          disabled={disabled || pending}
                          onClick={() =>
                            act(() => {
                              if (disabled || working.current) return;
                              onChange(saveGatherDefault(profile, active));
                              setMessage(
                                `${active.field} default updated. Save the profile to keep it.`,
                              );
                            })
                          }
                        >
                          <Save size={13} /> Save field default
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="w-full justify-start gap-2"
                          disabled={disabled || pending || !savedDefault}
                          onClick={() =>
                            act(() => {
                              if (disabled || working.current || !savedDefault)
                                return;
                              onChange(
                                replaceGatherField(
                                  profile,
                                  active.id,
                                  savedDefault,
                                ),
                              );
                              setMessage(`${active.field} default applied.`);
                            })
                          }
                        >
                          <RotateCcw size={13} /> Apply field default
                        </Button>
                        <div className="my-1 border-t border-[var(--color-border)]" />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="w-full justify-start gap-2 !text-red-400"
                          disabled={disabled || pending || fields.length <= 1}
                          onClick={() => act(remove)}
                        >
                          <Trash2 size={13} /> Delete field
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
              {editing && editorOpen && renderEditor && (
                <div className="rounded-b-[var(--control-radius)] border-t border-[var(--color-border)] bg-[var(--color-surface)]">
                  {renderEditor()}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {pending && (
        <p role="status" className="text-2xs text-[var(--color-text-muted)]">
          Working with clipboard…
        </p>
      )}
      {message && (
        <p
          role="status"
          className="text-2xs text-[var(--color-text-secondary)]"
        >
          {message}
        </p>
      )}
      {!selectionOnly &&
        !profile.automaticNavigation &&
        fields.length > 1 &&
        fields.some(
          (field) => !field.routeProgramId || !field.returnProgramId,
        ) && (
          <p
            role="status"
            className="text-2xs text-[var(--color-text-secondary)]"
          >
            Assign paired hive routes for every field in Settings.
          </p>
        )}
    </section>
  );
}
