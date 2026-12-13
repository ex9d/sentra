import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@renderer/components/UI/buttons/Button";
import AccountSetupWizard, { type SetupStep } from "./AccountSetupWizard";
import { macroCommand } from "./api";
import { readAccountSettings } from "./accountSettings";
import { Field, Help, inputClass } from "./controls";
import type { BssAccountSettings, BssProfile } from "./types";

function gameForm(
  settings?: BssAccountSettings,
  suggestedProfile?: BssProfile,
) {
  const knownMovement =
    suggestedProfile?.movement ??
    suggestedProfile?.fieldRotation?.find((field) => field.movement)?.movement;
  const known = knownMovement?.speedStudsPerSecond;
  const knownDelay = knownMovement?.keyDelayMs;
  const knownSlot = [
    suggestedProfile?.sprinklerSlot,
    ...(suggestedProfile?.fieldRotation?.map((field) => field.sprinklerSlot) ??
      []),
  ].find((slot) => Number.isInteger(slot) && slot! >= 1 && slot! <= 9);
  const slot = settings ? settings.sprinklerSlot : knownSlot;
  const navigation = settings?.navigation;
  return {
    speed: settings
      ? String(settings.moveSpeed)
      : known !== undefined &&
          Number.isFinite(known) &&
          known >= 1 &&
          known <= 200
        ? String(known)
        : "",
    delay: String(
      settings?.keyDelayMs ??
        (Number.isInteger(knownDelay) && knownDelay! >= 0 && knownDelay! <= 500
          ? knownDelay
          : 50),
    ),
    sprinkler: slot ? String(slot) : "",
    automatic: navigation?.enabled ?? true,
    hiveSlot: String(navigation?.preferredHiveSlot ?? 1),
    beeCount: navigation ? String(navigation.beeCount) : "",
    maxResets: String(navigation?.maxResets ?? 5),
    moveMethod: navigation?.moveMethod ?? "walk",
    fastPineReturn: navigation?.fastPineReturn ?? false,
    claimMethod: navigation?.claimMethod ?? "preferredFirst",
  };
}

export type GameForm = ReturnType<typeof gameForm>;
const gameEdits = (base: GameForm, draft: Partial<GameForm>) =>
  (Object.keys(draft) as (keyof GameForm)[]).some(
    (key) => draft[key] !== base[key],
  );

export default function AccountSetup({
  accountId,
  settings,
  suggestedProfile,
  view = "all",
  disabled,
  onCommitted,
  onSaved,
  onError,
  onWorkingChange,
}: {
  accountId: string;
  settings?: BssAccountSettings;
  suggestedProfile?: BssProfile;
  view?: "all" | "movement" | "routing" | "join";
  disabled: boolean;
  onCommitted: (accountId: string, settings: BssAccountSettings) => void;
  onSaved: (settings: BssAccountSettings) => void;
  onError: (error: unknown) => void;
  onWorkingChange: (working: boolean) => void;
}) {
  const [drafts, setDrafts] = useState<ReadonlyMap<string, Partial<GameForm>>>(
    () => new Map(),
  );
  const [steps, setSteps] = useState<ReadonlyMap<string, SetupStep>>(
    () => new Map(),
  );
  const step = steps.get(accountId) ?? "speed";
  const setStep = (next: SetupStep) =>
    setSteps((current) => new Map(current).set(accountId, next));
  const base = gameForm(settings, suggestedProfile);
  const draft = drafts.get(accountId) ?? {};
  const form = { ...base, ...draft };
  const dirty = gameEdits(base, draft);
  const {
    speed,
    delay,
    sprinkler,
    automatic,
    hiveSlot,
    beeCount,
    maxResets,
    moveMethod,
    fastPineReturn,
    claimMethod,
  } = form;
  const awaitingSetup = !settings?.navigation;
  const fastPineHint = useId();
  const edit = <K extends keyof GameForm>(key: K, value: GameForm[K]) => {
    setDrafts((current) => {
      const next = new Map(current);
      const fields = { ...next.get(accountId) };
      if (value === base[key]) delete fields[key];
      else fields[key] = value;
      if (Object.keys(fields).length) next.set(accountId, fields);
      else next.delete(accountId);
      return next;
    });
  };
  const discard = (target: string) => {
    setDrafts((current) => {
      if (!current.has(target)) return current;
      const next = new Map(current);
      next.delete(target);
      return next;
    });
    setSteps((current) => {
      if (!current.has(target)) return current;
      const next = new Map(current);
      next.delete(target);
      return next;
    });
  };
  const [pending, setPending] = useState(false);
  const [saveStatus, setSaveStatus] = useState<{
    account: string;
    text: string;
  }>();
  const mounted = useRef(false);
  const working = useRef(false);
  const generation = useRef(0);
  const current = useRef({
    accountId,
    disabled,
    onCommitted,
    onSaved,
    onError,
    onWorkingChange,
  });
  useLayoutEffect(() => {
    current.current = {
      accountId,
      disabled,
      onCommitted,
      onSaved,
      onError,
      onWorkingChange,
    };
  });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current += 1;
      if (working.current) current.current.onWorkingChange(false);
    };
  }, []);
  useLayoutEffect(() => {
    generation.current += 1;
  }, [accountId, disabled]);

  const save = async () => {
    const context = current.current;
    if (
      context.disabled ||
      working.current ||
      !context.accountId ||
      (!dirty && !awaitingSetup)
    )
      return;
    setSaveStatus(undefined);
    let value: BssAccountSettings;
    try {
      value = readAccountSettings({
        moveSpeed: speed.trim() ? Number(speed) : NaN,
        keyDelayMs: delay.trim() ? Number(delay) : NaN,
        sprinklerSlot: sprinkler ? Number(sprinkler) : null,
        navigation: {
          enabled: automatic,
          preferredHiveSlot: Number(hiveSlot),
          beeCount: beeCount.trim() ? Number(beeCount) : NaN,
          maxResets: maxResets.trim() ? Number(maxResets) : NaN,
          moveMethod,
          fastPineReturn,
          claimMethod,
        },
      });
    } catch (error) {
      context.onError(error);
      return;
    }
    const operation = ++generation.current;
    const target = context.accountId;
    const valid = () =>
      mounted.current &&
      operation === generation.current &&
      current.current.accountId === target &&
      !current.current.disabled;
    working.current = true;
    setPending(true);
    context.onWorkingChange(true);
    try {
      const saved = readAccountSettings(
        await macroCommand({
          action: "saveAccountSettings",
          accountId: target,
          program: value,
        }),
      );
      if (mounted.current) {
        discard(target);
        current.current.onCommitted(target, saved);
      }
      if (valid()) {
        setSaveStatus({
          account: target,
          text: "Saved for this account. Applies on next start.",
        });
        current.current.onSaved(saved);
      }
    } catch (error) {
      if (valid()) current.current.onError(error);
    } finally {
      working.current = false;
      if (mounted.current) {
        setPending(false);
        current.current.onWorkingChange(false);
      }
    }
  };
  const fastPineAvailable =
    automatic && moveMethod === "cannon" && Number(beeCount) >= 25;
  const controls = {
    speed: (
      <Field label="Move speed (studs/s)">
        <input
          data-setup-primary
          aria-label="Unbuffed move speed from BSS (studs/s)"
          className={inputClass}
          type="number"
          min={1}
          max={200}
          step={0.1}
          value={speed}
          placeholder="Enter character move speed"
          onChange={(event) => edit("speed", event.target.value)}
        />
      </Field>
    ),
    bees: (
      <Field label="Bee count">
        <input
          data-setup-primary
          className={inputClass}
          type="number"
          min={1}
          max={50}
          step={1}
          value={beeCount}
          placeholder="Enter number of bees"
          onChange={(event) => edit("beeCount", event.target.value)}
        />
      </Field>
    ),
    hive: (
      <Field label="Hive slot">
        <select
          data-setup-primary
          className={inputClass}
          value={hiveSlot}
          onChange={(event) => edit("hiveSlot", event.target.value)}
        >
          {Array.from({ length: 6 }, (_, index) => (
            <option key={index + 1} value={index + 1}>
              Hive {index + 1}
            </option>
          ))}
        </select>
      </Field>
    ),
    sprinkler: (
      <Field label="Sprinkler slot">
        <select
          data-setup-primary
          aria-label="Account sprinkler slot"
          className={inputClass}
          value={sprinkler}
          onChange={(event) => edit("sprinkler", event.target.value)}
        >
          <option value="">None</option>
          {Array.from({ length: 9 }, (_, index) => (
            <option key={index + 1} value={index + 1}>
              Slot {index + 1}
            </option>
          ))}
        </select>
      </Field>
    ),
  };
  const keyDelay = (
    <Field label="Key delay (ms)">
      <input
        aria-label="Account key delay (ms)"
        className={inputClass}
        type="number"
        min={0}
        max={500}
        step={1}
        value={delay}
        onChange={(event) => edit("delay", event.target.value)}
      />
    </Field>
  );
  const travelMethod = (
    <Field label="Travel method">
      <select
        className={inputClass}
        value={moveMethod}
        disabled={!automatic}
        onChange={(event) =>
          edit("moveMethod", event.target.value as GameForm["moveMethod"])
        }
      >
        <option value="walk">Walk</option>
        <option value="cannon">Cannon</option>
      </select>
    </Field>
  );
  const recovery = (
    <Field label="Recovery attempts">
      <input
        className={inputClass}
        type="number"
        min={1}
        max={5}
        step={1}
        value={maxResets}
        onChange={(event) => edit("maxResets", event.target.value)}
      />
    </Field>
  );
  const claiming = (
    <Field label="Hive claiming">
      <select
        className={inputClass}
        value={claimMethod}
        onChange={(event) =>
          edit("claimMethod", event.target.value as GameForm["claimMethod"])
        }
      >
        <option value="preferredFirst">Preferred first</option>
        <option value="firstAvailable">First available</option>
      </select>
    </Field>
  );
  const fastPine = (
    <label className="flex items-center gap-2 text-xs sm:col-span-2">
      <input
        type="checkbox"
        className="h-4 w-4 accent-[var(--accent-color)]"
        checked={fastPineReturn}
        aria-describedby={fastPineHint}
        disabled={!fastPineAvailable}
        onChange={(event) => edit("fastPineReturn", event.target.checked)}
      />
      Fast Pine return (25+ bees)
    </label>
  );
  const pineHint = (
    <span id={fastPineHint}>
      {fastPineAvailable
        ? "Fast Pine changes the Pine Tree return route only."
        : "Fast Pine is only used with automatic Cannon travel and at least 25 bees."}
    </span>
  );
  if (awaitingSetup) {
    return (
      <AccountSetupWizard
        key={accountId}
        step={step}
        value={form}
        controls={controls}
        advanced={
          <>
            {keyDelay}
            {claiming}
            {travelMethod}
            {recovery}
            {fastPine}
            <p className="text-xs text-[var(--color-text-muted)] sm:col-span-2">
              {pineHint}
            </p>
          </>
        }
        dirty={dirty}
        disabled={disabled || !accountId}
        pending={pending}
        onStep={setStep}
        onTravel={(value) => edit("automatic", value)}
        onDiscard={() => discard(accountId)}
        onSave={() => void save()}
      />
    );
  }
  const groupClass = (group: "movement" | "routing" | "join") =>
    view === "all" || view === group
      ? "min-w-0 rounded-[var(--control-radius)] border border-[var(--color-border)] p-3"
      : "hidden";
  return (
    <section
      aria-label="Account game setup"
      className="space-y-3 rounded-[var(--content-radius)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 flex-1 text-xs font-semibold">
          Game settings · selected account
        </h3>
        <Help label="game setup">
          Enter your character&apos;s unbuffed Move speed from Bee Swarm
          Simulator, with no movement buffs. These settings stay with this
          account when you change fields or import presets. Use your current
          slot if you already claimed a hive; otherwise this is your preferred
          slot. Automatic travel cannot start while recorded planter or
          collection jobs are enabled. Keep Roblox visible and focused while
          running. Recorded routes remain saved when you switch travel mode.
        </Help>
        <Button
          aria-label="Save game settings"
          type="button"
          size="sm"
          className="h-8 text-xs"
          disabled={
            !speed.trim() ||
            !beeCount.trim() ||
            !dirty ||
            disabled ||
            pending ||
            !accountId
          }
          onClick={() => void save()}
        >
          {pending ? "Saving…" : "Save"}
        </Button>
        {dirty && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 text-xs"
            disabled={disabled || pending}
            onClick={() => {
              discard(accountId);
              setSaveStatus(undefined);
            }}
          >
            Discard changes
          </Button>
        )}
      </div>
      <p
        role="status"
        className="text-2xs leading-relaxed text-[var(--color-text-muted)]"
      >
        {dirty
          ? "Unsaved Game changes for this account. Save applies Movement, Routing and Join together."
          : saveStatus?.account === accountId
            ? saveStatus.text
            : "Movement, routing and hive settings stay with this account, not with a Gather card or preset."}
      </p>
      <fieldset
        disabled={disabled || pending || !accountId}
        className="space-y-3"
      >
        <section
          className={groupClass("movement")}
          aria-label="Movement settings"
        >
          <h4 className="mb-2 text-xs font-medium">Movement</h4>
          <div className="grid items-end gap-2 sm:grid-cols-3">
            {controls.speed}
            {keyDelay}
            {controls.sprinkler}
          </div>
          <p className="mt-2 text-2xs text-[var(--color-text-muted)]">
            Use the unbuffed Move Speed shown in Bee Swarm. Sprinkler slot is a
            Roblox hotbar key.
          </p>
        </section>
        <section
          className={groupClass("routing")}
          aria-label="Routing settings"
        >
          <h4 className="mb-2 text-xs font-medium">Routing</h4>
          <div className="grid items-end gap-2 sm:grid-cols-2">
            <label className="flex items-center gap-2 text-xs sm:col-span-2">
              <input
                type="checkbox"
                aria-label="Automatic hive and field travel"
                className="h-4 w-4 accent-[var(--accent-color)]"
                checked={automatic}
                onChange={(event) => edit("automatic", event.target.checked)}
              />
              Automatic travel
            </label>
            {travelMethod}
            {recovery}
            {fastPine}
          </div>
          <p className="mt-2 text-2xs leading-relaxed text-[var(--color-text-muted)]">
            {automatic
              ? "Automatic travel uses built-in routes."
              : "Automatic travel is off. Use a recorded route or start in the field."}{" "}
            {pineHint}
          </p>
        </section>
        <section className={groupClass("join")} aria-label="Join settings">
          <h4 className="mb-2 text-xs font-medium">Join</h4>
          <div className="grid items-end gap-2 sm:grid-cols-3">
            {controls.hive}
            {controls.bees}
            {claiming}
          </div>
          <p className="mt-2 text-2xs text-[var(--color-text-muted)]">
            Enter your current hive if already claimed. Preferred first tries
            the chosen pad before scanning for a free one.
          </p>
        </section>
      </fieldset>
    </section>
  );
}
