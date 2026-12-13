import { api } from "@renderer/api";
import React, { useEffect, useMemo, useState } from "react";
import { ThemePreference } from "../types";
import { useNativeSelector } from "../stores/nativeStore";
import { applyAccentColor } from "../utils/themeUtils";
import { applyTheme, applyTint, availableThemes, ThemeName } from "./theme";
import { CustomThemeName, ThemeContext } from "./ThemeContext";
interface ThemeProviderProps {
  initialTheme?: ThemePreference;
  children: React.ReactNode;
}
export const ThemeProvider: React.FC<ThemeProviderProps> = ({
  initialTheme = "dark",
  children,
}) => {
  const [themePreference, setThemePreference] =
    useState<ThemePreference>(initialTheme);
  const [customTheme, setCustomTheme] = useState<CustomThemeName>("default");
  const storageState = useNativeSelector(
    (state) => state.runtime.bootstrap?.storage.state,
  );
  const resolvedThemeName: ThemeName = "dark";
  const theme = useMemo(
    () => availableThemes[resolvedThemeName] ?? availableThemes.dark,
    [resolvedThemeName],
  );
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);
  useEffect(() => {
    let active = true;
    if (storageState === "ready" || storageState === "locked") {
      api
        .getSettings()
        .then((settings: any) => {
          if (!active) return;
          if (!settings?.useDynamicAccentColor)
            applyAccentColor(settings?.accentColor);
          const tint = settings?.tint ?? "neutral";
          document.documentElement.dataset.tint = tint;
          applyTint(resolvedThemeName, tint);
          if (
            settings?.customTheme &&
            [
              "default",
              "hearts",
              "aurora",
              "ocean",
              "forest",
              "sunset",
              "cosmic",
              "ember",
              "pixel",
              "breeze",
              "comet",
              "petals",
            ].includes(settings.customTheme)
          ) {
            setCustomTheme(settings.customTheme as CustomThemeName);
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [storageState]);
  const handleSetCustomTheme = (name: CustomThemeName) => {
    setCustomTheme(name);
    if (api?.setSettings) {
      api.setSettings({ customTheme: name }).catch((err: any) => {
        console.error("[ThemeProvider] Failed to save customTheme:", err);
      });
    }
    if (import.meta.env.DEV)
      console.log("[ThemeProvider] Set customTheme to:", name);
  };
  const value = useMemo(
    () => ({
      theme,
      themeName: resolvedThemeName,
      themePreference,
      setTheme: setThemePreference,
      customTheme,
      setCustomTheme: handleSetCustomTheme,
    }),
    [theme, resolvedThemeName, themePreference, customTheme],
  );
  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
};
