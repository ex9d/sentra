import { afterEach, expect, it, vi } from "vitest";
import { JSDOM, VirtualConsole } from "jsdom";
import toolbar from "../../../../src-tauri/src/assets/browser-toolbar.js?raw";
const windows: JSDOM[] = [];
const toolbarScript = (accountBrowser: boolean) =>
  `(() => {\n${toolbar}\nmountSentraBrowserToolbar(${accountBrowser});\n})();`;
function fixture(
  url = "https://www.roblox.com/home",
  configure?: (window: JSDOM["window"]) => void,
  html = "<!doctype html><html><body><header id='header'>Roblox</header></body></html>",
  virtualConsole?: VirtualConsole,
  accountBrowser = false,
) {
  const dom = new JSDOM(html, {
    url,
    runScripts: "outside-only",
    pretendToBeVisual: true,
    virtualConsole,
  });
  windows.push(dom);
  configure?.(dom.window);
  dom.window.eval(toolbarScript(accountBrowser));
  dom.window.document.dispatchEvent(new dom.window.Event("DOMContentLoaded"));
  return dom.window;
}
afterEach(() => {
  for (const dom of windows.splice(0)) dom.window.close();
});
it("injects the original compact navigation into the existing document only once", () => {
  const window = fixture();
  window.eval(toolbarScript(false));
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  const hosts = window.document.querySelectorAll("sentra-browser-toolbar");
  expect(hosts).toHaveLength(1);
  expect(
    hosts[0].shadowRoot?.querySelector("form")?.getAttribute("aria-label"),
  ).toBe("Sentra browser navigation");
  expect(window.document.documentElement.style.paddingTop).toBe("40px");
  expect(toolbar).not.toMatch(/__TAURI|invoke\(|document\.cookie|localStorage/);
});
it("offers toolbar Play only on a plain experience page in an account browser", () => {
  const virtualConsole = new VirtualConsole();
  const navigationError = vi.fn();
  virtualConsole.on("jsdomError", navigationError);
  const window = fixture(undefined, undefined, undefined, virtualConsole, true);
  const play = window.document
    .getElementById("sentra-browser-toolbar")!
    .shadowRoot!.getElementById("play") as HTMLButtonElement;
  expect(play.hidden).toBe(true);
  window.history.pushState({}, "", "/en-us/games/123/Fixture");
  expect(play.hidden).toBe(false);
  play.click();
  expect(navigationError).not.toHaveBeenCalled();
  for (const location of [
    "/games/123?privateServerLinkCode=456",
    "/games/123#private",
    "/games/9007199254740992",
    "/login",
  ]) {
    window.history.pushState({}, "", location);
    expect(play.hidden).toBe(true);
  }
  const signIn = fixture("https://www.roblox.com/games/123/Fixture");
  expect(
    signIn.document
      .getElementById("sentra-browser-toolbar")!
      .shadowRoot!.getElementById("play")!.hidden,
  ).toBe(true);
});
it("connects back and forward and follows same-document navigation", () => {
  const window = fixture();
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  const forward = vi
    .spyOn(window.history, "forward")
    .mockImplementation(() => {});
  const shadow = window.document.getElementById(
    "sentra-browser-toolbar",
  )!.shadowRoot!;
  (shadow.getElementById("back") as HTMLButtonElement).click();
  (shadow.getElementById("forward") as HTMLButtonElement).click();
  expect(back).toHaveBeenCalledOnce();
  expect(forward).toHaveBeenCalledOnce();
  window.history.pushState({}, "", "/games/123");
  expect((shadow.getElementById("url") as HTMLInputElement).value).toBe(
    "https://www.roblox.com/games/123",
  );
});
it.each([
  "https://roblox.com.evil.test",
  "http://www.roblox.com",
  "https://user:password@www.roblox.com",
  "javascript:alert(1)",
  "https://www.roblox.com:8443",
])("rejects unsafe navigation: %s", (url) => {
  const window = fixture();
  const shadow = window.document.getElementById(
    "sentra-browser-toolbar",
  )!.shadowRoot!;
  const input = shadow.getElementById("url") as HTMLInputElement;
  input.value = url;
  shadow
    .querySelector("form")!
    .dispatchEvent(new window.Event("submit", { cancelable: true }));
  expect(input.validity.customError).toBe(true);
  expect(window.location.href).toBe("https://www.roblox.com/home");
});
it("does not inject controls on an unrelated host", () => {
  expect(
    fixture("https://example.com").document.getElementById(
      "sentra-browser-toolbar",
    ),
  ).toBeNull();
});

it("updates a stale address after SPA navigation when editing finishes", () => {
  const window = fixture();
  const shadow = window.document.getElementById(
    "sentra-browser-toolbar",
  )!.shadowRoot!;
  const input = shadow.getElementById("url") as HTMLInputElement;
  input.focus();
  input.value = "Unfinished address";
  window.history.pushState({}, "", "/games/456");
  expect(input.value).toBe("Unfinished address");
  input.blur();
  expect(input.value).toBe("https://www.roblox.com/games/456");
});

it("keeps an address draft through pointer and keyboard activation of Go", () => {
  const window = fixture();
  const shadow = window.document.getElementById(
    "sentra-browser-toolbar",
  )!.shadowRoot!;
  const input = shadow.getElementById("url") as HTMLInputElement;
  const go = shadow.getElementById("go") as HTMLButtonElement;
  input.focus();
  input.value = "https://example.com";
  const press = new window.MouseEvent("mousedown", { cancelable: true });
  go.dispatchEvent(press);
  expect(press.defaultPrevented).toBe(true);
  go.focus();
  window.history.pushState({}, "", "/games/456");
  expect(input.value).toBe("https://example.com");
  go.click();
  expect(input.validity.customError).toBe(true);
  go.blur();
  expect(input.value).toBe("https://www.roblox.com/games/456");
});

it("clears invalid-address state when returning to the current page address", () => {
  const window = fixture();
  const shadow = window.document.getElementById(
    "sentra-browser-toolbar",
  )!.shadowRoot!;
  const input = shadow.getElementById("url") as HTMLInputElement;
  input.focus();
  input.value = "https://example.com";
  shadow
    .querySelector("form")!
    .dispatchEvent(new window.Event("submit", { cancelable: true }));
  expect(input.validity.customError).toBe(true);
  input.blur();
  expect(input.value).toBe("https://www.roblox.com/home");
  expect(input.validity.customError).toBe(false);
});

it("collapses navigation without losing the page's original padding or header offset", () => {
  const window = fixture(
    undefined,
    undefined,
    "<!doctype html><html style='padding-top:12px!important'><body><header id='header' style='top:5px!important'>Roblox</header></body></html>",
  );
  const root = window.document.documentElement;
  const header = window.document.getElementById("header")!;
  const shadow = window.document.getElementById(
    "sentra-browser-toolbar",
  )!.shadowRoot!;
  expect(root.style.paddingTop).toBe("52px");
  expect(header.style.top).toBe("45px");
  (shadow.getElementById("compact") as HTMLButtonElement).click();
  expect(root.style.paddingTop).toBe("12px");
  expect(root.style.getPropertyPriority("padding-top")).toBe("important");
  expect(header.style.top).toBe("5px");
  expect((shadow.getElementById("expand") as HTMLButtonElement).hidden).toBe(
    false,
  );
  window.document.dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key: "l",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  expect(root.style.paddingTop).toBe("52px");
  expect(header.style.top).toBe("45px");
  expect(shadow.activeElement?.id).toBe("url");
});

it("adjusts headers loaded after mount and restores replaced headers", async () => {
  const window = fixture(
    undefined,
    undefined,
    "<!doctype html><html><body></body></html>",
  );
  const original = window.document.createElement("header");
  original.id = "header";
  original.style.top = "3px";
  window.document.body.append(original);
  await Promise.resolve();
  expect(original.style.top).toBe("43px");
  const replacement = window.document.createElement("header");
  replacement.id = "header";
  original.replaceWith(replacement);
  await Promise.resolve();
  expect(original.style.top).toBe("3px");
  expect(replacement.style.top).toBe("40px");
});

it("recovers a removed toolbar without duplicating controls or history listeners", async () => {
  const window = fixture();
  const host = window.document.getElementById("sentra-browser-toolbar")!;
  host.remove();
  window.eval(toolbarScript(false));
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  await Promise.resolve();
  expect(
    window.document.querySelectorAll("sentra-browser-toolbar"),
  ).toHaveLength(1);
  expect(window.document.getElementById("sentra-browser-toolbar")).toBe(host);
  window.history.pushState({}, "", "/users/123/profile");
  expect(
    (host.shadowRoot!.getElementById("url") as HTMLInputElement).value,
  ).toBe("https://www.roblox.com/users/123/profile");
});

it("drops pending toolbar mutations when the document closes", async () => {
  const virtualConsole = new VirtualConsole();
  const errors = vi.fn();
  virtualConsole.on("jsdomError", errors);
  const window = fixture(undefined, undefined, undefined, virtualConsole);
  window.document.getElementById("sentra-browser-toolbar")!.remove();
  windows.pop()!.window.close();
  await Promise.resolve();
  expect(errors).not.toHaveBeenCalled();
});

it("finds next and previous matches with the browser primitive and closes without leaving a layout gap", () => {
  const find = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  const window = fixture(undefined, (window) => {
    window.find = find;
  });
  const shadow = window.document.getElementById(
    "sentra-browser-toolbar",
  )!.shadowRoot!;
  const query = shadow.getElementById("find-query") as HTMLInputElement;
  window.document.dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key: "f",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  expect(shadow.activeElement).toBe(query);
  expect(window.document.documentElement.style.paddingTop).toBe("76px");
  query.value = "Roblox";
  query.dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    }),
  );
  expect(find).toHaveBeenLastCalledWith("Roblox", false, false, true);
  expect(shadow.getElementById("find-status")!.textContent).toBe("No match");
  query.dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key: "Enter",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  expect(find).toHaveBeenLastCalledWith("Roblox", false, true, true);
  expect(shadow.getElementById("find-status")!.textContent).toBe("");
  query.dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
  expect((shadow.getElementById("find-panel") as HTMLDivElement).hidden).toBe(
    true,
  );
  expect(window.document.documentElement.style.paddingTop).toBe("40px");
});

it("leaves the native find shortcut alone when the page find primitive is unavailable", () => {
  const window = fixture();
  const shadow = window.document.getElementById(
    "sentra-browser-toolbar",
  )!.shadowRoot!;
  expect((shadow.getElementById("find") as HTMLButtonElement).disabled).toBe(
    true,
  );
  const event = new window.KeyboardEvent("keydown", {
    key: "f",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  window.document.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
});
