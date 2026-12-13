function mountSentraBrowserToolbar(accountBrowser) {
  if (window.self !== window.top || window.location.protocol !== "https:")
    return;
  const allowedHost = (host) =>
    host === "roblox.com" || host.endsWith(".roblox.com");
  if (!allowedHost(window.location.hostname)) return;
  const mount = () => {
    const page = document;
    const mountKey = Symbol.for("sentra.browser-toolbar");
    const mounted = document[mountKey];
    if (mounted) {
      if (!mounted.isConnected) document.documentElement.appendChild(mounted);
      return;
    }
    if (document.getElementById("sentra-browser-toolbar")) return;
    const host = document.createElement("sentra-browser-toolbar");
    host.id = "sentra-browser-toolbar";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host{all:initial;position:fixed;inset:0 0 auto;z-index:2147483647;display:block;color-scheme:dark}
        :host([data-compact]){left:auto;right:8px;top:4px}
        [hidden]{display:none!important}
        *{box-sizing:border-box}
        .bar{height:40px;display:flex;align-items:center;gap:8px;padding:6px;background:#0b0b0b;color:#ddd;font:12px Inter,Arial,Helvetica,sans-serif;border-bottom:1px solid #333}
        button{height:28px;min-width:30px;background:#1a1a1a;border:1px solid #333;color:#ddd;padding:3px 9px;border-radius:8px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;font:600 13px Arial;flex-shrink:0}
        button:hover{background:#252525}
        button:disabled{opacity:.45;cursor:default}
        button:focus-visible{outline:2px solid #4b8cff;outline-offset:1px}
        input{min-width:0;flex:1;height:28px;padding:4px 10px;border-radius:10px;border:1px solid #2b2b2b;background:#0f0f0f;color:#fff;font:12px Inter,Arial,Helvetica,sans-serif;outline:none}
        input:focus{border-color:#4b8cff}
        input:invalid{border-color:#f87171}
        .find{height:36px;display:flex;align-items:center;gap:6px;padding:4px 6px;background:#151515;border-bottom:1px solid #333;color:#ddd;font:12px Arial}
        .find input{flex:1}
        .find-status{font:11px Arial;white-space:nowrap}
        #expand{box-shadow:0 2px 8px #0006;font:12px Arial}
        @media(max-width:420px){.bar{gap:4px}button{padding:3px 6px}.home{display:none}}
      </style>
      <form class="bar" aria-label="Sentra browser navigation">
        <button type="button" id="back" aria-label="Back" title="Back">◀</button>
        <button type="button" id="forward" aria-label="Forward" title="Forward">▶</button>
        <button type="button" id="reload" aria-label="Reload" title="Reload">⟳</button>
        <button type="button" id="home" class="home" aria-label="Roblox home" title="Roblox home">⌂</button>
        <input id="url" aria-label="Roblox address" placeholder="https://www.roblox.com" maxlength="16384" spellcheck="false" autocomplete="off" />
        <button type="submit" id="go">Go</button>
        <button type="button" id="play" title="Open this experience in Roblox using this window's account" hidden>Play in Roblox</button>
        <button type="button" id="find" aria-label="Find in page" title="Find in page (Ctrl/Cmd+F)">⌕</button>
        <button type="button" id="compact" aria-label="Hide navigation" title="Hide navigation; Ctrl/Cmd+L brings it back">⌃</button>
      </form>
      <div class="find" id="find-panel" role="search" aria-label="Find in page" hidden>
        <input id="find-query" type="search" aria-label="Find text" maxlength="200" placeholder="Find in page" autocomplete="off" />
        <span id="find-status" class="find-status" role="status" aria-live="polite"></span>
        <button type="button" id="find-previous" aria-label="Previous match" title="Previous match (Shift+Enter)">↑</button>
        <button type="button" id="find-next" aria-label="Next match" title="Next match (Enter)">↓</button>
        <button type="button" id="find-close" aria-label="Close find" title="Close find (Escape)">×</button>
      </div>
      <button type="button" id="expand" aria-label="Show navigation" title="Show navigation (Ctrl/Cmd+L)" hidden>Sentra ▾</button>`;
    const address = shadow.getElementById("url");
    const go = shadow.getElementById("go");
    const play = shadow.getElementById("play");
    const query = shadow.getElementById("find-query");
    const findPanel = shadow.getElementById("find-panel");
    const findStatus = shadow.getElementById("find-status");
    const root = document.documentElement;
    const originalPadding = {
      value: root.style.getPropertyValue("padding-top"),
      priority: root.style.getPropertyPriority("padding-top"),
      pixels: parseFloat(window.getComputedStyle(root).paddingTop) || 0,
    };
    const headerStyles = new WeakMap();
    let currentHeader = null;
    let compact = false;
    let findOpen = false;
    const restore = (element, property, original) => {
      if (original.value)
        element.style.setProperty(property, original.value, original.priority);
      else element.style.removeProperty(property);
    };
    const shiftHeader = () => {
      const header = document.getElementById("header");
      if (currentHeader && currentHeader !== header)
        restore(currentHeader, "top", headerStyles.get(currentHeader));
      currentHeader = header;
      if (!header) return;
      if (!headerStyles.has(header))
        headerStyles.set(header, {
          value: header.style.getPropertyValue("top"),
          priority: header.style.getPropertyPriority("top"),
          pixels: parseFloat(window.getComputedStyle(header).top) || 0,
        });
      const original = headerStyles.get(header);
      if (compact) restore(header, "top", original);
      else
        header.style.setProperty(
          "top",
          `${original.pixels + 40 + (findOpen ? 36 : 0)}px`,
          "important",
        );
    };
    const layout = () => {
      host.toggleAttribute("data-compact", compact);
      shadow.querySelector("form").hidden = compact;
      shadow.getElementById("expand").hidden = !compact;
      findPanel.hidden = compact || !findOpen;
      if (compact) restore(root, "padding-top", originalPadding);
      else
        root.style.setProperty(
          "padding-top",
          `${originalPadding.pixels + 40 + (findOpen ? 36 : 0)}px`,
          "important",
        );
      shiftHeader();
    };
    const isPublicExperience = () => {
      const { hostname, search, hash, pathname } = window.location;
      if (
        !accountBrowser ||
        search ||
        hash ||
        ![
          "www.roblox.com",
          "roblox.com",
          "web.roblox.com",
          "m.roblox.com",
        ].includes(hostname)
      )
        return false;
      const place =
        /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/games\/([1-9]\d*)(?:\/[^/]+)?\/?$/i.exec(
          pathname,
        )?.[1];
      return Number.isSafeInteger(Number(place));
    };
    const updateAddress = () => {
      play.hidden = !isPublicExperience();
      if (shadow.activeElement !== address && shadow.activeElement !== go) {
        address.value = window.location.href;
        address.setCustomValidity("");
      }
    };
    shadow
      .getElementById("back")
      .addEventListener("click", () => window.history.back());
    shadow
      .getElementById("forward")
      .addEventListener("click", () => window.history.forward());
    shadow
      .getElementById("reload")
      .addEventListener("click", () => window.location.reload());
    shadow
      .getElementById("home")
      .addEventListener("click", () =>
        window.location.assign("https://www.roblox.com/home"),
      );
    shadow.querySelector("form").addEventListener("submit", (event) => {
      event.preventDefault();
      const value = address.value.trim();
      try {
        const target = new URL(
          value.startsWith("/")
            ? value
            : /^[a-z][a-z\d+.-]*:/i.test(value)
              ? value
              : `https://${value}`,
          window.location.href,
        );
        if (
          target.protocol !== "https:" ||
          !allowedHost(target.hostname) ||
          target.username ||
          target.password ||
          (target.port && target.port !== "443")
        ) {
          throw new Error("Only secure Roblox addresses are allowed");
        }
        address.setCustomValidity("");
        window.location.assign(target.href);
      } catch {
        address.setCustomValidity(
          "Enter an HTTPS Roblox address, such as https://www.roblox.com/home",
        );
        address.reportValidity();
      }
    });
    address.addEventListener("input", () => address.setCustomValidity(""));
    // Keep the draft when the user moves from the address field to Go.
    go.addEventListener("mousedown", (event) => event.preventDefault());
    address.addEventListener("blur", (event) => {
      if (event.relatedTarget !== go) updateAddress();
    });
    go.addEventListener("blur", (event) => {
      if (event.relatedTarget !== address) updateAddress();
    });
    play.addEventListener("click", (event) => {
      if (event.isTrusted && isPublicExperience()) {
        // Native policy cancels this signal and derives the place from the
        // current tab. No account data or player URI is sent from this script.
        window.location.assign("https://www.roblox.com/_sentra/play-current");
      }
    });
    address.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        address.setCustomValidity("");
        address.value = window.location.href;
        address.blur();
      }
    });
    const expand = () => {
      compact = false;
      layout();
      updateAddress();
      address.focus();
      address.select();
    };
    shadow.getElementById("compact").addEventListener("click", () => {
      compact = true;
      findOpen = false;
      layout();
      shadow.getElementById("expand").focus();
    });
    shadow.getElementById("expand").addEventListener("click", expand);
    const canFind = typeof window.find === "function";
    shadow.getElementById("find").disabled = !canFind;
    if (!canFind)
      shadow.getElementById("find").title =
        "Find is unavailable in this browser";
    const openFind = () => {
      compact = false;
      findOpen = true;
      layout();
      query.focus();
      query.select();
    };
    const closeFind = () => {
      findOpen = false;
      layout();
      shadow.getElementById("find").focus();
    };
    const find = (backwards) => {
      if (!canFind || !query.value) {
        findStatus.textContent = "";
        return;
      }
      try {
        const found = window.find(
          query.value.slice(0, 200),
          false,
          backwards,
          true,
        );
        findStatus.textContent = found ? "" : "No match";
      } catch {
        findStatus.textContent = "Search unavailable";
      }
    };
    shadow.getElementById("find").addEventListener("click", openFind);
    shadow.getElementById("find-close").addEventListener("click", closeFind);
    shadow
      .getElementById("find-previous")
      .addEventListener("click", () => find(true));
    shadow
      .getElementById("find-next")
      .addEventListener("click", () => find(false));
    query.addEventListener("input", () => {
      findStatus.textContent = "";
    });
    query.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        find(event.shiftKey);
      } else if (event.key === "Escape") {
        event.preventDefault();
        closeFind();
      }
    });
    document.addEventListener("keydown", (event) => {
      if (
        event.isComposing ||
        event.altKey ||
        !(event.metaKey || event.ctrlKey)
      )
        return;
      if (event.key.toLowerCase() === "l") {
        event.preventDefault();
        expand();
      } else if (event.key.toLowerCase() === "f" && canFind) {
        event.preventDefault();
        openFind();
      }
    });
    for (const name of ["pushState", "replaceState"]) {
      const original = window.history[name];
      try {
        window.history[name] = function (...args) {
          const result = Reflect.apply(original, this, args);
          updateAddress();
          return result;
        };
      } catch {
        /* A site can make its history methods read-only. */
      }
    }
    window.addEventListener("popstate", updateAddress);
    window.addEventListener("hashchange", updateAddress);
    window.addEventListener("pageshow", updateAddress);
    root.appendChild(host);
    document[mountKey] = host;
    layout();
    updateAddress();
    const observer = new MutationObserver(() => {
      if (window.document !== page || page.documentElement !== root) {
        observer.disconnect();
        return;
      }
      if (!host.isConnected) root.appendChild(host);
      if (page.getElementById("header") !== currentHeader) shiftHeader();
    });
    observer.observe(root, { childList: true, subtree: true });
  };
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", mount, { once: true });
  else mount();
}
