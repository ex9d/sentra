import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { Dialog, DialogContent } from "./Dialog";
afterEach(cleanup);
it("traps keyboard focus and restores it after closing", async () => {
  function Fixture() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open vault dialog</button>
        <Dialog isOpen={open} onClose={() => setOpen(false)}>
          <DialogContent aria-label="Vault confirmation">
            <input aria-label="Password" />
            <button onClick={() => setOpen(false)}>Confirm</button>
          </DialogContent>
        </Dialog>
      </>
    );
  }
  render(<Fixture />);
  const opener = screen.getByRole("button", { name: "Open vault dialog" });
  opener.focus();
  fireEvent.click(opener);
  const dialog = await screen.findByRole("dialog", {
    name: "Vault confirmation",
  });
  const password = screen.getByLabelText("Password");
  expect(dialog.contains(document.activeElement)).toBe(true);
  const confirm = screen.getByRole("button", { name: "Confirm" });
  confirm.focus();
  fireEvent.keyDown(document, { key: "Tab" });
  expect(document.activeElement).toBe(password);
  fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
  expect(document.activeElement).toBe(confirm);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(document.activeElement).toBe(opener);
  expect(document.body.style.overflow).toBe("");
});
