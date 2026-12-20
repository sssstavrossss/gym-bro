import { expect, it } from "vitest";
import { liveEntries, mergeDays, type KeptDay, type Revised } from "../src/lib/dayMerge";

/**
 * Random server histories (rows from before revisions, adds, edits, deletes, restores, moves, copies, data resets) and
 * day lists read along the way, merged in random subsets, orders and groupings, as tabs, the store and a tab's memory
 * merge them. Whatever arrives, the merged day shows what the newest thing heard about each entry says.
 */
type Row = Revised & { localDate: string; kcal: number };
type Day = KeptDay<Row>;
const DATES = ["d1", "d2"];

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One server history: rows from before revisions at 0, then every write's answer and a list of each date read now and
 * then (some after a hard reset).
 */
function history(seed: number) {
  const r = rng(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const rows = new Map<string, Row>();
  let revision = 0;
  let next = 0;
  const heard: Day[] = [];
  const write = (row: Row) => {
    const written = { ...row, revision: ++revision };
    rows.set(written.id, written);
    heard.push({ localDate: written.localDate, revision: null, entries: [structuredClone(written)] });
  };
  const list = (date: string) => heard.push({ localDate: date, revision, entries: structuredClone([...rows.values()].filter((row) => row.localDate === date && !row.deletedAt)) });
  for (let n = Math.floor(r() * 3); n > 0; n--) {
    const row = { id: `e${next++}`, localDate: pick(DATES), revision: 0, deletedAt: null, kcal: 80 };
    rows.set(row.id, row);
  }
  for (let step = 0; step < 14; step++) {
    const all = [...rows.values()];
    const liveRows = all.filter((row) => !row.deletedAt);
    const deadRows = all.filter((row) => row.deletedAt);
    const kind = r();
    if (kind < 0.25 || !all.length) write({ id: `e${next++}`, localDate: pick(DATES), revision: 0, deletedAt: null, kcal: 80 });
    else if (kind < 0.4 && liveRows.length) { const e = pick(liveRows); write({ ...e, kcal: e.kcal + 10 }); }
    else if (kind < 0.55 && liveRows.length) write({ ...pick(liveRows), deletedAt: "x" });
    else if (kind < 0.65 && deadRows.length) write({ ...pick(deadRows), deletedAt: null });
    else if (kind < 0.75 && all.length) { const e = pick(all); write({ ...e, localDate: e.localDate === "d1" ? "d2" : "d1" }); }
    else if (kind < 0.85 && all.length) { const e = pick(all); write({ ...e, id: `e${next++}`, deletedAt: null, localDate: pick(DATES) }); }
    else if (kind < 0.9 && deadRows.length) { const e = pick(deadRows); heard.push({ localDate: e.localDate, revision: null, entries: [structuredClone(e)] }); }
    else if (kind < 0.93) rows.clear(); // data reset: hard delete, the counter stays
    if (r() < 0.6) list(pick(DATES));
  }
  return heard;
}

/** The spec: per entry, the newest thing heard about it on this date wins; a list's absence ties over a row. */
function oracle(date: string, items: Day[]): string[] | null {
  const lists = items.filter((d) => d.revision !== null);
  if (!lists.length) return null;
  const ids = new Set(items.flatMap((d) => d.entries.map((row) => row.id)));
  const shown: string[] = [];
  for (const id of ids) {
    let best: { revision: number; row: Row | null } | null = null;
    for (const d of items) {
      const row = d.entries.find((x) => x.id === id) ?? null;
      if (!row && d.revision === null) continue;
      const k = row ? { revision: row.revision, row } : { revision: d.revision!, row: null };
      if (!best || k.revision > best.revision || (k.revision === best.revision && !k.row)) best = k;
    }
    if (best?.row && !best.row.deletedAt) shown.push(`${id}@${best.row.revision}`);
  }
  return shown.sort();
}

function show(day: Day): string[] | null {
  return day.revision === null ? null : liveEntries(day).map((row) => `${row.id}@${row.revision}`).sort();
}

it("mergeDays matches the newest-heard rule for any subset, order and grouping, with moves, copies, restores and resets", () => {
  let checked = 0;
  for (let seed = 1; seed < 3000; seed++) {
    const heard = history(seed);
    const r = rng(seed * 31 + 7);
    for (const date of DATES) {
      const mine = heard.filter((d) => d.localDate === date);
      for (let trial = 0; trial < 6; trial++) {
        const items = mine.filter(() => r() < 0.6);
        if (!items.length) continue;
        // Random grouping: merge random pairs until one is left (tabs, store, mirror).
        const pool = items.map((d) => structuredClone(d));
        while (pool.length > 1) {
          const i = Math.floor(r() * pool.length);
          const a = pool.splice(i, 1)[0];
          const j = Math.floor(r() * pool.length);
          const b = pool.splice(j, 1)[0];
          pool.push(r() < 0.5 ? mergeDays(a, b) : mergeDays(b, a));
        }
        const got = show(pool[0]);
        const want = oracle(date, items);
        if (JSON.stringify(got) !== JSON.stringify(want)) {
          throw new Error(`seed ${seed} ${date}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}\n${JSON.stringify(items)}`);
        }
        checked++;
      }
    }
  }
  expect(checked).toBeGreaterThan(10000);
});
