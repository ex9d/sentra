import { afterEach, expect, it } from "vitest";
import {
  applyFont,
  getGoogleFontUrl,
  isTrustedFontUrl,
  loadFont,
  unloadFont,
} from "./fontUtils";
import tauriConfig from "../../../../src-tauri/tauri.conf.json";

afterEach(() => {
  document.head
    .querySelectorAll("link[data-font-family]")
    .forEach((link) => link.remove());
  applyFont(null);
});

it("loads a saved Google font without changing the default font stack", async () => {
  const family = "Roboto Slab";
  const loaded = loadFont({ family, url: getGoogleFontUrl(family) });
  const link = document.head.querySelector<HTMLLinkElement>(
    'link[data-font-family="Roboto Slab"]',
  )!;
  expect(link.href).toBe(getGoogleFontUrl(family));
  link.dispatchEvent(new Event("load"));
  await loaded;
  applyFont(family);
  expect(
    document.documentElement.style.getPropertyValue("--font-sans"),
  ).toContain("'Roboto Slab'");
  unloadFont(family);
  expect(document.head.querySelector("link[data-font-family]")).toBeNull();
});

it("rejects untrusted stylesheet URLs and malformed family names", async () => {
  for (const url of [
    "http://fonts.googleapis.com/css2",
    "https://fonts.googleapis.com.attacker.invalid/css2",
    "https://attacker.invalid/font.css",
    "https://user:pass@fonts.googleapis.com/css2",
    "https://fonts.googleapis.com:444/css2",
    "javascript:alert(1)",
  ]) {
    expect(isTrustedFontUrl(url)).toBe(false);
    await expect(loadFont({ family: "Roboto", url })).rejects.toThrow(
      "valid Google Fonts",
    );
  }
  await expect(
    loadFont({ family: 'Roboto"]', url: getGoogleFontUrl("Roboto") }),
  ).rejects.toThrow("valid Google Fonts");
  expect(document.head.querySelector("link[data-font-family]")).toBeNull();
});

it("removes failed font loads so a later retry can succeed", async () => {
  const font = { family: "Roboto", url: getGoogleFontUrl("Roboto") };
  const loading = loadFont(font);
  const rejected = expect(loading).rejects.toThrow("Failed to load font");
  document.head
    .querySelector("link[data-font-family]")!
    .dispatchEvent(new Event("error"));
  await rejected;
  expect(document.head.querySelector("link[data-font-family]")).toBeNull();
  const retry = loadFont(font);
  document.head
    .querySelector("link[data-font-family]")!
    .dispatchEvent(new Event("load"));
  await retry;
});

it("allows only the font providers needed by the existing appearance controls", () => {
  for (const policy of [
    tauriConfig.app.security.csp,
    tauriConfig.app.security.devCsp,
  ]) {
    const directives = policy.split(";").map((directive) => directive.trim());
    expect(
      directives.find((directive) => directive.startsWith("style-src")),
    ).toContain("https://fonts.googleapis.com");
    expect(
      directives.find((directive) => directive.startsWith("font-src")),
    ).toContain("https://fonts.gstatic.com");
    expect(
      directives.find((directive) => directive.startsWith("script-src")),
    ).not.toContain("https:");
  }
});
