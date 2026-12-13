import script from "../../../../../src-tauri/src/assets/signup-prefill.js?raw";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const run = (
  birthDate = "2000-01-02",
  origin = "https://www.roblox.com",
  location = { origin, pathname: "/", href: "" },
  trackPassword = false,
) =>
  new Function("prefill", "location", script)(
    {
      username: "fixture123",
      password: "FixturePassword2!",
      birthDate,
      trackPassword,
    },
    location,
  );
const form = (month = "Jan") =>
  `<input id="signup-username"><input id="signup-password"><select id="MonthDropdown"><option value="">Month</option><option value="${month}">January</option></select><select id="DayDropdown"><option value="">Day</option><option value="2">2</option></select><select id="YearDropdown"><option value="">Year</option><option value="2000">2000</option></select><button id="signup-button" type="button">Sign up</button>`;
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = form();
});
afterEach(() => {
  window.dispatchEvent(new Event("pagehide"));
  document.body.innerHTML = "";
  vi.useRealTimers();
});
it.each(["Jan", "1", "01"])(
  "matches Roblox month/day options (%s) and submits only once",
  (month) => {
    document.body.innerHTML = form(month);
    const click = vi.spyOn(
      document.querySelector<HTMLButtonElement>("#signup-button")!,
      "click",
    );
    run();
    expect(
      document.querySelector<HTMLInputElement>("#signup-username")!.value,
    ).toBe("");
    vi.advanceTimersByTime(400);
    expect(
      document.querySelector<HTMLSelectElement>("#YearDropdown")!.value,
    ).toBe("2000");
    expect(
      document.querySelector<HTMLSelectElement>("#DayDropdown")!.value,
    ).toBe("");
    vi.advanceTimersByTime(5000);
    expect(click).toHaveBeenCalledOnce();
    expect(
      document.querySelector<HTMLInputElement>("#signup-username")!.value,
    ).toBe("fixture123");
    expect(
      document.querySelector<HTMLSelectElement>("#DayDropdown")!.value,
    ).toBe("2");
    expect(
      document.querySelector<HTMLSelectElement>("#MonthDropdown")!.value,
    ).toBe(month);
  },
);
it("waits for asynchronously mounted fields and disabled validation to settle", () => {
  document.body.innerHTML = "";
  run();
  document.body.innerHTML = form();
  const button = document.querySelector<HTMLButtonElement>("#signup-button")!;
  button.disabled = true;
  const click = vi.spyOn(button, "click");
  vi.advanceTimersByTime(2000);
  expect(click).not.toHaveBeenCalled();
  button.disabled = false;
  vi.advanceTimersByTime(1800);
  expect(click).toHaveBeenCalledOnce();
});
it("never invents a birth date, overwrites user edits, or fills another origin", () => {
  const button = document.querySelector<HTMLButtonElement>("#signup-button")!;
  const click = vi.spyOn(button, "click");
  run("", "https://example.com");
  expect(
    document.querySelector<HTMLInputElement>("#signup-password")!.value,
  ).toBe("");
  run("");
  document.querySelector<HTMLInputElement>("#signup-username")!.value =
    "my_edit";
  vi.advanceTimersByTime(5000);
  expect(click).not.toHaveBeenCalled();
  expect(
    document.querySelector<HTMLInputElement>("#signup-username")!.value,
  ).toBe("my_edit");
  expect(
    document.querySelector<HTMLSelectElement>("#YearDropdown")!.value,
  ).toBe("");
});
it("does not submit when the owner changes the birth date after prefill", () => {
  const year = document.querySelector<HTMLSelectElement>("#YearDropdown")!;
  year.add(new Option("2001", "2001"));
  const click = vi.spyOn(
    document.querySelector<HTMLButtonElement>("#signup-button")!,
    "click",
  );
  run();
  year.value = "2001";
  vi.advanceTimersByTime(5000);
  expect(year.value).toBe("2001");
  expect(click).not.toHaveBeenCalled();
});

const stagedForm = () => `
  <section data-testid="signup-v2-form-panel" aria-hidden="false">
    <form data-testid="signup-form-v2">
      <div role="group" aria-labelledby="signup-v2-birthday-label">
        <div><button role="combobox" type="button" aria-label="Month"></button><select aria-hidden="true"><option value=""></option><option value="Jan">January</option></select></div>
        <div><button role="combobox" type="button" aria-label="Day"></button><select aria-hidden="true"><option value=""></option><option value="02">02</option></select></div>
        <div><button role="combobox" type="button" aria-label="Year"></button><select aria-hidden="true"><option value=""></option><option value="2000">2000</option></select></div>
      </div>
      <input id="signup-username">
      <button type="submit" aria-label="Continue">Continue</button>
    </form>
  </section>
  <section data-testid="signup-v2-add-auth-method-panel" aria-hidden="true">
    <form data-testid="add-auth-method-page">
      <input id="signup-v2-password" type="password">
      <button type="submit">Add password</button>
      <button type="button">Create a passkey</button>
    </form>
  </section>`;
function stagedControls() {
  document.body.innerHTML = stagedForm();
  const details = document.querySelector<HTMLElement>(
    '[data-testid="signup-v2-form-panel"]',
  )!;
  const passwordPanel = document.querySelector<HTMLElement>(
    '[data-testid="signup-v2-add-auth-method-panel"]',
  )!;
  const password = document.querySelector<HTMLInputElement>(
    "#signup-v2-password",
  )!;
  const continueButton = details.querySelector<HTMLButtonElement>(
    'button[type="submit"]',
  )!;
  const passwordButton = passwordPanel.querySelector<HTMLButtonElement>(
    'button[type="submit"]',
  )!;
  const next = vi.spyOn(continueButton, "click").mockImplementation(() => {
    details.setAttribute("aria-hidden", "true");
    passwordPanel.setAttribute("aria-hidden", "false");
  });
  const save = vi.spyOn(passwordButton, "click").mockImplementation(() => {});
  const passkey = vi.spyOn(
    passwordPanel.querySelector<HTMLButtonElement>('button[type="button"]')!,
    "click",
  );
  return {
    details,
    passwordPanel,
    password,
    continueButton,
    passwordButton,
    next,
    save,
    passkey,
  };
}
it("fills the live two-stage layout, skips the hidden password form and advances each stage once", () => {
  const { password, next, save, passkey } = stagedControls();
  run();
  vi.advanceTimersByTime(1400);
  expect(
    [...document.querySelectorAll("select")].map((field) => field.value),
  ).toEqual(["Jan", "02", "2000"]);
  expect(password.value).toBe("");
  vi.advanceTimersByTime(2600);
  expect(next).toHaveBeenCalledOnce();
  expect(password.value).toBe("FixturePassword2!");
  expect(save).not.toHaveBeenCalled();
  vi.advanceTimersByTime(10000);
  expect(save).toHaveBeenCalledOnce();
  expect(next).toHaveBeenCalledOnce();
  expect(passkey).not.toHaveBeenCalled();
});
it("waits for each stage's validation and retains password edits", () => {
  const { password, continueButton, passwordButton, next, save } =
    stagedControls();
  continueButton.disabled = true;
  run();
  vi.advanceTimersByTime(5000);
  expect(next).not.toHaveBeenCalled();
  continueButton.disabled = false;
  passwordButton.disabled = true;
  vi.advanceTimersByTime(5000);
  expect(next).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
  password.value = "OwnerEditedPassword!";
  passwordButton.disabled = false;
  vi.advanceTimersByTime(5000);
  expect(password.value).toBe("OwnerEditedPassword!");
  expect(save).not.toHaveBeenCalled();
});
it("does not repeat a manually submitted stage or advance details without an owner-provided birthday", () => {
  const { details, password, next, save } = stagedControls();
  run("");
  vi.advanceTimersByTime(5000);
  expect(next).not.toHaveBeenCalled();
  expect(password.value).toBe("");
  details
    .querySelector("form")!
    .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  vi.advanceTimersByTime(5000);
  expect(next).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});
it("does not submit a CSS-hidden form or a form busy with verification", () => {
  const { details, next } = stagedControls();
  details.style.display = "none";
  run();
  vi.advanceTimersByTime(5000);
  expect(next).not.toHaveBeenCalled();
  details.style.display = "";
  details.querySelector("form")!.setAttribute("aria-busy", "true");
  vi.advanceTimersByTime(5000);
  expect(next).not.toHaveBeenCalled();
  expect(
    details.querySelector<HTMLInputElement>("#signup-username")!.value,
  ).toBe("");
  details.querySelector("form")!.setAttribute("aria-busy", "false");
  vi.advanceTimersByTime(1500);
  expect(next).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1500);
  expect(next).toHaveBeenCalledOnce();
});
it("never automatically repeats details after returning from the password stage", () => {
  const { details, passwordPanel, next } = stagedControls();
  run();
  vi.advanceTimersByTime(3500);
  details.setAttribute("aria-hidden", "false");
  passwordPanel.setAttribute("aria-hidden", "true");
  vi.advanceTimersByTime(5000);
  expect(next).toHaveBeenCalledOnce();
});
it("does not automatically repeat a user-submitted form even if it stays visible", () => {
  const { details, next, save } = stagedControls();
  run();
  details
    .querySelector("form")!
    .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  vi.advanceTimersByTime(10000);
  expect(next).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});
it("expires without submitting when the form arrives after the signup deadline", () => {
  document.body.innerHTML = "";
  run();
  vi.advanceTimersByTime(300000);
  document.body.innerHTML = form();
  const click = vi.spyOn(
    document.querySelector<HTMLButtonElement>("#signup-button")!,
    "click",
  );
  vi.advanceTimersByTime(5000);
  expect(click).not.toHaveBeenCalled();
});

it("signals generated-password retention without sending any secret, and invalidates it on later edits", () => {
  const location = {
    origin: "https://www.roblox.com",
    pathname: "/",
    href: "",
  };
  run("2000-01-02", location.origin, location, true);
  vi.advanceTimersByTime(3500);
  expect(document.querySelector("iframe")?.src).toBe(
    "https://www.roblox.com/_sentra/signup/submitted",
  );
  const field = document.querySelector<HTMLInputElement>("#signup-password")!;
  field.value = "EditedPassword2!";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  expect([...document.querySelectorAll("iframe")].at(-1)?.src).toBe(
    "https://www.roblox.com/_sentra/signup/edited",
  );
  expect(location.href).toBe("");
  expect(script).not.toMatch(/__TAURI|invoke\(|document\.cookie|localStorage/);
});
