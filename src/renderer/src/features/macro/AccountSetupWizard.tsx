import { ArrowLeft, ArrowRight, MapPinned, Route } from "lucide-react";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@renderer/components/UI/buttons/Button";
import type { GameForm } from "./AccountSetup";

const steps = [
  [
    "speed",
    "What’s your move speed?",
    "In Bee Swarm, open your character stats and enter Move Speed without any buffs.",
  ],
  [
    "bees",
    "How many bees are in your hive?",
    "Use the number of bees you have now, not the number of hive slots.",
  ],
  [
    "hive",
    "Which hive slot should Sentra try first?",
    "If you’ve already claimed a hive, choose that slot. Otherwise, choose the one you prefer.",
  ],
  [
    "travel",
    "How should Sentra get to the field?",
    "Choose built-in routes or use your own recordings. You can change this later in Game → Routing.",
  ],
  [
    "sprinkler",
    "Where is your sprinkler?",
    "Pick the number key from your Roblox hotbar. Choose None if you don’t use a sprinkler.",
  ],
  [
    "review",
    "Review and save",
    "These settings belong to this account, not to a Gather card or preset.",
  ],
] as const;
export type SetupStep = (typeof steps)[number][0];

function answerError(step: SetupStep, value: GameForm) {
  if (step === "speed") {
    const speed = Number(value.speed);
    if (!Number.isFinite(speed) || speed < 1 || speed > 200)
      return "Enter an unbuffed move speed from 1 to 200 studs/s.";
  }
  if (step === "bees") {
    const bees = Number(value.beeCount);
    if (!Number.isInteger(bees) || bees < 1 || bees > 50)
      return "Enter a whole number from 1 to 50 bees.";
  }
  return null;
}

export default function AccountSetupWizard({
  step,
  value,
  controls,
  advanced,
  dirty,
  disabled,
  pending,
  onStep,
  onTravel,
  onDiscard,
  onSave,
}: {
  step: SetupStep;
  value: GameForm;
  controls: Record<"speed" | "bees" | "hive" | "sprinkler", ReactNode>;
  advanced: ReactNode;
  dirty: boolean;
  disabled: boolean;
  pending: boolean;
  onStep: (step: SetupStep) => void;
  onTravel: (automatic: boolean) => void;
  onDiscard: () => void;
  onSave: () => void;
}) {
  const id = useId();
  const question = useRef<HTMLDivElement>(null);
  const focusOnStepChange = useRef(false);
  const [invalidStep, setInvalidStep] = useState<SetupStep>();
  const index = steps.findIndex(([name]) => name === step);
  const [, title, description] = steps[index];
  const issue = invalidStep === step ? answerError(step, value) : null;
  const blocked = disabled || pending;

  const go = (next: SetupStep) => {
    focusOnStepChange.current = true;
    onStep(next);
  };
  const primary = () => {
    const panel = question.current;
    return (
      panel?.querySelector<HTMLElement>("[data-setup-primary]:checked") ??
      panel?.querySelector<HTMLElement>("[data-setup-primary]")
    );
  };
  useLayoutEffect(() => {
    if (!focusOnStepChange.current) return;
    focusOnStepChange.current = false;
    primary()?.focus();
  }, [step]);

  const advance = () => {
    if (blocked) return;
    if (answerError(step, value)) {
      setInvalidStep(step);
      primary()?.focus();
      return;
    }
    setInvalidStep(undefined);
    if (step !== "review") {
      go(steps[index + 1][0]);
      return;
    }
    const incomplete = steps.find(([name]) => answerError(name, value));
    if (incomplete) {
      setInvalidStep(incomplete[0]);
      go(incomplete[0]);
      return;
    }
    onSave();
  };

  const review = [
    ["Move speed", `${value.speed} studs/s`],
    ["Bee count", value.beeCount],
    ["Hive slot", `Hive ${value.hiveSlot}`],
    [
      "Travel",
      value.automatic
        ? `Automatic · ${value.moveMethod === "cannon" ? "Cannon" : "Walk"}`
        : "Recorded / manual",
    ],
    ["Sprinkler", value.sprinkler ? `Hotbar slot ${value.sprinkler}` : "None"],
  ];

  return (
    <section
      aria-label="Account game setup"
      className="overflow-hidden rounded-[var(--content-radius)] border border-[var(--color-border-strong)] bg-[var(--color-surface)]"
    >
      <form
        noValidate
        className="@container mx-auto max-w-[44rem] space-y-4 px-4 py-4 sm:px-6 sm:py-5 [@media(max-height:720px)]:space-y-3 [@media(max-height:720px)]:py-3"
        onSubmit={(event) => {
          event.preventDefault();
          advance();
        }}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 className="text-sm font-semibold">Set up this account</h3>
          <p className="text-xs tabular-nums text-[var(--color-text-muted)]">
            Step {index + 1} of {steps.length}
          </p>
        </div>
        <div aria-hidden="true" className="grid grid-cols-6 gap-1.5">
          {steps.map(([name], position) => (
            <span
              key={name}
              className={`h-1 rounded-full ${position <= index ? "bg-[var(--accent-color)]" : "bg-[var(--color-border-strong)]"}`}
            />
          ))}
        </div>
        <fieldset disabled={blocked} aria-labelledby={`${id}-question`}>
          <div
            key={step}
            ref={question}
            className="space-y-3 motion-safe:animate-fade-in"
          >
            <div>
              <h4
                id={`${id}-question`}
                tabIndex={step === "review" ? -1 : undefined}
                data-setup-primary={step === "review" || undefined}
                className="text-lg font-semibold leading-snug tracking-tight sm:text-xl"
              >
                {title}
              </h4>
              <p className="mt-1 text-xs leading-relaxed text-[var(--color-text-secondary)] sm:text-sm">
                {description}
              </p>
            </div>
            {step === "travel" ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    [
                      true,
                      "Automatic",
                      "Use Sentra’s built-in hive and field routes.",
                      MapPinned,
                    ],
                    [
                      false,
                      "Recorded / manual",
                      "Use your recordings or start in the field.",
                      Route,
                    ],
                  ] as const
                ).map(([automatic, label, help, Icon]) => (
                  <label
                    key={label}
                    className="flex cursor-pointer items-start gap-2.5 rounded-[var(--control-radius)] border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-3 hover:bg-[var(--color-surface-hover)] has-checked:border-[var(--accent-color)] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-[var(--accent-color)]"
                  >
                    <input
                      data-setup-primary
                      type="radio"
                      name={`${id}-travel`}
                      aria-label={label}
                      className="mt-0.5 size-4 shrink-0 accent-[var(--accent-color)]"
                      checked={value.automatic === automatic}
                      onChange={() => onTravel(automatic)}
                    />
                    <span>
                      <span className="flex items-center gap-1.5 text-sm font-medium">
                        <Icon size={14} aria-hidden="true" />
                        {label}
                      </span>
                      <span className="mt-0.5 block text-xs text-[var(--color-text-muted)]">
                        {help}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            ) : step === "review" ? (
              <>
                <dl className="grid gap-x-4 gap-y-2 rounded-[var(--control-radius)] bg-[var(--color-surface-muted)] p-3 @min-[24rem]:grid-cols-2 @min-[38rem]:grid-cols-3">
                  {review.map(([label, content]) => (
                    <div
                      key={label}
                      className="flex min-w-0 justify-between gap-2 text-xs"
                    >
                      <dt className="text-[var(--color-text-muted)]">
                        {label}
                      </dt>
                      <dd className="font-medium tabular-nums">{content}</dd>
                    </div>
                  ))}
                </dl>
                <details className="rounded-[var(--control-radius)] border border-[var(--color-border)] px-3">
                  <summary className="cursor-pointer py-2 text-xs font-medium text-[var(--color-text-secondary)]">
                    Optional settings
                  </summary>
                  <div className="grid items-end gap-2 pb-3 sm:grid-cols-2">
                    {advanced}
                  </div>
                </details>
              </>
            ) : (
              <div className="max-w-xs">{controls[step]}</div>
            )}
            {issue && (
              <p role="alert" className="text-xs text-[var(--color-error)]">
                {issue}
              </p>
            )}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-[var(--color-border)] pt-3 [@media(max-height:720px)]:pt-2">
          <p className="text-xs text-[var(--color-text-muted)]">
            Setup required before Start.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {dirty && index === 0 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={blocked}
                onClick={() => {
                  setInvalidStep(undefined);
                  onDiscard();
                }}
              >
                Discard changes
              </Button>
            )}
            {index > 0 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={blocked}
                onClick={() => {
                  setInvalidStep(undefined);
                  go(steps[index - 1][0]);
                }}
              >
                <ArrowLeft size={14} className="mr-1.5" aria-hidden="true" />{" "}
                Back
              </Button>
            )}
            <Button
              type="submit"
              size="sm"
              disabled={blocked}
              aria-label={step === "review" ? "Save game settings" : undefined}
            >
              {step === "review" ? (
                pending ? (
                  "Saving…"
                ) : (
                  "Save game settings"
                )
              ) : (
                <>
                  Continue{" "}
                  <ArrowRight size={14} className="ml-1.5" aria-hidden="true" />
                </>
              )}
            </Button>
          </div>
        </div>
      </form>
    </section>
  );
}
