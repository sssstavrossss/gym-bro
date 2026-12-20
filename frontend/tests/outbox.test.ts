import { describe, expect, it } from "vitest";
import {
  answerCreate,
  asQuickAdd,
  backToShown,
  dropCreate,
  localId,
  markFailed,
  markSent,
  nextToSend,
  opEntryId,
  overlay,
  queueCopy,
  queueCreate,
  queueDelete,
  queuePatch,
  queueRestore,
  rewriteId,
  settle,
  summarize,
  type OutboxOp,
  type QueuedRow,
  type Shown,
} from "../src/lib/outbox";

/** What a row shows, as the server made it unless a test says otherwise. */
const shown: Shown = { source: "food", name: "Oats", amount: 100, unit: "g", grams: 100, kcal: 380, protein: 13, fat: 7, carbs: 60, time: "08:00" };

interface Row extends QueuedRow, Shown {}

function row(id: string, time: string, extra: Partial<Row> = {}): Row {
  return { ...shown, id, idempotencyKey: `key-${id}`, localDate: "2026-11-19", time, name: id, kcal: 100, ...extra };
}

function add(key: string, time: string, extra: Partial<Row> = {}): OutboxOp<Row> {
  const entry = row(localId(key), time, { idempotencyKey: key, ...extra });
  return {
    kind: "add",
    key,
    body: { idempotencyKey: key, localDate: entry.localDate, timeZone: "Europe/Oslo", time, name: entry.name, kcal: entry.kcal, protein: 1, fat: 1, carbs: 1 },
    entry,
  };
}

const date = "2026-11-19";

/** The queue as its first op goes out. */
function sendFirst(ops: OutboxOp<Row>[]): OutboxOp<Row>[] {
  return markSent(ops, ops[0])!;
}

/** The entry the server made, as it answers. */
function made(id: string, values: Partial<Shown> = {}): { id: string } & Shown {
  return { id, ...shown, ...values };
}

describe("outbox queue", () => {
  it("folds an edit of an unsent add into the add itself", () => {
    const ops = queuePatch([add("a", "16:00")], localId("a"), { kcal: 250 }, row(localId("a"), "16:00", { idempotencyKey: "a", kcal: 250 }));
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ kind: "add", body: { kcal: 250 }, entry: { kcal: 250 } });
  });

  it("merges two edits of a server entry into one", () => {
    let ops = queuePatch<Row>([], "s1", { kcal: 200 }, row("s1", "08:00", { kcal: 200 }));
    ops = queuePatch(ops, "s1", { time: "09:00" }, row("s1", "09:00", { kcal: 200 }));
    expect(ops).toEqual([{ kind: "patch", id: "s1", body: { kcal: 200, time: "09:00" }, entry: row("s1", "09:00", { kcal: 200 }) }]);
  });

  it("keeps an edit made after a copy of the entry out of the edit the copy finds", () => {
    const first = queuePatch<Row>([], "s1", { kcal: 200 }, row("s1", "08:00", { kcal: 200 }));
    const copied = queueCopy(first, "s1", "c", date, "Europe/Oslo", row(localId("c"), "08:00", { idempotencyKey: "c", kcal: 200 }))!;
    const ops = queuePatch(copied, "s1", { kcal: 300 }, row("s1", "08:00", { kcal: 300 }));
    expect(ops.map((op) => (op.kind === "patch" ? op.body : op.kind))).toEqual([{ kcal: 200 }, "copy", { kcal: 300 }]);
  });

  it("drops an unsent add on delete, and undo puts it back with its edits", () => {
    let ops: OutboxOp<Row>[] = [add("a", "16:00"), add("b", "18:40")];
    const removed = queueDelete(ops, ops[0].entry);
    expect(removed.ops.map((op) => op.kind === "add" && op.key)).toEqual(["b"]);
    ops = queueRestore(removed.ops, ops[0].entry, removed.undo);
    expect(ops.map((op) => op.kind === "add" && op.key)).toEqual(["b", "a"]);
  });

  it("takes back an unsent delete on undo, and queues a restore once the delete went", () => {
    const entry = row("s1", "08:00");
    const deleted = queueDelete<Row>([], entry);
    expect(deleted.ops).toEqual([{ kind: "delete", id: "s1", entry }]);
    expect(queueRestore(deleted.ops, entry, deleted.undo)).toEqual([]);
    expect(queueRestore([], entry, [])).toEqual([{ kind: "restore", id: "s1", entry }]);
  });

  it("queues a restore behind a delete that went out, whose answer may be lost or on its way", () => {
    const entry = row("s1", "08:00");
    const sent = sendFirst(queueDelete<Row>([], entry).ops);
    expect(sent).toEqual([{ kind: "delete", id: "s1", entry, sent: true }]);
    expect(queueRestore(sent, entry, [])).toEqual([...sent, { kind: "restore", id: "s1", entry }]);
    expect(queueDelete<Row>([], entry, true).ops).toEqual(sent);
  });

  it("folds an edit of a copy into it, sent as an edit of the entry once the server has the copy", () => {
    const copy: OutboxOp<Row> = { kind: "copy", key: "c", sourceId: "s1", localDate: date, timeZone: "Europe/Oslo", entry: row(localId("c"), "08:00", { idempotencyKey: "c" }) };
    const edited = row(localId("c"), "10:00", { idempotencyKey: "c", kcal: 250 });
    let ops = queuePatch([copy], localId("c"), { time: "10:00" }, row(localId("c"), "10:00", { idempotencyKey: "c" }));
    ops = queuePatch(ops, localId("c"), { kcal: 250 }, edited);
    expect(ops).toEqual([{ ...copy, patch: { time: "10:00", kcal: 250 }, entry: edited }]);
    expect(answerCreate(ops, "c", made("s9"))).toEqual([{ kind: "patch", id: "s9", body: { time: "10:00", kcal: 250 }, entry: { ...edited, id: "s9" } }]);
    expect(answerCreate([copy], "c", made("s9"))).toEqual([]);
  });

  it("skips a refused add so the rest still send", () => {
    const ops = markFailed([add("a", "16:00"), add("b", "18:40")], "a", "Food not found.");
    expect(nextToSend(ops)).toMatchObject({ key: "b" });
    expect(nextToSend(dropCreate(ops, "b"))).toBeNull();
  });

  it("sends a refused add again as a quick add", () => {
    const ops = asQuickAdd(markFailed([add("a", "16:00")], "a", "Food not found."), "a", { name: "Oats", kcal: 380, protein: 13, fat: 7, carbs: 60 }, row(localId("a"), "16:00", { idempotencyKey: "a", name: "Oats" }));
    expect(ops[0]).toMatchObject({ kind: "add", body: { name: "Oats", kcal: 380, time: "16:00", localDate: date }, entry: { name: "Oats" } });
    expect(ops[0]).not.toHaveProperty("failed");
    expect(ops[0]).not.toHaveProperty("body.foodId");
  });

  it("forgets adds the server already has and moves their edits onto the server id", () => {
    const ops = settle([add("a", "16:00"), { kind: "patch", id: localId("a"), body: { time: "17:00" }, entry: row(localId("a"), "17:00") }] as OutboxOp<Row>[], [{ ...shown, ...row("s5", "16:00", { idempotencyKey: "a" }) }]);
    expect(ops).toEqual([{ kind: "patch", id: "s5", body: { time: "17:00" }, entry: { ...row(localId("a"), "17:00"), id: "s5" } }]);
  });

  it("moves an edit left under a local id with no add before it onto the server id", () => {
    const ops = settle([{ kind: "patch", id: localId("a"), body: { time: "17:00" }, entry: row(localId("a"), "17:00") }] as OutboxOp<Row>[], [{ ...shown, ...row("s5", "16:00", { idempotencyKey: "a" }) }]);
    expect(ops).toEqual([{ kind: "patch", id: "s5", body: { time: "17:00" }, entry: { ...row(localId("a"), "17:00"), id: "s5" } }]);
  });

  it("copies an unsent entry without waiting on it, and a queued copy right behind it with its edits", () => {
    const entry = row(localId("n"), "16:00", { idempotencyKey: "n" });
    const queued: OutboxOp<Row> = { kind: "copy", key: "c1", sourceId: "s1", localDate: date, timeZone: "Europe/Oslo", entry, patch: { kcal: 250 } };
    const later: OutboxOp<Row> = { kind: "delete", id: "s1", entry: row("s1", "08:00") };
    expect(queueCopy([later], "s1", "n", "2026-11-20", "Europe/Oslo", entry, true)).toEqual([
      later,
      { kind: "copy", key: "n", sourceId: "s1", localDate: "2026-11-20", timeZone: "Europe/Oslo", entry, sent: true },
    ]);
    expect(queueCopy([queued, later], localId("c1"), "n", "2026-11-20", "Europe/Oslo", entry)).toEqual([
      queued,
      { kind: "copy", key: "n", sourceId: "s1", localDate: "2026-11-20", timeZone: "Europe/Oslo", entry, patch: { kcal: 250 } },
      later,
    ]);
    expect(queueCopy([add("a", "16:00"), later], localId("a"), "n", "2026-11-20", "Europe/Oslo", entry)?.[2]).toMatchObject({
      kind: "add",
      key: "n",
      body: { idempotencyKey: "n", localDate: "2026-11-20", time: "16:00" },
    });
    expect(queueCopy([], localId("gone"), "n", date, "Europe/Oslo", entry)).toBeNull();
  });

  it("puts a copy of a refused copy behind what is behind the refused one, with the values it shows, ahead of a delete of its source", () => {
    const entry = row(localId("n"), "16:00", { idempotencyKey: "n" });
    const refused = markFailed<Row>([{ kind: "copy", key: "c1", sourceId: "s1", localDate: date, timeZone: "Europe/Oslo", entry, patch: { name: "Egg" } }], "c1", "Not found.")[0];
    const restore: OutboxOp<Row> = { kind: "restore", id: "s1", entry: row("s1", "08:00") };
    const ops = queueCopy([refused, restore], localId("c1"), "n", "2026-11-20", "Europe/Oslo", entry);
    expect(ops?.map(opEntryId)).toEqual([localId("c1"), "s1", localId("n")]);
    expect(ops?.[2]).toMatchObject({ kind: "copy", sourceId: "s1", patch: { name: "Egg" }, asShown: true });
    expect(ops?.[2]).not.toHaveProperty("failed");
    const moved: OutboxOp<Row>[] = [refused, { kind: "copy", key: "m", sourceId: "s1", localDate: "2026-11-20", timeZone: "Europe/Oslo", entry: row(localId("m"), "08:00") }, { kind: "delete", id: "s1", entry: row("s1", "08:00") }];
    expect(queueCopy(moved, localId("c1"), "n", "2026-11-21", "Europe/Oslo", entry)?.map(opEntryId)).toEqual([localId("c1"), localId("m"), localId("n"), "s1"]);
  });

  it("makes a copy of a copy that goes as shown go as shown too", () => {
    const entry = row(localId("n"), "16:00", { idempotencyKey: "n" });
    const pinned: OutboxOp<Row> = { kind: "copy", key: "c1", sourceId: "s1", localDate: date, timeZone: "Europe/Oslo", entry: row(localId("c1"), "08:00"), asShown: true };
    expect(queueCopy([pinned], localId("c1"), "n", date, "Europe/Oslo", entry)?.[1]).toMatchObject({ kind: "copy", sourceId: "s1", asShown: true });
  });

  it("puts a deleted copy back on undo ahead of a delete of its source, to go as shown", () => {
    const entry = row(localId("c"), "08:00", { idempotencyKey: "c" });
    const copy: OutboxOp<Row> = { kind: "copy", key: "c", sourceId: "s1", localDate: date, timeZone: "Europe/Oslo", entry };
    const removed = queueDelete<Row>([copy], entry);
    expect(removed.ops).toEqual([]);
    const later: OutboxOp<Row>[] = [
      { kind: "patch", id: "s1", body: { kcal: 300 }, entry: row("s1", "08:00", { kcal: 300 }) },
      { kind: "delete", id: "s1", entry: row("s1", "08:00") },
    ];
    expect(queueRestore(later, entry, removed.undo)).toEqual([later[0], { ...copy, asShown: true }, later[1]]);
    expect(queueRestore(later.slice(0, 1), entry, removed.undo)).toEqual([later[0], { ...copy, asShown: true }]);
  });

  it("sets a copy that goes as shown to its row once the server made it, its own edits included", () => {
    const entry = row(localId("c"), "08:00", { idempotencyKey: "c" });
    const pinned: OutboxOp<Row> = { kind: "copy", key: "c", sourceId: "s1", localDate: date, timeZone: "Europe/Oslo", entry, asShown: true };
    const body = (ops: OutboxOp<Row>[]) => ops.map((op) => op.kind === "patch" && op.body);
    expect(answerCreate([pinned], "c", made("s9"))).toEqual([]);
    expect(answerCreate([pinned], "c", made("s9", { amount: 200, grams: 200, kcal: 760 }))).toMatchObject([{ kind: "patch", id: "s9" }]);
    expect(body(answerCreate([pinned], "c", made("s9", { amount: 200, grams: 200 })))).toEqual([{ amount: 100, unit: "g" }]);
    // Its own edit in pieces goes as the weight it shows, since the server made it from a gram entry.
    const pieces = queuePatch([pinned], localId("c"), { amount: 3, unit: "piece" }, { ...entry, amount: 3, unit: "piece", grams: 180 });
    expect(body(answerCreate(pieces, "c", made("s9", { amount: 200, grams: 200 })))).toEqual([{ amount: 180, unit: "g" }]);
    // Its row then reads grams, so a later edit of it goes in a unit the server takes.
    expect(answerCreate(pieces, "c", made("s9", { amount: 200, grams: 200 }))).toMatchObject([{ entry: { id: "s9", amount: 180, unit: "g", grams: 180 } }]);
    expect(answerCreate(pieces, "c", made("s9", { amount: 2, unit: "piece", grams: 120 }))).toMatchObject([{ body: { amount: 3, unit: "piece" }, entry: { amount: 3, unit: "piece" } }]);
    const timed = queuePatch([pinned], localId("c"), { time: "10:00" }, { ...entry, time: "10:00" });
    expect(body(answerCreate(timed, "c", made("s9", { amount: 200, grams: 200 })))).toEqual([{ amount: 100, unit: "g", time: "10:00" }]);
    // A copy not going as shown sends its own edits.
    expect(body(answerCreate([{ ...pinned, asShown: undefined, patch: { time: "10:00" } }], "c", made("s9")))).toEqual([{ time: "10:00" }]);
  });

  it("catches a copy up in a form the server takes", () => {
    expect(backToShown(shown, made("s9"))).toBeNull();
    expect(backToShown(shown, made("s9", { time: "09:30" }))).toEqual({ time: "08:00" });
    const pieces: Shown = { ...shown, amount: 2, unit: "piece", grams: 120, kcal: 240 };
    // The same unit scales; another unit goes back in grams, even at the same weight, since the server keeps a count unit only while it is unchanged.
    expect(backToShown(pieces, made("s9", { amount: 3, unit: "piece", grams: 180 }))).toEqual({ amount: 2, unit: "piece" });
    expect(backToShown(pieces, made("s9", { amount: 180, unit: "g", grams: 180 }))).toEqual({ amount: 120, unit: "g" });
    expect(backToShown(pieces, made("s9", { amount: 1, unit: "serving", grams: 150 }))).toEqual({ amount: 120, unit: "g" });
    expect(backToShown(pieces, made("s9", { amount: 120, unit: "g", grams: 120 }))).toEqual({ amount: 120, unit: "g" });
    expect(backToShown({ ...pieces, amount: 120, unit: "g" }, made("s9", pieces))).toEqual({ amount: 120, unit: "g" });
    expect(backToShown({ ...shown, amount: 250, unit: "ml", grams: null }, made("s9", { amount: 1, unit: "serving", grams: null }))).toBeNull();
    const quick: Shown = { ...shown, source: "quick", name: "Pear", amount: 1, unit: "serving", grams: null, kcal: 90 };
    expect(backToShown(quick, { ...quick, name: "Big pear", kcal: 120, time: "09:00" })).toEqual({ name: "Pear", kcal: 90, time: "08:00" });
  });

  it("folds an edit of a sent add into it, marked changed, so copies carry it and the answer edits the entry", () => {
    const sent = sendFirst([add("a", "16:00"), add("b", "18:40")]);
    let ops = queuePatch(sent, localId("a"), { kcal: 250 }, row(localId("a"), "16:00", { idempotencyKey: "a", kcal: 250 }));
    ops = queuePatch(ops, localId("a"), { time: "17:00" }, row(localId("a"), "17:00", { idempotencyKey: "a", kcal: 250 }));
    expect(ops).toHaveLength(2);
    expect(ops[0]).toMatchObject({ kind: "add", sent: true, changed: true, body: { kcal: 250, time: "17:00" } });
    expect(queueCopy(ops, localId("a"), "n", date, "Europe/Oslo", ops[0].entry)?.at(-1)).toMatchObject({ kind: "add", key: "n", body: { kcal: 250, time: "17:00" } });
    const answered = answerCreate(ops, "a", made("s5"));
    expect(answered).toMatchObject([{ kind: "patch", id: "s5", entry: { id: "s5", kcal: 250 } }, ops[1]]);
    expect(answered[0]).toMatchObject({ body: { name: localId("a"), kcal: 250, protein: 1, fat: 1, carbs: 1, localDate: date, timeZone: "Europe/Oslo", time: "17:00" } });
    expect(answerCreate(sent, "a", made("s5"))).toEqual(sent.slice(1));
  });

  it("turns a changed food add into an amount edit", () => {
    const food: OutboxOp<Row> = {
      kind: "add",
      key: "f",
      sent: true,
      changed: true,
      body: { idempotencyKey: "f", localDate: date, timeZone: "Europe/Oslo", time: "08:00", kcal: 1, protein: 1, fat: 1, carbs: 1, foodId: "food", amount: 40, unit: "g" },
      entry: row(localId("f"), "08:00", { idempotencyKey: "f" }),
    };
    expect(answerCreate([food], "f", made("s7"))[0]).toMatchObject({ kind: "patch", id: "s7", body: { amount: 40, unit: "g", localDate: date, timeZone: "Europe/Oslo", time: "08:00" } });
  });

  it("queues a delete of a sent add behind it; undo takes the delete back, or puts the add back once it left the queue", () => {
    const sent = sendFirst([add("a", "16:00"), add("b", "18:40")]);
    const removed = queueDelete(sent, sent[0].entry);
    expect(removed.undo).toEqual(sent.slice(0, 1));
    expect(removed.ops.map((op) => op.kind)).toEqual(["add", "add", "delete"]);
    expect(removed.ops[2]).toMatchObject({ id: localId("a") });
    expect(queueRestore(removed.ops, sent[0].entry, removed.undo)).toEqual(sent);
    const answered = answerCreate(removed.ops, "a", made("s5"));
    expect(queueRestore(answered, { ...sent[0].entry, id: "s5" }, removed.undo)).toEqual(sent.slice(1));
    expect(queueRestore(dropCreate(removed.ops, "a"), sent[0].entry, removed.undo)).toEqual([sent[1], sent[0]]);
  });

  it("drops a sent add the server refused on delete, as an unsent one", () => {
    const refused = markFailed(sendFirst([add("a", "16:00")]), "a", "Food not found.");
    expect(queueDelete(refused, refused[0].entry)).toEqual({ ops: [], undo: refused });
    expect(queuePatch(refused, localId("a"), { kcal: 250 }, row(localId("a"), "16:00", { idempotencyKey: "a", kcal: 250 }))).toMatchObject([{ kind: "add", body: { kcal: 250 } }]);
  });

  it("marks only the create or delete that goes out, once", () => {
    const ops = sendFirst([add("a", "16:00"), add("b", "18:40")]);
    expect(ops.map((op) => op.kind === "add" && op.sent)).toEqual([true, undefined]);
    expect(markSent(ops, ops[0])).toBeNull();
    const entry = row("s1", "08:00");
    const patch: OutboxOp<Row> = { kind: "patch", id: "s1", body: { kcal: 200 }, entry };
    const restore: OutboxOp<Row> = { kind: "restore", id: "s1", entry };
    expect(markSent([patch], patch)).toBeNull();
    expect(markSent([restore], restore)).toBeNull();
  });

  it("replaces an add with the same key instead of queueing it twice", () => {
    const ops = queueCreate([add("a", "16:00")], add("a", "16:30") as never);
    expect(ops).toHaveLength(1);
    expect(ops[0].entry.time).toBe("16:30");
  });
});

describe("outbox overlay", () => {
  it("shows the day as it will be once sent, with every touched row marked", () => {
    const server = [row("s1", "08:00"), row("s2", "12:00"), row(localId("stale"), "13:00")];
    const ops: OutboxOp<Row>[] = [
      add("a", "16:00"),
      { kind: "patch", id: "s1", body: { kcal: 300 }, entry: row("s1", "08:00", { kcal: 300 }) },
      { kind: "delete", id: "s2", entry: server[1] },
      add("other-day", "10:00", { localDate: "2026-11-20" }),
    ];
    const shown = overlay(server, date, markFailed(ops, "a", "Food not found."));
    expect(shown.map((entry) => [entry.id, entry.queued, entry.kcal])).toEqual([
      ["s1", "waiting", 300],
      [localId("a"), "failed", 100],
    ]);
    expect(shown[1].queuedNote).toBe("Food not found.");
  });

  it("does not show an add twice once the server has it", () => {
    const shown = overlay([row("s5", "16:00", { idempotencyKey: "a" })], date, [add("a", "16:00")]);
    expect(shown.map((entry) => entry.id)).toEqual(["s5"]);
  });

  it("moves an entry edited onto another day", () => {
    const moved = row("s1", "08:00", { localDate: "2026-11-18" });
    const ops: OutboxOp<Row>[] = [{ kind: "patch", id: "s1", body: { localDate: "2026-11-18" }, entry: moved }];
    expect(overlay([row("s1", "08:00")], date, ops)).toEqual([]);
    expect(overlay([], "2026-11-18", ops).map((entry) => entry.id)).toEqual(["s1"]);
  });

  it("brings back a restored entry", () => {
    const entry = row("s1", "08:00");
    expect(overlay([], date, [{ kind: "restore", id: "s1", entry }])).toEqual([{ ...entry, queued: "waiting", queuedNote: undefined }]);
  });
});

describe("outbox summary", () => {
  it("counts entries, not requests, and keeps refused adds apart", () => {
    const ops: OutboxOp<Row>[] = markFailed([
      add("b", "18:40"),
      add("a", "16:00"),
      { kind: "patch", id: localId("x"), body: {}, entry: row(localId("x"), "09:00") },
      { kind: "patch", id: "s1", body: { kcal: 1 }, entry: row("s1", "08:00") },
      { kind: "delete", id: "s1", entry: row("s1", "08:00") },
      add("x", "09:00"),
    ], "x", "Food not found.");
    expect(summarize(ops)).toEqual({ waiting: 4, failed: 1, addedAt: ["16:00", "18:40"] });
  });

  it("leaves a sent add deleted since out of the add times, while its delete waits", () => {
    const sent = sendFirst([add("a", "16:00"), add("b", "18:40")]);
    expect(summarize(queueDelete(sent, sent[0].entry).ops)).toEqual({ waiting: 2, failed: 0, addedAt: ["18:40"] });
  });
});
