import { describe, expect, it } from "vitest";
import { parseEmbeddedData } from "./embeddedData";
import { Builder, parseStringPromise } from "./roblox/lib/xml";
import { convertProperties, Instance } from "./roblox/lib/xmlReader";
import { parseUsernameCandidates, validateBirthday } from "./usernames";
describe("untrusted external data", () => {
  it("extracts bounded JSON5 without evaluating JavaScript", () => {
    expect(
      parseEmbeddedData(
        "<script>var item_data = {name:'item', prices:[1,2,],};</script>",
        "item_data",
      ),
    ).toEqual({ name: "item", prices: [1, 2] });
    expect(
      parseEmbeddedData(
        "var item_data = {name: (() => 'executed')()};",
        "item_data",
      ),
    ).toBeNull();
    expect(
      parseEmbeddedData(
        'var item_data = {"__proto__": {polluted: true}};',
        "item_data",
      ),
    ).toBeNull();
    expect(() =>
      parseEmbeddedData(
        `var data = ${"[".repeat(129)}0${"]".repeat(129)}`,
        "data",
      ),
    ).toThrow(/deeply nested/);
  });
  it("rejects entity declarations and excessive XML nesting", async () => {
    await expect(
      parseStringPromise(
        '<!DOCTYPE root [<!ENTITY external SYSTEM "file:///private">]><root/>',
      ),
    ).rejects.toThrow(/declarations/);
    await expect(
      parseStringPromise(`${"<item>".repeat(130)}${"</item>".repeat(130)}`),
    ).rejects.toThrow(/structural/);
    expect(
      await parseStringPromise(
        '<root><string name="Name">Fixture</string></root>',
      ),
    ).toEqual({ root: { string: [{ $: { name: "Name" }, _: "Fixture" }] } });
  });
  it("preserves false and zero properties and rejects graph cycles", () => {
    expect(
      convertProperties({
        enabled: { type: "bool", value: false },
        count: { type: "int", value: 0 },
      }),
    ).toEqual({
      bool: [{ $: { name: "enabled" }, _: "false" }],
      int: [{ $: { name: "count" }, _: "0" }],
    });
    const parent = new Instance("Model");
    const child = new Instance("Part", parent);
    expect(() => parent.setParent(child)).toThrow(/cycles/);
    const cyclic: Record<string, unknown> = {};
    cyclic.child = cyclic;
    expect(() => new Builder().buildObject({ root: cyclic })).toThrow(
      /structural/,
    );
  });
});
describe("username checks", () => {
  it("bounds candidate batches and does not invent birth dates", () => {
    expect(
      parseUsernameCandidates("First_Name\nSecondName First_Name"),
    ).toEqual(["First_Name", "SecondName"]);
    expect(() => parseUsernameCandidates("bad/name")).toThrow();
    expect(() =>
      parseUsernameCandidates(
        Array.from({ length: 21 }, (_, index) => `Name${index}`).join("\n"),
      ),
    ).toThrow();
    expect(() =>
      validateBirthday("2026-02-30", new Date("2026-11-03")),
    ).toThrow();
    expect(() =>
      validateBirthday("2027-01-01", new Date("2026-11-03")),
    ).toThrow();
    expect(() =>
      validateBirthday("2000-01-01", new Date("2026-11-03")),
    ).not.toThrow();
  });
});
