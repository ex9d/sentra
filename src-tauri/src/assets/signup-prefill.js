function isSignupPage() {
  return (
    location.origin === "https://www.roblox.com" &&
    /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:createaccount|signup)?\/?$/i.test(
      location.pathname,
    )
  );
}
if (window.top !== window || !isSignupPage()) return;

const actionDelay = 400;
const validationDelay = 1000;
const detailsSelector = '[data-testid="signup-form-v2"]';
const passwordSelector = '[data-testid="add-auth-method-page"]';
const legacySubmitSelector =
  'button#signup-button, button[name="signupSubmit" i]';
const signupFormSelector =
  'form[id*="signup" i], form[data-testid*="signup" i], form[action*="/signup" i]';
const usernameSelector =
  'input#signup-username, input[name="signupUsername" i]';
const passwordFieldSelector =
  'input#signup-v2-password, input#signup-password, input[name="signupPassword" i]';
const newPasswordSelector = 'input[autocomplete~="new-password" i]';
const submitSelector = 'button[type="submit"], input[type="submit"]';
const birthdayTriggerSelector = 'button[role="combobox"][aria-controls]';
const submitted = new Set();
const filled = new WeakSet();
const edited = new Set();
const credentials = new Map();
let stageRoot;
let stageName;
let readyButton;
let readySince = 0;
let nextAction = 0;
let passwordEdited = false;
let birthdayMenu;

function signal(state) {
  if (!prefill.trackPassword || !document.body) return;
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.src = `https://www.roblox.com/_sentra/signup/${state}`;
  document.body.append(frame);
}
function markCredentialEdited() {
  if (passwordEdited) return;
  passwordEdited = true;
  signal("edited");
}
function checkEdits() {
  for (const [field, value] of credentials) {
    if (!field.isConnected) credentials.delete(field);
    else if (field.value !== value) markCredentialEdited();
  }
}

const months = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
function matches(value, expected, month = false) {
  return (
    value &&
    (value === expected ||
      Number(value) === Number(expected) ||
      (month &&
        value.toLowerCase().slice(0, 3) === months[Number(expected) - 1]))
  );
}
function birthdayOption(element, value, key) {
  return [...element.options].find(
    (option) =>
      !option.matches(":disabled") &&
      matches(option.value, value, key === "month"),
  );
}
function fill({ element, key, value, trigger }) {
  if (
    !element ||
    element.matches(':disabled, [aria-disabled="true"], [readonly]') ||
    filled.has(element) ||
    edited.has(key)
  )
    return false;

  let newValue = value;
  const select = element instanceof HTMLSelectElement;
  if (
    element.value &&
    !trigger?.hasAttribute("data-placeholder") &&
    (!select || !element.selectedOptions[0]?.disabled)
  )
    return false;
  if (select) {
    newValue = birthdayOption(element, value, key)?.value;
    if (!newValue) return false;
  }
  const prototype = select
    ? HTMLSelectElement.prototype
    : HTMLInputElement.prototype;
  filled.add(element);
  if (key === "username" || key === "password") credentials.set(element, value);
  Object.getOwnPropertyDescriptor(prototype, "value").set.call(
    element,
    newValue,
  );
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function visible(element) {
  if (
    !element?.isConnected ||
    element.closest('[hidden], [aria-hidden="true"], [inert]')
  )
    return false;
  for (let current = element; current; current = current.parentElement) {
    const style = getComputedStyle(current);
    if (
      style.display === "none" ||
      ["hidden", "collapse"].includes(style.visibility)
    )
      return false;
  }
  return true;
}
function unique(root, selector, isVisible = visible) {
  const elements = [...root.querySelectorAll(selector)].filter(isVisible);
  return elements.length === 1 ? elements[0] : null;
}

function birthdayFields(root) {
  const wholeDate = unique(
    root,
    'input[type="date"][autocomplete~="bday" i], input[type="date"][name*="birth" i], input[type="date"][id*="birth" i]',
  );
  if (wholeDate)
    return [{ element: wholeDate, key: "birthday", value: prefill.birthDate }];

  const group = root.querySelector(
    '[aria-labelledby~="signup-v2-birthday-label"]',
  );
  const parts = prefill.birthDate.split("-");
  return ["year", "month", "day"].map((key, index) => {
    const label = key[0].toUpperCase() + key.slice(1);
    const wrapper = `[data-testid="birthday-${key}"], #${label}Dropdown`;
    const labeled =
      group && unique(group, `[role="combobox"][aria-label="${key}" i]`);
    const trigger =
      unique(
        root,
        `[data-testid="birthday-${key}"] ${birthdayTriggerSelector}, #${label}Dropdown ${birthdayTriggerSelector}`,
      ) ?? (labeled?.matches?.(birthdayTriggerSelector) ? labeled : null);
    const element =
      unique(
        root,
        `select#${label}Dropdown, select[autocomplete~="bday-${key}" i], select[name="birthday${label}" i]`,
      ) ??
      unique(
        root,
        `[data-testid="birthday-${key}"] select, #${label}Dropdown select`,
        (select) => visible(select.closest(wrapper)),
      ) ??
      labeled?.parentElement.querySelector("select");
    return { element, trigger, key, value: parts[index] };
  });
}

function menuList(trigger) {
  const list = document.getElementById(trigger.getAttribute("aria-controls"));
  return list?.getAttribute("role") === "listbox" ? list : null;
}
function pressKey(element, key) {
  element.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
}
function birthdayLabel(element) {
  const label = element.getAttribute("aria-labelledby");
  return (
    (label && document.getElementById(label)?.textContent) ||
    element.textContent
  ).trim();
}
function matchesBirthdayLabel(label, { key, value }) {
  if (matches(label, value, key === "month")) return true;
  if (key !== "month") return false;
  const date = new Date(Date.UTC(2000, Number(value) - 1, 1));
  const locale = document.documentElement.lang || undefined;
  const normalize = (text) =>
    text.toLowerCase().normalize("NFC").replace(/\.$/, "");
  try {
    return ["long", "short"].some(
      (month) =>
        normalize(
          new Intl.DateTimeFormat(locale, { month, timeZone: "UTC" }).format(
            date,
          ),
        ) === normalize(label),
    );
  } catch {
    return false;
  }
}
function fillBirthday(field, now) {
  const { element, trigger, key, value } = field;
  if (!trigger) return fill(field);
  if (
    !trigger.hasAttribute("data-placeholder") ||
    trigger.matches(':disabled, [aria-disabled="true"]') ||
    edited.has(key)
  )
    return false;
  if (filled.has(trigger)) return fill(field);
  const label =
    element && birthdayOption(element, value, key)?.textContent.trim();

  // Use the visible dropdown so Roblox's normal open/close and validation run.
  filled.add(trigger);
  birthdayMenu = {
    trigger,
    key,
    value,
    label,
    expires: now + 2400,
    clickedTrigger: false,
    selected: false,
  };
  pressKey(trigger, "ArrowDown");
  return true;
}
function advanceBirthdayMenu(now) {
  const { trigger, label, expires, selected, clickedTrigger } = birthdayMenu;
  if (!trigger.isConnected) {
    birthdayMenu = null;
    return false;
  }
  if (trigger.getAttribute("aria-expanded") !== "true") {
    if (
      !selected &&
      !clickedTrigger &&
      trigger.hasAttribute("data-placeholder") &&
      visible(trigger)
    ) {
      birthdayMenu.clickedTrigger = true;
      trigger.click();
      return true;
    }
    birthdayMenu = null;
    return false;
  }
  const list = menuList(trigger);
  if (now >= expires) {
    birthdayMenu = null;
    const focus = document.activeElement;
    pressKey(list?.contains(focus) ? focus : (list ?? trigger), "Escape");
    return true;
  }
  if (!list || selected) return false;
  const options = [
    ...list.querySelectorAll('[role="option"]:not([aria-disabled="true"])'),
  ].filter(
    (option) =>
      visible(option) &&
      (label
        ? birthdayLabel(option) === label
        : matchesBirthdayLabel(birthdayLabel(option), birthdayMenu)),
  );
  if (options.length !== 1) return false;
  birthdayMenu.selected = true;
  pressKey(options[0], "Enter");
  return true;
}
function onBirthdayInteraction(event) {
  if (!event.isTrusted || !isSignupPage() || !(event.target instanceof Element))
    return;
  if (birthdayMenu) {
    edited.add(birthdayMenu.key);
    birthdayMenu = null;
  }
  const trigger = event.target.closest(birthdayTriggerSelector);
  if (!trigger) return;
  const field = findStage()?.birthday.find(
    (entry) => entry.trigger === trigger,
  );
  if (field) edited.add(field.key);
}
function birthdayReady({ element, trigger, key, value }) {
  if (trigger?.hasAttribute("data-placeholder")) return false;
  if (!element) {
    return Boolean(
      trigger &&
      (!prefill.birthDate ||
        matchesBirthdayLabel(birthdayLabel(trigger), { key, value })),
    );
  }
  if (!element.value) return false;
  if (prefill.birthDate) return matches(element.value, value, key === "month");
  return element instanceof HTMLSelectElement
    ? !element.selectedOptions[0]?.disabled
    : element.validity.valid;
}

function fieldsFor(root, semantic = true) {
  const username =
    unique(root, usernameSelector) ??
    (semantic
      ? unique(
          root,
          'input[autocomplete~="username" i], input[name="username" i]',
        )
      : null);
  const password =
    unique(root, passwordFieldSelector) ??
    (semantic ? unique(root, newPasswordSelector) : null);
  return {
    username,
    password,
    birthday: birthdayFields(root),
  };
}

function findStage() {
  const passwordForm = unique(document, passwordSelector);
  const detailsForm = unique(document, detailsSelector);
  if (detailsForm && (!passwordForm || !submitted.has("details"))) {
    return {
      root: detailsForm,
      name: detailsForm.querySelector(
        `${passwordFieldSelector}, ${newPasswordSelector}`,
      )
        ? "combined"
        : "details",
      button: unique(detailsForm, submitSelector),
      ...fieldsFor(detailsForm),
    };
  }
  if (passwordForm) {
    return {
      root: passwordForm,
      name: "password",
      button: unique(passwordForm, submitSelector),
      ...fieldsFor(passwordForm),
    };
  }
  const legacyForm = unique(document, "#signup");
  const legacyButton = unique(legacyForm ?? document, legacySubmitSelector);
  if (legacyForm || legacyButton) {
    const root = legacyForm ?? legacyButton.form ?? document;
    return {
      root,
      name: "combined",
      button: legacyButton,
      ...fieldsFor(root, Boolean(legacyForm || legacyButton.form)),
    };
  }

  // Use recognizable fields inside a single form when Roblox changes its IDs.
  // Keep the form's controls manual until its submit action is known.
  const candidates = [];
  for (const root of document.forms) {
    if (!visible(root)) continue;
    const fields = fieldsFor(root);
    if (
      fields.username &&
      fields.birthday.every(({ element, trigger }) => element || trigger)
    ) {
      candidates.push({
        root,
        name: fields.password ? "combined" : "details",
        ...fields,
      });
    } else if (
      fields.password?.matches(newPasswordSelector) &&
      (root.matches(signupFormSelector) || submitted.has("details"))
    ) {
      candidates.push({ root, name: "password", ...fields });
    }
  }
  return candidates.length === 1 ? candidates[0] : null;
}

function fieldsForStage({ username, password, birthday }) {
  return [
    ...(prefill.birthDate ? birthday : []),
    { element: username, key: "username", value: prefill.username },
    { element: password, key: "password", value: prefill.password },
  ];
}
function onInput(event) {
  if (!isSignupPage()) return;
  checkEdits();
  if (!event.isTrusted) return;
  const stage = findStage();
  const field =
    stage &&
    fieldsForStage(stage).find(({ element }) => element === event.target);
  if (!field) return;
  edited.add(field.key);
  if (
    (field.key === "username" || field.key === "password") &&
    field.element.value !== field.value
  )
    markCredentialEdited();
}

function recordSubmit(stage) {
  checkEdits();
  submitted.add(stage.name);
  if (
    stage.name !== "details" &&
    !passwordEdited &&
    stage.password?.value === prefill.password &&
    (!stage.username || stage.username.value === prefill.username)
  )
    signal("submitted");
}
function onSubmit(event) {
  if (!isSignupPage()) return;
  const stage = findStage();
  if (stage?.root === event.target) recordSubmit(stage);
}
function onClick(event) {
  if (!isSignupPage() || !(event.target instanceof Element)) return;
  const button = event.target.closest(legacySubmitSelector);
  if (!button) return;
  const stage = findStage();
  if (stage?.button === button) recordSubmit(stage);
}

function update() {
  if (!isSignupPage()) {
    stop();
    return;
  }
  checkEdits();
  const now = Date.now();
  // Opening a portal can temporarily hide the form from accessibility APIs.
  if (birthdayMenu) {
    if (now < nextAction) return;
    if (advanceBirthdayMenu(now)) {
      nextAction = now + actionDelay;
      return;
    }
    if (birthdayMenu) return;
  }
  const stage = findStage();
  if (stage?.root !== stageRoot || stage?.name !== stageName) {
    stageRoot = stage?.root;
    stageName = stage?.name;
    nextAction = now + actionDelay;
    readySince = 0;
    readyButton = null;
  }
  if (!stage || submitted.has(stage.name) || now < nextAction) return;
  const { root, button, name, username, password, birthday } = stage;
  const stageControl = button ?? username ?? password ?? root;
  if (
    root.matches?.('[aria-busy="true"]') ||
    root.querySelector('[role="combobox"][aria-expanded="true"]') ||
    [
      ...document.querySelectorAll(
        'dialog[open], [role="dialog"][aria-modal="true"]',
      ),
    ].some((dialog) => visible(dialog) && !dialog.contains(stageControl))
  ) {
    readySince = 0;
    return;
  }
  for (const field of fieldsForStage(stage)) {
    const credential = field.key === "username" || field.key === "password";
    if (credential ? fill(field) : fillBirthday(field, now)) {
      nextAction = now + actionDelay;
      readySince = 0;
      return;
    }
  }

  const ready =
    (name === "details"
      ? !edited.has("username")
      : prefill.birthDate && !edited.size) &&
    button &&
    !button.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]') &&
    (name === "password" ||
      (username?.value === prefill.username &&
        username.getAttribute("aria-invalid") !== "true" &&
        birthday.every(birthdayReady))) &&
    (name === "details" ||
      (password?.value === prefill.password &&
        password.getAttribute("aria-invalid") !== "true"));
  if (!ready || button !== readyButton) {
    readySince = 0;
    readyButton = button;
  }
  if (!ready) return;
  if (!readySince) readySince = now;
  if (now - readySince < validationDelay) return;

  // Record before clicking so a validation error or challenge cannot trigger a retry.
  submitted.add(name);
  button.click();
}

const interval = setInterval(update, 200);
const expiry = setTimeout(stop, 300000);
function stop() {
  clearInterval(interval);
  clearTimeout(expiry);
  document.removeEventListener("submit", onSubmit, true);
  document.removeEventListener("click", onClick, true);
  document.removeEventListener("input", onInput, true);
  document.removeEventListener("change", onInput, true);
  document.removeEventListener("keydown", onBirthdayInteraction, true);
  document.removeEventListener("pointerdown", onBirthdayInteraction, true);
  window.removeEventListener("pagehide", stop);
}
document.addEventListener("submit", onSubmit, true);
document.addEventListener("click", onClick, true);
document.addEventListener("input", onInput, true);
document.addEventListener("change", onInput, true);
document.addEventListener("keydown", onBirthdayInteraction, true);
document.addEventListener("pointerdown", onBirthdayInteraction, true);
window.addEventListener("pagehide", stop, { once: true });
update();
