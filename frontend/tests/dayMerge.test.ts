import { expect, it } from "vitest";
import { liveEntries, mergeDays, type KeptDay, type Revised } from "../src/lib/dayMerge";

type Row = Revised & { kcal: number };
type Day = KeptDay<Row>;

const DAY = "2026-12-20";

function live(id: string, revision: number, kcal = 80): Row {
  return { id, revision, deletedAt: null, kcal };
}

function gone(id: string, revision: number): Row {
  return { id, revision, deletedAt: "2026-12-20T09:00:00Z", kcal: 80 };
}

function day(revision: number | null, ...entries: Row[]): Day {
  return { localDate: DAY, revision, entries };
}

/** A day by what it shows and holds: comparable whatever order its rows are in. */
function shape(kept: Day) {
  return { revision: kept.revision, entries: [...kept.entries].sort((a, b) => a.id.localeCompare(b.id)) };
}

it("a list takes out held entries it doesn't have, up to its revision", () => {
  const held = day(3, live("egg", 1), live("toast", 2), live("jam", 5));
  const merged = mergeDays(held, day(4, live("egg", 1)));

  expect(shape(merged)).toEqual({ revision: 4, entries: [live("egg", 1), live("jam", 5)] });
});

it("a deleted entry newer than every list stays, so an older list can't bring it back", () => {
  const afterDelete = mergeDays(day(2, live("egg", 1), live("toast", 2)), day(null, gone("toast", 3)));
  const olderList = mergeDays(afterDelete, day(2, live("egg", 1), live("toast", 2)));

  expect(liveEntries(olderList).map((row) => row.id)).toEqual(["egg"]);
  expect(shape(olderList).entries).toContainEqual(gone("toast", 3));
  // A list that has seen the delete makes the deleted row needless.
  expect(shape(mergeDays(olderList, day(3, live("egg", 1))))).toEqual({ revision: 3, entries: [live("egg", 1)] });
});

it("an answer older than the row held is left out, a newer one is taken", () => {
  const held = day(4, live("egg", 4, 150));

  expect(mergeDays(held, day(null, live("egg", 2, 120))).entries).toEqual([live("egg", 4, 150)]);
  expect(mergeDays(held, day(null, live("egg", 5, 180))).entries).toEqual([live("egg", 5, 180)]);
});

it("an answer for an entry a newer list found gone is left out", () => {
  const held = day(6, live("egg", 1));

  expect(liveEntries(mergeDays(held, day(null, live("toast", 3))))).toEqual([live("egg", 1)]);
  expect(liveEntries(mergeDays(held, day(null, live("toast", 7))))).toEqual([live("egg", 1), live("toast", 7)]);
});

it("a day with answers only keeps them, and takes the revision of the first list", () => {
  const answers = mergeDays(day(null, live("toast", 3)), day(null, gone("egg", 2)));
  expect(answers.revision).toBeNull();

  // Read after egg's delete and before toast's add.
  expect(shape(mergeDays(answers, day(2)))).toEqual({ revision: 2, entries: [live("toast", 3)] });
});

/**
 * Everything the phone could hear in one server history of three entries: each write's answer, and a list read at
 * every revision.
 */
function heardThings(): Day[] {
  const writes: [string, "add" | "edit" | "delete" | "restore"][] = [
    ["egg", "add"], ["toast", "add"], ["egg", "edit"], ["toast", "delete"],
    ["jam", "add"], ["toast", "restore"], ["egg", "delete"], ["jam", "edit"],
  ];
  const rows = new Map<string, Row>();
  const things: Day[] = [day(0)];
  writes.forEach(([id, kind], at) => {
    const revision = at + 1;
    const before = rows.get(id);
    const row = kind === "delete" ? gone(id, revision) : live(id, revision, kind === "edit" ? (before?.kcal ?? 80) + 10 : before?.kcal ?? 80);
    rows.set(id, row);
    things.push(day(null, row));
    things.push(day(revision, ...[...rows.values()].filter((entry) => !entry.deletedAt)));
  });
  return things;
}

it("merging is the same in any order, any grouping, and twice (so tabs and late lists agree)", () => {
  const things = heardThings();
  const pick = (seed: number) => things[(seed * 7919) % things.length];
  for (let seed = 0; seed < 400; seed++) {
    const [a, b, c] = [pick(seed), pick(seed + 13), pick(seed + 101)];
    expect(shape(mergeDays(a, b))).toEqual(shape(mergeDays(b, a)));
    expect(shape(mergeDays(mergeDays(a, b), c))).toEqual(shape(mergeDays(a, mergeDays(b, c))));
    expect(shape(mergeDays(mergeDays(a, b), b))).toEqual(shape(mergeDays(a, b)));
  }
});

it("takes what was heard last about a row whose revision didn't change, as when a food's new icon shows on its entries", () => {
  type Iconed = Row & { icon?: string };
  const row = (icon?: string): Iconed => ({ ...live("a", 4), ...(icon ? { icon } : {}) });
  const list = (revision: number, icon?: string): KeptDay<Iconed> => ({ localDate: DAY, revision, entries: [row(icon)] });
  expect(mergeDays(list(6, "dish"), list(6, "fish")).entries[0].icon).toBe("fish");
  expect(mergeDays(list(6), list(6, "fish")).entries[0].icon).toBe("fish");
});
