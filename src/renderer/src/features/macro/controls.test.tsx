import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Panel } from "./controls";

afterEach(cleanup);

it("keeps optional panel help closed until requested and dismisses it on Escape", () => {
  render(
    <Panel title="Profile transfer" description="Import replaces this profile.">
      <button>Copy profile</button>
    </Panel>,
  );
  const help = screen.getByLabelText("About Profile transfer");
  const disclosure = help.closest("details")!;
  expect(disclosure.open).toBe(false);
  fireEvent.click(help);
  expect(disclosure.open).toBe(true);
  fireEvent.keyDown(help, { key: "Escape" });
  expect(disclosure.open).toBe(false);
  expect(document.activeElement).toBe(help);
});

it("dismisses help when keyboard focus moves to the next control", () => {
  render(
    <Panel title="Profile transfer" description="Import replaces this profile.">
      <button>Copy profile</button>
    </Panel>,
  );
  const help = screen.getByLabelText("About Profile transfer");
  help.focus();
  fireEvent.click(help);
  expect(help.closest("details")!.open).toBe(true);
  screen.getByRole("button", { name: "Copy profile" }).focus();
  expect(help.closest("details")!.open).toBe(false);
});
