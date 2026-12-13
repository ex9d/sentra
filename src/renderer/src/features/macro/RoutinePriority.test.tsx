import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import RoutinePriority from "./RoutinePriority";
import { defaultBssProfile } from "./types";
import { fieldFromProfile } from "./gatherFieldSettings";
import { readBssProfileFile, serializeBssProfile } from "./api";
afterEach(cleanup);

it("uses the legacy order by default and updates the account setting", async () => {
  const profile = defaultBssProfile();
  const changed = vi.fn();
  render(
    <RoutinePriority profile={profile} onChange={changed} disabled={false} />,
  );
  const input = screen.getByRole("combobox", {
    name: "When several routines are due",
  });
  expect((input as HTMLSelectElement).value).toBe("earliestDue");
  fireEvent.change(input, { target: { value: "collectionsFirst" } });
  const next = changed.mock.calls[0][0];
  expect(next.jobPriority).toBe("collectionsFirst");
  expect(fieldFromProfile(next, "field")).not.toHaveProperty("jobPriority");
  const source = serializeBssProfile(next);
  const restored = await readBssProfileFile({
    size: new Blob([source]).size,
    text: async () => source,
  } as File);
  expect(restored.jobPriority).toBe("collectionsFirst");
});

it("disables priority changes while another operation is active", () => {
  render(
    <RoutinePriority
      profile={defaultBssProfile()}
      onChange={vi.fn()}
      disabled
    />,
  );
  expect(screen.getByRole("combobox")).toHaveProperty("disabled", true);
});
