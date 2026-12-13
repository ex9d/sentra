import { Plus, Search } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@renderer/components/UI/buttons/Button";
import { inputClass } from "./controls";
import { BUILTIN_COLLECTION_ITEMS, type BuiltinCollectionKey } from "./types";

type Destination = (typeof BUILTIN_COLLECTION_ITEMS)[number];

function searchText(text: string) {
  return text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export default function CollectionDestinationPicker({
  id,
  available,
  onChoose,
  onCancel,
}: {
  id: string;
  available: ReadonlySet<BuiltinCollectionKey>;
  onChoose: (key: BuiltinCollectionKey) => void;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const words = searchText(query).split(" ").filter(Boolean);
  const groups = new Map<string, Destination[]>();
  let count = 0;
  for (const item of BUILTIN_COLLECTION_ITEMS) {
    if (!available.has(item.key)) continue;
    const text = searchText(`${item.label} ${item.group}`);
    if (!words.every((word) => text.includes(word))) continue;
    const group = groups.get(item.group);
    if (group) group.push(item);
    else groups.set(item.group, [item]);
    count += 1;
  }

  useLayoutEffect(() => {
    search.current?.focus();
  }, []);

  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="min-w-0 space-y-2 rounded-[var(--content-radius)] border border-[var(--color-border-strong)] bg-[var(--color-surface-muted)] px-3 py-2.5"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1 basis-56">
          <h4 id={`${id}-title`} className="text-sm font-semibold">
            Choose a destination
          </h4>
          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
            New routines start disabled with the catalog’s default interval.
            Only unused destinations are shown.
          </p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
        <label className="min-w-0 flex-1 basis-56 text-xs text-[var(--color-text-secondary)]">
          <span className="mb-1 block">Search destinations</span>
          <span className="relative block">
            <Search
              size={14}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--color-text-muted)]"
            />
            <input
              ref={search}
              type="search"
              className={`${inputClass} pl-8`}
              value={query}
              placeholder="Try Wealth Clock or Dispensers"
              onChange={(event) => {
                setQuery(event.target.value);
                if (list.current) list.current.scrollTop = 0;
              }}
            />
          </span>
        </label>
        <p
          aria-live="polite"
          className="py-2 text-xs tabular-nums text-[var(--color-text-muted)]"
        >
          {count} {count === 1 ? "destination" : "destinations"}
        </p>
      </div>
      {count === 0 ? (
        <p className="rounded-[var(--control-radius)] border border-dashed border-[var(--color-border-strong)] px-3 py-4 text-center text-xs text-[var(--color-text-secondary)]">
          {available.size
            ? "No destinations match. Try another name or group."
            : "All destinations are already in this profile."}
        </p>
      ) : (
        <div
          ref={list}
          className="styled-scrollbar max-h-[min(42vh,18rem)] space-y-3 overflow-y-auto overscroll-contain px-1 py-1"
        >
          {[...groups].map(([group, items]) => (
            <div key={group}>
              <h5 className="mb-1.5 text-2xs font-semibold text-[var(--color-text-secondary)]">
                {group}
              </h5>
              <ul className="grid gap-1.5 @min-[29rem]:grid-cols-2">
                {items.map((item) => {
                  const optionId = `${id}-${item.key}`;
                  return (
                    <li key={item.key} className="min-w-0">
                      <button
                        type="button"
                        aria-labelledby={optionId}
                        aria-describedby={`${optionId}-interval`}
                        className="flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5 text-left text-xs hover:border-[var(--accent-color)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)] disabled:cursor-default disabled:opacity-50"
                        onClick={() => onChoose(item.key)}
                      >
                        <span className="min-w-0">
                          <span
                            id={optionId}
                            className="block font-medium text-[var(--color-text-primary)]"
                          >
                            {item.label}
                          </span>
                          <span
                            id={`${optionId}-interval`}
                            className="mt-0.5 block text-2xs tabular-nums text-[var(--color-text-muted)]"
                          >
                            Every {item.intervalMinutes} min
                          </span>
                        </span>
                        <Plus
                          size={15}
                          aria-hidden="true"
                          className="shrink-0 text-[var(--accent-color-text)]"
                        />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
