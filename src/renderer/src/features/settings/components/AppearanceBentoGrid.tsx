import { api } from "@renderer/api";
import { Button } from "@renderer/components/UI/buttons/Button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/UI/dialogs/Dialog";
import {
  ColorPicker,
  ColorPickerEyeDropper,
  ColorPickerFormat,
  ColorPickerHue,
  ColorPickerOutput,
  ColorPickerSelection,
} from "@renderer/components/UI/inputs/ColorPicker";
import { useFullscreen } from "@renderer/features/fullscreen/FullscreenProvider";
import { useSettingsManager } from "@renderer/hooks/queries";
import { cn } from "@renderer/lib/utils";
import { useNavLayout, useSetNavLayout } from "@renderer/stores/useUIStore";
import {
  MotionSpeed,
  UIDensity,
  useMotionSpeed,
  useSetMotionSpeed,
  useSetUIDensity,
  useUIDensity,
} from "@renderer/stores/useViewPreferencesStore";
import { TintPreference } from "@renderer/types";
import {
  applyFont,
  CustomFont,
  getGoogleFontUrl,
  isValidGoogleFontFamily,
  loadFont,
  unloadFont,
} from "@renderer/utils/fontUtils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Color from "color";
import { motion } from "framer-motion";
import {
  Check,
  LayoutTemplate,
  Maximize2,
  PaintBucket,
  PanelLeft,
  Pipette,
  Sliders,
  Snowflake,
  Sparkles,
  Type,
  X,
} from "lucide-react";
import React, { useEffect, useState } from "react";
import { BentoCard, BentoToggle, SectionHeading } from "./SharedComponents";
const TINTS: {
  id: TintPreference;
  label: string;
  color: string;
  gradient: string;
}[] = [
  {
    id: "neutral",
    label: "Default",
    color: "#505060",
    gradient: "#303040",
  },
  {
    id: "cool",
    label: "Ocean",
    color: "#3b82f6",
    gradient: "#1d4ed8",
  },
  {
    id: "warm",
    label: "Ember",
    color: "#f97316",
    gradient: "#c2410c",
  },
  {
    id: "forest",
    label: "Forest",
    color: "#10b981",
    gradient: "#047857",
  },
  {
    id: "twilight",
    label: "Cosmic",
    color: "#a855f7",
    gradient: "#6d28d9",
  },
];
const PRESETS = [
  { value: "#e05c1a", label: "Sentra Orange" },
  { value: "#3b82f6", label: "Blue" },
  { value: "#8b5cf6", label: "Purple" },
  { value: "#10b981", label: "Emerald" },
  { value: "#ef4444", label: "Red" },
  { value: "#f59e0b", label: "Amber" },
  { value: "#ec4899", label: "Pink" },
  { value: "#06b6d4", label: "Cyan" },
];
function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: {
    id: T;
    label: string;
    icon?: React.ReactNode;
  }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex bg-[var(--color-surface-hover)] rounded-lg p-1 border border-[var(--color-border)]">
      {options.map(({ id, label, icon }) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={cn(
            "flex-1 flex items-center justify-center gap-1.5 py-2 px-2 rounded-md text-xs font-semibold transition-all duration-200",
            value === id
              ? "bg-[var(--color-surface)] text-[var(--color-text-primary)] shadow-sm border border-[var(--color-border-strong)]"
              : "text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)]",
          )}
        >
          {icon}
          {label}
        </button>
      ))}
    </div>
  );
}
export function AppearanceBentoGrid() {
  const queryClient = useQueryClient();
  const fullscreen = useFullscreen();
  const navLayout = useNavLayout();
  const setNavLayout = useSetNavLayout();
  const uiDensity = useUIDensity();
  const setUIDensity = useSetUIDensity();
  const motionSpeed = useMotionSpeed();
  const setMotionSpeed = useSetMotionSpeed();
  const { settings, updateSettings } = useSettingsManager();
  const [isColorPickerOpen, setIsColorPickerOpen] = useState(false);
  const [newFontFamily, setNewFontFamily] = useState("");
  const [fontError, setFontError] = useState<string | null>(null);
  const [isAddingFont, setIsAddingFont] = useState(false);
  const currentTint: TintPreference =
    (settings?.tint as TintPreference) || "neutral";
  const currentAccent = settings?.accentColor || "#e05c1a";
  const { data: customFonts = [] } = useQuery<CustomFont[]>({
    queryKey: ["customFonts"],
    queryFn: () => api.getCustomFonts(),
    staleTime: Infinity,
  });
  const { data: activeFont = null } = useQuery<string | null>({
    queryKey: ["activeFont"],
    queryFn: () => api.getActiveFont(),
    staleTime: Infinity,
  });
  useEffect(() => {
    customFonts.forEach((f) => loadFont(f).catch(console.error));
  }, [customFonts]);
  useEffect(() => {
    applyFont(activeFont);
  }, [activeFont]);
  const addFontMutation = useMutation({
    mutationFn: async (font: CustomFont) => {
      await loadFont(font);
      await api.addCustomFont(font);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["customFonts"] });
      setNewFontFamily("");
      setFontError(null);
    },
    onError: (e: Error) => setFontError(e.message),
  });
  const removeFontMutation = useMutation({
    mutationFn: async (family: string) => {
      unloadFont(family);
      await api.removeCustomFont(family);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["customFonts"] });
      queryClient.invalidateQueries({ queryKey: ["activeFont"] });
    },
  });
  const setActiveFontMutation = useMutation({
    mutationFn: async (family: string | null) => {
      await api.setActiveFont(family);
      applyFont(family);
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["activeFont"] }),
  });
  const handleAddFont = async () => {
    const t = newFontFamily.trim();
    if (!t) {
      setFontError("Enter a font family name");
      return;
    }
    if (!isValidGoogleFontFamily(t)) {
      setFontError("Invalid name. Letters, numbers, spaces only.");
      return;
    }
    if (customFonts.some((f) => f.family.toLowerCase() === t.toLowerCase())) {
      setFontError("Already added");
      return;
    }
    setIsAddingFont(true);
    setFontError(null);
    try {
      await addFontMutation.mutateAsync({
        family: t,
        url: getGoogleFontUrl(t),
      });
    } catch {
      setFontError("Failed to load. Check font name.");
    } finally {
      setIsAddingFont(false);
    }
  };
  const handleAccentPreset = (hex: string) =>
    updateSettings({ accentColor: hex });
  const handleAccentPickerChange = (rgba: [number, number, number, number]) => {
    try {
      updateSettings({
        accentColor: Color.rgb(rgba[0], rgba[1], rgba[2]).hex(),
      });
    } catch {}
  };
  const isPresetAccent = PRESETS.some(
    (p) => p.value.toLowerCase() === currentAccent.toLowerCase(),
  );
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
    >
      <div className="grid grid-cols-1 gap-4 @xl/settings:grid-cols-2">
        {fullscreen && (
          <>
            <SectionHeading label="Display" />
            <BentoCard
              colSpan={2}
              icon={<Maximize2 size={17} aria-hidden="true" />}
              title="Fullscreen"
              description="Use fullscreen for this session. Your current page and layout stay the same."
            >
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-disabled={fullscreen.pending || undefined}
                onClick={() => void fullscreen.setActive(!fullscreen.active)}
              >
                {fullscreen.pending
                  ? "Switching display…"
                  : fullscreen.active
                    ? "Return to windowed mode"
                    : "Enter fullscreen"}
              </Button>
              {!fullscreen.active && fullscreen.error && (
                <p role="alert" className="mt-2 text-xs text-red-500">
                  {fullscreen.error}
                </p>
              )}
            </BentoCard>
          </>
        )}
        <SectionHeading label="Theme & Colors" />

        <BentoCard
          colSpan={2}
          icon={<PaintBucket size={16} />}
          title="Surface Tint"
          description="Tint app surfaces and borders."
        >
          <div className="grid grid-cols-3 gap-2 @xl/settings:grid-cols-5">
            {TINTS.map((tint) => {
              const active = currentTint === tint.id;
              return (
                <button
                  key={tint.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => updateSettings({ tint: tint.id })}
                  className={cn(
                    "relative flex cursor-pointer flex-col items-center gap-2 rounded-lg border px-2 py-3 text-xs font-medium transition-colors",
                    active
                      ? "border-[var(--accent-color)] bg-[var(--accent-color-faint)]"
                      : "border-[var(--color-border)] bg-[var(--color-surface-hover)] hover:border-[var(--color-border-strong)]",
                  )}
                >
                  <div
                    className="size-6 rounded-full border border-white/10"
                    style={{
                      background: `linear-gradient(135deg, ${tint.color}, ${tint.gradient})`,
                    }}
                  />
                  <span
                    className={cn(
                      active
                        ? "text-[var(--color-text-primary)]"
                        : "text-[var(--color-text-muted)]",
                    )}
                  >
                    {tint.label}
                  </span>
                  {active && (
                    <div className="absolute top-2 right-2 w-4 h-4 rounded-full bg-[var(--accent-color)] flex items-center justify-center">
                      <Check
                        size={9}
                        strokeWidth={3}
                        className="text-[var(--accent-color-foreground)]"
                      />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </BentoCard>

        <BentoCard
          colSpan={2}
          icon={<Pipette size={16} />}
          title="Accent Color"
          description="Color for buttons, highlights, and selected controls."
        >
          <div className="flex items-center flex-wrap gap-2.5">
            {PRESETS.map((p) => {
              const selected =
                currentAccent.toLowerCase() === p.value.toLowerCase();
              return (
                <button
                  key={p.value}
                  type="button"
                  title={p.label}
                  aria-pressed={selected}
                  onClick={() => handleAccentPreset(p.value)}
                  className={cn(
                    "relative size-8 cursor-pointer rounded-full transition-colors",
                    selected
                      ? "ring-2 ring-[var(--color-text-primary)] ring-offset-2 ring-offset-[var(--color-surface-strong)]"
                      : "hover:ring-1 hover:ring-[var(--color-text-secondary)]",
                  )}
                  style={{ backgroundColor: p.value }}
                >
                  {selected && (
                    <Check
                      size={13}
                      strokeWidth={3}
                      className="absolute inset-0 m-auto text-white drop-shadow"
                    />
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setIsColorPickerOpen(true)}
              title="Custom color"
              className="flex size-8 items-center justify-center rounded-full border border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface-hover)] transition-colors hover:border-[var(--color-text-muted)]"
            >
              <Pipette size={13} className="text-[var(--color-text-muted)]" />
            </button>
            {!isPresetAccent && (
              <div
                className="flex size-8 items-center justify-center rounded-full ring-2 ring-[var(--color-text-primary)] ring-offset-2 ring-offset-[var(--color-surface-strong)]"
                style={{ backgroundColor: currentAccent }}
              >
                <Check
                  size={13}
                  strokeWidth={3}
                  className="text-white drop-shadow"
                />
              </div>
            )}
            <div className="ml-auto flex items-center gap-2">
              <div
                className="w-5 h-5 rounded-full border border-white/20"
                style={{ backgroundColor: currentAccent }}
              />
              <span className="text-xs uppercase text-[var(--color-text-secondary)]">
                {currentAccent}
              </span>
              <button
                onClick={() => handleAccentPreset("#e05c1a")}
                className="text-2xs text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] transition-colors underline decoration-dotted ml-1"
              >
                Reset
              </button>
            </div>
          </div>
        </BentoCard>

        <BentoCard
          colSpan={2}
          icon={<Sparkles size={16} />}
          title="Accent Gradient"
          description="Blend your accent color through the brand mark, active tabs, and the ambient background glow."
          action={
            <BentoToggle
              checked={settings?.accentGradient ?? true}
              onChange={() =>
                updateSettings({
                  accentGradient: !(settings?.accentGradient ?? true),
                })
              }
              ariaLabel="Accent Gradient"
            />
          }
        />

        <BentoCard
          colSpan={2}
          icon={<Snowflake size={16} />}
          title="Winter Snowfall"
          description="Let soft snow drift across the app. Turns off automatically when reduced motion is enabled."
          action={
            <BentoToggle
              checked={settings?.snowfall ?? false}
              onChange={() =>
                updateSettings({ snowfall: !(settings?.snowfall ?? false) })
              }
              ariaLabel="Winter Snowfall"
            />
          }
        />

        <SectionHeading label="Layout" />

        <BentoCard
          colSpan={2}
          icon={<LayoutTemplate size={16} />}
          title="Navigation Layout"
          description="Choose where the main navigation menu appears."
        >
          <div className="grid grid-cols-1 gap-3 @xl/settings:grid-cols-2">
            {[
              {
                id: "sidebar" as const,
                label: "Sidebar",
                Icon: PanelLeft,
                desc: "Classic left-side vertical navigation",
              },
              {
                id: "topbar" as const,
                label: "Top Bar",
                Icon: LayoutTemplate,
                desc: "Compact horizontal bar at the top",
              },
            ].map(({ id, label, Icon, desc }) => (
              <button
                key={id}
                type="button"
                aria-pressed={navLayout === id}
                onClick={() => setNavLayout(id)}
                className={cn(
                  "flex items-center gap-3 rounded-lg border p-3 text-left transition-colors",
                  navLayout === id
                    ? "border-[var(--accent-color)] bg-[var(--accent-color-faint)]"
                    : "border-[var(--color-border)] bg-[var(--color-surface-hover)] hover:border-[var(--color-border-strong)]",
                )}
              >
                <div
                  className={cn(
                    "p-2.5 rounded-lg shrink-0 transition-colors",
                    navLayout === id
                      ? "bg-[var(--accent-color-soft)] text-[var(--accent-color-text)]"
                      : "bg-[var(--color-surface-muted)] text-[var(--color-text-muted)] group-hover:text-[var(--color-text-primary)] group-hover:bg-[var(--color-surface-hover)]",
                  )}
                >
                  <Icon size={20} strokeWidth={1.75} />
                </div>
                <div className="flex-1">
                  <p
                    className={cn(
                      "text-sm font-bold",
                      navLayout === id
                        ? "text-[var(--color-text-primary)]"
                        : "text-[var(--color-text-secondary)]",
                    )}
                  >
                    {label}
                  </p>
                  <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
                    {desc}
                  </p>
                </div>
                {navLayout === id && (
                  <div className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent-color)]">
                    <Check
                      size={10}
                      strokeWidth={3}
                      className="text-[var(--accent-color-foreground)]"
                    />
                  </div>
                )}
              </button>
            ))}
          </div>
        </BentoCard>

        <SectionHeading label="Density & Effects" />

        <BentoCard
          icon={<Sliders size={16} />}
          title="UI Density"
          description="Control the spacing and padding throughout the interface."
        >
          <SegmentedControl<UIDensity>
            value={uiDensity}
            onChange={setUIDensity}
            options={[
              { id: "compact", label: "Compact" },
              { id: "default", label: "Default" },
              { id: "relaxed", label: "Relaxed" },
            ]}
          />
        </BentoCard>

        <BentoCard
          icon={<Sparkles size={16} />}
          title="Animation Speed"
          description="Control how fast UI transitions and animations play."
        >
          <SegmentedControl<MotionSpeed>
            value={motionSpeed}
            onChange={setMotionSpeed}
            options={[
              { id: "none", label: "Off" },
              { id: "fast", label: "Fast" },
              { id: "default", label: "Normal" },
              { id: "slow", label: "Slow" },
            ]}
          />
        </BentoCard>

        <SectionHeading label="Fonts" />

        <BentoCard
          colSpan={2}
          icon={<Type size={16} />}
          title="App Font"
          description="Use the default font or add a font from Google Fonts."
        >
          <div className="space-y-3">
            <div className="flex gap-2">
              <input
                type="text"
                aria-label="Google font family"
                value={newFontFamily}
                onChange={(e) => {
                  setNewFontFamily(e.target.value);
                  setFontError(null);
                }}
                onKeyDown={(e) => e.key === "Enter" && handleAddFont()}
                placeholder="e.g., Inter, Roboto..."
                className="min-w-0 flex-1 bg-[var(--color-surface-hover)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-xs text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--accent-color)] focus:outline-none transition-colors"
              />
              <Button
                type="button"
                size="sm"
                onClick={handleAddFont}
                disabled={isAddingFont || !newFontFamily.trim()}
              >
                {isAddingFont ? "..." : "Add"}
              </Button>
            </div>
            {fontError && <p className="text-2xs text-red-400">{fontError}</p>}
            <div className="space-y-1 max-h-[140px] overflow-y-auto styled-scrollbar -mr-1 pr-1">
              <button
                onClick={() => setActiveFontMutation.mutate(null)}
                className={cn(
                  "w-full text-left px-3 py-2 text-xs rounded-lg flex items-center justify-between transition-colors",
                  activeFont === null
                    ? "bg-[var(--accent-color-soft)] text-[var(--accent-color-text)]"
                    : "text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]",
                )}
              >
                <span>System Default</span>
                {activeFont === null && <Check size={12} />}
              </button>
              {customFonts.map((font) => (
                <div
                  key={font.family}
                  className={cn(
                    "flex items-center rounded-lg transition-colors group",
                    activeFont === font.family
                      ? "bg-[var(--accent-color-soft)]"
                      : "hover:bg-[var(--color-surface-hover)]",
                  )}
                >
                  <button
                    className={cn(
                      "flex-1 text-left px-3 py-2 text-xs flex items-center justify-between",
                      activeFont === font.family
                        ? "text-[var(--accent-color-text)]"
                        : "text-[var(--color-text-secondary)]",
                    )}
                    onClick={() => setActiveFontMutation.mutate(font.family)}
                  >
                    <span style={{ fontFamily: font.family }}>
                      {font.family}
                    </span>
                    {activeFont === font.family && <Check size={12} />}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${font.family}`}
                    onClick={() => removeFontMutation.mutate(font.family)}
                    className="mr-1 rounded-md p-2 text-[var(--color-text-muted)] transition-colors hover:text-red-400"
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </BentoCard>
      </div>

      <Dialog
        isOpen={isColorPickerOpen}
        onClose={() => setIsColorPickerOpen(false)}
      >
        <DialogContent className="max-w-md overflow-visible">
          <DialogHeader>
            <DialogTitle>Custom Accent Color</DialogTitle>
            <DialogClose />
          </DialogHeader>
          <DialogBody>
            <ColorPicker
              value={currentAccent}
              onChange={handleAccentPickerChange}
              className="w-full"
            >
              <div className="flex flex-col gap-4">
                <div className="flex gap-3 items-stretch">
                  <div className="flex-1 h-64 rounded-lg overflow-hidden border border-[var(--color-border)]">
                    <ColorPickerSelection className="h-full" />
                  </div>
                  <div className="w-8 h-64 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-1 flex items-center justify-center">
                    <ColorPickerHue
                      orientation="vertical"
                      className="h-full w-full rounded-full"
                    />
                  </div>
                </div>
                <div className="flex gap-2 items-end">
                  <ColorPickerEyeDropper />
                  <div className="flex-1">
                    <ColorPickerFormat />
                  </div>
                  <ColorPickerOutput />
                </div>
              </div>
            </ColorPicker>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </motion.div>
  );
}
