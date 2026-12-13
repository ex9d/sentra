import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { accountFixture } from "@renderer/tests/fixtures";
import type { Account } from "@renderer/types";
import AccountGridView from "./AccountGridView";
import AccountListView from "./AccountListView";
const mocks = vi.hoisted(() => ({ notify: vi.fn() }));
vi.mock("@renderer/features/system/stores/useSnackbarStore", () => ({
  useNotification: () => ({ showNotification: mocks.notify }),
}));
vi.mock("react-virtuoso", () => ({
  TableVirtuoso: ({
    data,
    itemContent,
  }: {
    data: Account[];
    itemContent: (index: number, account: Account) => React.ReactNode;
  }) => (
    <table>
      <tbody>
        {data.map((account, index) => (
          <tr key={account.id}>{itemContent(index, account)}</tr>
        ))}
      </tbody>
    </table>
  ),
}));
const clipboardDescriptor = Object.getOwnPropertyDescriptor(
  navigator,
  "clipboard",
);
afterEach(() => {
  cleanup();
  if (clipboardDescriptor)
    Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
  else Reflect.deleteProperty(navigator, "clipboard");
});
const props = {
  accounts: [accountFixture({ notes: "private note" })],
  selectedIds: new Set<string>(),
  onToggleSelect: vi.fn(),
  onMenuOpen: vi.fn(),
  onInfoOpen: vi.fn(),
};
it("conceals grid display names and their hover titles in privacy mode", () => {
  render(<AccountGridView {...props} privacyMode />);
  const heading = screen.getByRole("heading", { name: "FixtureAccount" });
  expect(heading.style.filter).toBe("blur(16px)");
  expect(heading.getAttribute("title")).toBeNull();
  expect(screen.getByRole("checkbox", { name: "Select account" })).toBeTruthy();
});
it("conceals account notes in the list in privacy mode", () => {
  render(<AccountListView {...props} privacyMode />);
  expect(screen.getByText("private note").style.filter).toBe("blur(16px)");
  expect(screen.getByRole("checkbox", { name: "Select account" })).toBeTruthy();
});
it("reports clipboard failures without claiming the user ID was copied", async () => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: vi.fn().mockRejectedValue(new Error("denied")),
    },
  });
  render(<AccountListView {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Copy user ID" }));
  await waitFor(() =>
    expect(mocks.notify).toHaveBeenCalledWith(
      "Could not copy the user ID to the clipboard",
      "error",
    ),
  );
  expect(screen.queryByRole("button", { name: "User ID copied" })).toBeNull();
});
