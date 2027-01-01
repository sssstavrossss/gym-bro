import { expect, it } from "vitest";
import { entriesOn } from "../src/state/foodDay";
import { log, viewed, type LogEntry } from "../src/state/log";

it("doesn't count yesterday's food as today's while a new day's is on its way", () => {
  const oats = { id: "oats", name: "Oats", kcal: 400 } as LogEntry;
  viewed.date = "2026-12-30";
  log.date = "2027-01-01";
  log.entries = [oats];
  expect(entriesOn("2027-01-01", "2027-01-01")).toEqual([oats]);
  expect(entriesOn("2027-01-02", "2027-01-02")).toEqual([]);
});
