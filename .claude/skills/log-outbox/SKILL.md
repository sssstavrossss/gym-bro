---
name: log-outbox
description: Model-check the offline food log outbox with TLA+/TLC. Use when a change touches how queued food log changes are made, sent, settled, undone or shown (frontend/src/lib/outbox.ts, frontend/src/state/outbox.ts, the queue parts of frontend/src/state/log.ts, state/connection.ts, or the add/edit/delete/restore/list rules in LogEntryEndpoints.cs), or when asked whether offline logging can lose or double an entry.
---

# Log outbox model check

Food log changes made while the server can't be reached wait in a queue on the phone (`outbox.ops`, kept in localStorage) and go out in order later. `formal/log-outbox/LogOutbox.tla` models that queue, the sender, the server's rules and the user's taps, and TLC checks every order of those steps within the bounds below.

**The promise.** Once the queue has gone out, the server holds exactly the entries the user expects: none lost, none doubled, nothing deleted coming back, each with the value the user last saw.

**The harm.** A logged meal silently disappears from the day's calories, or a deleted one keeps counting.

The model checks four properties. They are at the bottom of `LogOutbox.tla`:

| Property | Plain meaning |
|---|---|
| `ServerMatches` | When the queue is empty and nothing is on its way, the server matches what the user expects. This covers every entry except one that a "couldn't send" toast named. |
| `NothingStuck` | When nothing more can be sent, the queue is empty. |
| `ScreenMatches` | At every moment, the open day shows exactly the entries the user kept. |
| `OneRowEach` | No entry shows twice, once under `local:<key>` and once under its server id. |

The tool is TLA+ with the TLC model checker. The question is about the order of events: taps, sends, answers, lost answers and day loads. A model checker tries every order. Tests only try the orders someone wrote down.

## Does your change touch the verified code?

The model was last confirmed against the code at the **sync commit `9e4d352`** (2026-12-19). To see what has changed since then, committed or not:

```sh
git diff --stat 9e4d352 -- frontend/src/lib/outbox.ts frontend/src/state/outbox.ts frontend/src/state/log.ts frontend/src/state/connection.ts frontend/src/state/sync.ts backend/GymBro.Api/Endpoints/LogEntryEndpoints.cs
```

Any change to a function in the coverage record below means the model needs another look. Changes elsewhere in `state/log.ts` (totals, targets, the day cache) do not.

### Coverage record

Each action in `LogOutbox.tla` has a comment that names the code it stands for.

| Model | Code |
|---|---|
| `QueuePatch`, `QueueRestore`, `RewriteId`, `DropCreate`, `SettleOne`/`SettleAll`, `Overlay`, `Held`, `NextAt` | `lib/outbox.ts`: `queuePatch`, `queueRestore`, `rewriteId`, `dropCreate`, `settle`, `overlay`, `isHeld`, `nextToSend` |
| `YouAdd` | `state/log.ts`: `saveQuickAdd` → `queueAdd`; `lib/outbox.ts`: `queueCreate` |
| `YouEdit` | `state/log.ts`: `updateFoodAmount`/`updateQuickAdd` → `patchOrQueue` → `queueChange` |
| `YouDelete` | `state/log.ts`: `removeEntries` → `dropEntries` → `queueRemoval`; `lib/outbox.ts`: `queueDelete` |
| `YouUndo` | `state/log.ts`: `deletedToast` Undo → `undoDeletes` → `putBack` (the `item.queued` path) |
| `DayLoads` | `state/log.ts`: `loadToday`, `fetchDay` (from `loadDay`, `reloadShown`) → `settleQueue`, `withQueue` |
| `DayLoadFails` | `state/log.ts`: `loadToday`'s catch |
| `SendStarts`, `SendPicks`, `SendEnds` | `state/outbox.ts`: `sendQueued` (the lock, `outbox.ops = read()`), `sendAll` |
| `ServerTakes` | `LogEntryEndpoints.cs`: `Add` (a repeated key returns its row, even a deleted one), `Edit` and `Delete` (404 on a deleted row), `Restore` (any of the caller's rows) |
| `AnswerArrives`, `FinishCreate` | `state/outbox.ts`: `sendOne` (`row !== op` removal), `finishCreate`, `sendAll`'s catch for a refused change |
| `AnswerLost` | `state/outbox.ts`: `sendAll` stops on `ServerUnreachable`; `state/connection.ts`: `noteNoAnswer` |
| `ServerAnswersAgain`, `ConnectionDrops` | `state/connection.ts`: `noteAnswer`, `noteNoAnswer`; `state/sync.ts`: `whenBack` → `catchUp` |

Move the sync commit forward only after you have checked that every row still describes its code at the new commit. A passing check does not show that. It only means the model is consistent with itself.

## Run the check

```sh
formal/log-outbox/check.sh                       # every config, about 20 s
formal/log-outbox/check.sh Baseline.cfg          # one config (the path is relative to formal/log-outbox)
```

The check needs Docker, which runs a pinned Java image, or Java 11+ on PATH. On the first run it downloads TLC 1.8.0 into `formal/log-outbox/.tools/` and checks its sha256. Each config's first line says what the config must do:

- `Baseline.cfg`: `\* expect: holds`. This is the promise with every known finding switched off.
- `findings/*.cfg`: `\* expect: <Property>`. Each one turns on one known finding (`Races = {"<name>"}`), which must still break that property.

The script prints one row per config and exits 1 if any config did something other than what it expects. TLC's full output for each config is in `formal/log-outbox/out/<name>.txt`. Each finding config runs on one worker, so TLC reports the shortest path to the break.

**Bounds of `Baseline.cfg`:** 2 entries added on the phone, 1 entry already on the server, 2 values, 6 user actions and 2 lost requests or answers. Checking this explores about 670k distinct states in about 12 s. Raise `MaxActs` to 7 for a deeper run (about 1.7M states, about 35 s). A pass says nothing about longer runs.

The replays of the findings on the real code are Vitest tests:

```sh
cd frontend && npx vitest run tests/outboxFindings.test.ts
```

## Read the results

Read every result with the pstack `/statechart` skill on `formal/log-outbox/LogOutbox.tla` and the config in question:

- **A break:** it gives the shortest path that breaks the property, step by step in plain words.
- **A pass:** it draws a chart of how the outbox moves between states.

Give it `formal/log-outbox/view.mjs` as its view. The view labels each state with its queue and with what is on its way, and labels each step in plain words. Example: "you delete new entry A".

To tell what a path means, read the action names and the comment above each action in the `.tla` file. Each comment names the function behind the action.

## A real bug or a modeling error?

**`Baseline` breaks.** Walk the path one step at a time. For each step, open the code that the action's comment names and ask: can the real code take this step, in this order, from this state?

- **Some step can't happen in the code. This is a modeling error.** For example, the model lets the user tap a row the screen doesn't show. Or it splits into two steps what the code does without an `await` between them. Or it treats a new object as the same one. Fix the model, and write in the comment why the code rules the step out.
- **Every step can happen. This is a real bug.** Replay it in `frontend/tests/outboxFindings.test.ts` with the fake server, as an `it.fails` test. First run it as a plain `it` and check that it fails on an expect after its last step. Then report it to the user as a finding, in the code's terms. Fix the product code only if the user asks.
  - To keep `Baseline` useful, add a `Races` name for the bug's root cause. Gate the step where the phone first loses track, the way the existing `"... \in Races"` lines do.
  - Add `findings/<name>.cfg` with `\* expect: <Property>`.
  - Add a row to Known findings below.
  - Never weaken a property, drop an action or shrink the bounds to make `Baseline` pass.

**A finding config now `holds`.** The bug may be fixed. Its replay in `outboxFindings.test.ts` will say so: `it.fails` reports a failure once the bug is gone.

- **The replay still shows the bug.** The model has drifted from the code. Fix the model.
- **The bug is fixed.** Make these changes:
  - delete the gate lines for its `Races` name in the model;
  - delete its config files;
  - turn its replay into a plain `it`;
  - remove its row from Known findings;
  - run the check again.

**`error`.** TLC could not parse or evaluate the model. Read `out/<name>.txt`.

### Modeling traps in this code

- **Object identity matters.** `sendOne` removes its op with `row !== op`, and `finishCreate` checks `current !== op`. In the model, `cur` marks the one object `sendOne` is waiting on. Every spread in the code makes a new object, so the matching model step must set `cur` to FALSE. Examples of such spreads: `{ ...last, body }` in `queuePatch`, `rewriteId`, and `outbox.ops = read()` in `sendQueued`.
- **`tried` and `during` are ghosts.** They record history for the `Races` gates and for nothing else. No code reads them.
- **Await points.** A model step is everything the code does between two `await`s. If a change adds or removes an `await` in a covered function, split or merge the matching actions.
- **The server's rules come from `LogEntryEndpoints.cs`.** If `Add`, `Edit`, `Delete`, `Restore` or `List` changes how it treats a deleted row or a repeated idempotency key, change `ServerTakes` or `LiveRows`.

## Update the model for an intended change

1. Read the diff of the covered functions.
2. Change the matching actions and helpers, and keep each comment naming its code. Add a row to the coverage record for any new function.
3. Run `formal/log-outbox/check.sh` and read the results with `/statechart`.
4. If the change fixes a finding, follow "A finding config now holds" above.
5. Once every row of the coverage record matches the code, move the sync commit in this file to the new commit.

## Known findings

The code at the sync commit breaks the promise in five ways. Each finding has three things:

- a `Races` name that gates its first step in the model;
- configs in `findings/`;
- an `it.fails` replay in `frontend/tests/outboxFindings.test.ts`.

1. **`undo-of-sent-delete`: Undo of a delete that already reached the server.** Example:
   1. You delete an entry while offline.
   2. You come back online and the delete goes out.
   3. You tap Undo, either while the delete is on its way or after its answer was lost.

   `queueRestore` takes the queued delete back as if it had never been sent, so no restore is queued. The server keeps the entry deleted while the screen shows it. Breaks `ServerMatches`.
2. **`undo-after-delete-during-add`: Undo after deleting an entry while its add was on its way.** Example:
   1. Your add is on its way.
   2. You delete the entry, and `finishCreate` queues a delete for its new server id.
   3. You tap Undo, which puts back the old add.

   The delete goes out. The add then gets the deleted row back, and `finishCreate` (`row.deletedAt`) or a day load's `settle` drops it. The entry is gone. Breaks `ServerMatches`.
3. **`lost-add-answer`: a change to an entry whose add reached the server but whose answer was lost.** The phone still thinks the entry never reached the server:
   - **A delete** only takes the add out of the queue, so the server keeps the entry.
   - **An edit** merges into the add. The resent add then gets the old row back, and the edit is lost.
   - **Either change during a resend** whose answer is also lost ends the same way.

   Breaks `ServerMatches`.
4. **`load-during-add`: a day load that lands while an add is on its way, after the server already has the entry.** It can happen in the moment before the add's answer arrives, or during the whole resend after an earlier lost answer. Examples of such a load: switching days, or `loadToday`.
   1. `settleQueue` sees the entry in the list and takes the in-flight add out of the queue.
   2. When the add's answer arrives, `finishCreate` finds no add in the queue, reads that as "deleted on the phone while on its way", and queues a delete.

   Your entry is deleted with no action from you. Breaks `ServerMatches`. If you had deleted the entry during the add, the same load also shows it again until the queue drains, which breaks `ScreenMatches`.
5. **`stale-local-id`: changing an entry in the moment after its add went out and before the day reloads.** During that moment the row on screen still has its `local:<key>` id. `followId` moves only the sheet and selection to the new id, not `log.entries`.
   - **A delete** does nothing on the server.
   - **An edit** queues a patch for `local:<key>`, which `isHeld` holds forever. After the next load, `overlay` also shows the entry twice.
   - **An offline load in that moment** hides the entry.

   Breaks `ServerMatches`, `NothingStuck` and `OneRowEach`.

## What it does not cover

These are outside the model. A pass says nothing about them:

- **Copies:** copy ops (`copyOp`, Copy a day) and Move to.
- **Refused adds:** `markFailed`, `resendAsQuickAdd`, and any 4xx other than a 404.
- **Direct online calls:** the `patchOrQueue` and `dropEntries` paths that call the server directly when nothing is queued, and `putBack`'s `restoreLogEntry`.
- **Two tabs:** each tab's own queue in memory, the `storage` event, and `navigator.locks`.
- **The app itself:** an app restart in the middle of a send, the day cache (`dayCache`, `showCached`), entries on other dates, and the retry timers in `state/connection.ts`.
- **Other queues:** workout logs, rests, and the set, food and exercise pickers.
- **One number per entry:** `val` stands in for every field.
