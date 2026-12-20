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

The model was last confirmed against the code at the **sync commit `f117039`** (2026-12-20). To see what has changed since then, committed or not:

```sh
git diff --stat f117039 -- frontend/src/lib/outbox.ts frontend/src/state/outbox.ts frontend/src/state/log.ts frontend/src/state/dayLists.ts frontend/src/state/connection.ts frontend/src/state/sync.ts frontend/src/api.ts backend/GymBro.Api/Endpoints/LogEntryEndpoints.cs
```

Any change to a function in the coverage record below means the model needs another look. Changes elsewhere in `state/log.ts` (totals, targets, the day cache) and in `api.ts` (everything but `listLogEntries`) do not.

### Coverage record

Each action in `LogOutbox.tla` has a comment that names the code it stands for.

| Model | Code |
|---|---|
| `QueuePatch`, `QueueRestore`, `RewriteId`, `DropCreate`, `Answer`, `SettleAll`, `Overlay`, `Held`, `NextAt`, `SentAdd` | `lib/outbox.ts`: `queuePatch`, `queueRestore`, `rewriteId`, `dropCreate`, `answerCreate`, `settle`, `overlay`, `isHeld`, `nextToSend`, `mayBeOnServer` |
| `YouAdd` | `state/log.ts`: `saveQuickAdd` → `queueAdd`; `lib/outbox.ts`: `queueCreate` |
| `YouAddDirect`, `DirectAnswerLost`, `direct` | `state/log.ts`: `saveQuickAdd`'s direct `addLogEntry` and the `await` on it. Its `notNow` catch calls `queueAdd(input, true)`, which queues nothing when `serverIdOf` already knows the key |
| `YouEdit` | `state/log.ts`: `updateFoodAmount`/`updateQuickAdd` → `patchOrQueue` → `queueChange` |
| `YouDelete` | `state/log.ts`: `removeEntries` → `dropEntries` → `queueRemoval`; `lib/outbox.ts`: `queueDelete` (its `undo` keeps a local entry's ops) |
| `YouUndo`, `UndoId` | `state/log.ts`: `deletedToast` Undo → `undoDeletes` → `putBack` (the `item.queued` path); `state/outbox.ts`: `serverIdOf` |
| `DayLoads` | `state/dayLists.ts`: `dayList` keeps the list it gets; `state/log.ts`: `loadToday` after its generation check, and `showCached` (from `loadDay`, which `reloadShown` and the day pager call: first for a kept day, then after its `viewGeneration` check) → `withQueue`; `state/outbox.ts`: `settleOps` (puts every keyed row it gets in `serverIds`, the model's `renamed`). A dropped load (a newer one of its kind started) and `prefetchDay` show and settle nothing: `dayList` only keeps the list they get, as in `DayLoadLands` then `DayLoadDropped`. A day shown from `dayCache` is out of scope: unlike the kept list, it doesn't follow answers heard since (#403) |
| `DayLoadFails` | `state/log.ts`: `loadToday`'s catch |
| `DayLoadsKept`, `kept`, `ShowFrom` | `state/dayLists.ts`: `dayList` gives back the kept list when the server can't be reached (after the writes queued before it), and `heardRows`/`heardDeleted` change it for every answer the phone hears; `state/log.ts`: `loadToday` and `loadDay` show it with nothing in between |
| `DayLoadReadsKept`, `DayLoadShowsRead`, `readKept` | `state/dayLists.ts`: `dayList`'s catch stamps the kept list it reads with `newest` at that moment (`asOf`), so `outdated` is true once a list is kept or an answer heard after the read. `state/log.ts`: `loadToday` checks `outdated` right after the read, and `loadDay` after `fetchDay`'s targets and day status, and each asks again for the list only. The steps that stale `slow` drop `readKept` (`NoRead`) |
| `DayLoadAsked`, `DayListTaken`, `DayLoadLands`, `DayLoadShown`, `DayLoadDropped`, `DayListLost`, `slow`, `Staled` | `state/dayLists.ts`: `dayList` and its `asOf`/`newest` clock: a list asked before an answer was heard for its day, or before a list asked later was kept, is asked again, not kept; a list whose request or answer is lost gives back the kept list. `state/log.ts`: `loadToday`, and `loadDay` after `fetchDay`'s targets and day status, check `outdated` after their last `await` and ask again instead of showing an out-of-date list (`DayLoadShown`); each drops its own older answers (`generation`, `viewGeneration`), as in `DayLoadDropped`. `LogEntryEndpoints.cs`: `List` takes the rows when the request arrives |
| `SendStarts`, `SendPicks`, `SendEnds` | `state/outbox.ts`: `sendQueued` (the lock, `outbox.ops = read()`; null when no pass ran), `sendAll` (`markSent` before a create or a delete goes out, then the marked op is taken again, since `sendOne` removes by identity) |
| `ServerTakes` | `LogEntryEndpoints.cs`: `Add` (a repeated key returns its row, even a deleted one), `Edit` (404 on a deleted row), `Delete` (a deleted row is answered as it is), `Restore` (any of the caller's rows) |
| `AnswerArrives`, `FinishCreate` | `state/outbox.ts`: `sendOne` (`row !== op` removal; `heardRows` for an edit or a restore, `heardDeleted` for a delete, a 404 too), `finishCreate` (`answerCreate`, fills `serverIds`, `heardRows`, calls the `created` hook), `sendAll`'s catch for a refused change; `state/log.ts`: `followServerIds`, the `created` hook, which gives rows shown under the local id the server id |
| `AnswerLost` | `state/outbox.ts`: `sendAll` stops on `ServerUnreachable`; `state/connection.ts`: `noteNoAnswer` |
| `ServerAnswersAgain`, `ConnectionDrops` | `state/connection.ts`: `noteAnswer`, `noteNoAnswer`; `state/sync.ts`: `whenBack` → `catchUp` |

Move the sync commit forward only after you have checked that every row still describes its code at the new commit. A passing check does not show that. It only means the model is consistent with itself.

## Run the check

```sh
formal/log-outbox/check.sh                       # every config, about 26 min
formal/log-outbox/check.sh Baseline.cfg          # one config (the path is relative to formal/log-outbox)
```

The check needs Docker, which runs a pinned Java image, or Java 11+ on PATH. On the first run it downloads TLC 1.8.0 into `formal/log-outbox/.tools/` and checks its sha256. Each config's first line says what the config must do:

- `Baseline.cfg`: `\* expect: holds`. This is the promise with every known finding switched off.
- `findings/*.cfg`: `\* expect: <Property>`. Each one turns on one known finding (`Races = {"<name>"}`), which must still break that property. There are none at the moment.

The script prints one row per config and exits 1 if any config did something other than what it expects. TLC's full output for each config is in `formal/log-outbox/out/<name>.txt`. Each finding config runs on one worker, so TLC reports the shortest path to the break.

**Bounds of `Baseline.cfg`:** 2 entries added on the phone, 1 entry already on the server, 2 values, 6 user actions and 2 lost requests or answers. Checking this explores about 74 million distinct states in about 26 min. While you iterate, run a copy with `MaxActs = 4` (about 4.6 million distinct states, about 4 min on the one worker `check.sh` gives it), then the full `Baseline` once before you commit. A deeper run (`MaxActs` 7) takes a few times longer. A pass says nothing about longer runs.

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

- **Object identity matters.** `sendOne` removes its op with `row !== op`. In the model, `cur` marks the one object `sendOne` is waiting on. Every spread in the code makes a new object, so the matching model step must set `cur` to FALSE. Examples of such spreads: `{ ...last, body }` in `queuePatch`, `rewriteId`, and `outbox.ops = read()` in `sendQueued`.
- **`sent` is real on a create and a delete, and a ghost elsewhere.** On an add it is `CreateOp.sent`, which `queuePatch` (to mark the add `changed`) and `queueDelete` read. On a delete it is the delete's `sent`, which `queueRestore` reads: Undo takes back only a delete that hasn't gone out, and queues a restore behind one that has. On a patch or a restore it only records that the op went out. `changed` is the add's `changed`, which `answerCreate` reads. `renamed` is `serverIds` in `state/outbox.ts`.
- **The model can't see why edits fold.** An edit of a sent add folds into the add instead of queueing as its own patch. Both pass `Baseline`, because the model has no copies and no refused adds. The fold is what lets a copy, a move and Save on a refused add carry the edit, and the Vitest replays in `outboxFindings.test.ts` check those. An edit of a queued copy folds into the copy's `patch` the same way, and `answerCreate` turns a copy with a `patch` into an edit of the entry. On an add, `answerCreate` still reads only `changed`.
- **A day load can happen at any moment in the model.** The code's triggers are not modeled: `sendQueue` skips its reload when no pass ran (one was already running, another tab held the queue, or nothing could go) or when nothing was answered and the app is offline, plus `whenBack` → `catchUp` and opening a day. Vitest checks `sendQueue`'s rules in the "a retry that can't reach the server", "a retry the server answers with an error" and "a change made while the queue is sending" replays.
- **A dropped day load must change nothing, and a shown one must settle.** `fetchDay` only fetches, and `dayList` under it only keeps the list (`DayLoadLands`, then `DayLoadDropped`). `showCached` settles from the server rows it shows, and `loadToday` settles after its `generation` check, so a load the day pager swiped past, or a prefetch, never answers an add whose row it doesn't show. A kept day the pager shows before its fresh list must settle too: without it, a delete or `changed` edit under `local:<key>` has no row to land on, so the deleted entry shows, or the old numbers (the "shown from the cache" replays). `showCached` skips rows under a `local:` id, which `rememberViewed` keeps: settling from one would answer the add with its own local id and drop it unsent. If a change lets one touch the queue or `serverIds`, give it a step that does that and leaves `rows` alone: settling in `fetchDay` broke `ScreenMatches` in 5 steps that way (add online, the dropped load, answer lost: the entry is on the server but not on screen). Vitest checks it in the "when a dropped day load saw it" replays.
- **A day list is four steps, and `DayLoads` is the short form.** `dayList` awaits the list, and `loadDay` then awaits the day's targets and status, so `DayLoadAsked` (asked), `DayListTaken` (the server takes its rows), `DayLoadLands` (the answer reaches the phone and is kept) and `DayLoadShown` (`loadToday` or `loadDay` shows it) are separate, and changes and answers can land between them. Shown in the same step as it lands, the model missed an answer heard while the targets were on their way: without the `outdated` check, `ScreenMatches` breaks in 8 steps (a list asked and taken, a direct add made, the list lands, a newer list shows the entry, the add's answer is lost, the older list shows). `DayLoads` is the same load with nothing in between. A list is out of date (`stale`) when the phone heard an answer for the day after asking it, or kept a list asked later: `Staled` in `AnswerArrives` and `DayLoads` is `dayList`'s `newest`. A change whose answer was lost doesn't stale a list: the phone didn't hear it, its op stays queued, and `withQueue` shows it on any list. If a change adds a way for the phone to hear from the server, mark it in the model the same way, or a late list can hide what it heard. The split took `Baseline` from 2.4 million to 39 million distinct states, and its run from 35 s to about 10 min.
- **A kept list read without a server is two steps too.** `dayList`'s catch reads the kept list (`DayLoadReadsKept`): it awaits the writes and the store. `loadToday` shows it next, and `loadDay` once `fetchDay`'s targets and status are back (`DayLoadShowsRead`). A list asked before the read can land and show in between. Stamped with when it was asked, not with what it holds, the read showed after that newer list and hid an add the newer list had answered: when `DayLoadLands` doesn't drop `readKept`, `ScreenMatches` breaks in 9 steps (the read, a direct add, a list asked, the add's answer lost, the list taken and kept, Today shows it from the kept list and settles the add, the read shows). `DayLoadsKept` is the short form, with nothing in between. Every step that stales `slow` drops `readKept`, and so does `DayLoadLands`, so a read the model still holds equals `kept`; keep its rows anyway, or a step that forgets to drop it shows the current list and the model can't see the bug. An out-of-date read is dropped at once rather than kept as stale, because no load shows one: a `MaxActs` 4 run checks 4.6 million distinct states that way, and 10.5 million with stale reads kept with their rows. The two steps took `Baseline` from 39 million to 78 million distinct states, and its run from about 10 min to about 26 min.
- **A direct add is two steps.** `saveQuickAdd` awaits `addLogEntry`, so `YouAddDirect` (the server makes the entry) and `DirectAnswerLost` (the catch queues it) are separate, and a day load can land between them. As one step, the model missed that this load already shows the entry and the catch added a second row. The split is why `Baseline` went from about 990k to 2.3 million distinct states. Putting every keyed row in `renamed` adds none. Letting Undo follow a sent delete (#388) took it to 2.7 million, and renaming shown rows (#389) back to 2.4 million.
- **Await points.** A model step is everything the code does between two `await`s. If a change adds or removes an `await` in a covered function, split or merge the matching actions.
- **The server's rules come from `LogEntryEndpoints.cs`.** If `Add`, `Edit`, `Delete`, `Restore` or `List` changes how it treats a deleted row or a repeated idempotency key, change `ServerTakes` or `LiveRows`.

## Update the model for an intended change

1. Read the diff of the covered functions.
2. Change the matching actions and helpers, and keep each comment naming its code. Add a row to the coverage record for any new function.
3. Run `formal/log-outbox/check.sh` and read the results with `/statechart`.
4. If the change fixes a finding, follow "A finding config now holds" above.
5. Once every row of the coverage record matches the code, move the sync commit in this file to the new commit.

## Known findings

None. The code at the sync commit keeps the promise within the bounds. A new finding gets three things (see "A real bug or a modeling error?"):

- a `Races` name that gates its first step in the model;
- configs in `findings/`;
- an `it.fails` replay in `frontend/tests/outboxFindings.test.ts`.

Fixed: `lost-add-answer`, `load-during-add` and `undo-after-delete-during-add`, by `CreateOp.sent`, the add's `changed`, `answerCreate` and `serverIds`. A direct add or copy whose answer was lost is queued as sent, or not at all when a day load during the call already brought it (`settleOps` keeps every keyed row's server id). `sendQueue` reloads after any pass made online, even one whose first answer was an error, and not when no pass ran, so a list asked mid-pass can't bring back what the pass then deleted. Only a day that is shown settles the queue, a kept one included. `undo-of-sent-delete` (#388), by a delete's `sent`: Undo of a delete that went out, while its answer is on its way or after it was lost, queues a restore behind it instead of taking it back. `stale-local-id` (#389), by `followServerIds`: when an add is answered, by a send or a day load, the rows shown under its `local:<key>` id take the server id, so an edit, a delete or an offline day load in the moment before the day reloads goes to the entry. `kept-list` (#390) and `late-list` (#383), by `state/dayLists.ts`: a day loaded while the server can't be reached shows the newest list with every answer heard since, instead of the last list as it came, and a list asked before an answer was heard for its day, or before a list asked later was kept, is asked again instead of shown. So is a kept list read without a server, once a list is kept or an answer heard after the read. Their replays are plain `it`s.

## What it does not cover

These are outside the model. A pass says nothing about them:

- **Copies:** copy ops (`queueCopy`, Copy to) and Move to. A queued copy keeps its own edits in `patch`. A copy of a queued copy copies the same server entry with that `patch`, queued right behind it (`queueCreate`'s `at`), so it copies the entry as the first copy will find it. A copy of a refused copy goes at the end instead, because what is behind a refused copy sends first. `queuePatch` doesn't fold an edit into an earlier edit of the entry when a copy of it is queued in between. Vitest replays a copy and a move of an entry edited after its add went out, a direct copy or move whose answer was lost, with or without a day load during it, an edited queued copy that is copied or moved, or saved after a refusal (#382, `copy-edit`), and a copy of a queued copy after the original was moved or edited, an edit of the original before and after a copy, and a copy of a refused copy behind an Undo (#384, `copy-chain`). A copy that may find its source changed by the time it goes is marked `asShown`: a copy of a refused copy (`queueCopy`), a copy of such a copy, and a deleted queued copy put back by Undo (`queueRestore`). It goes ahead of any queued delete of its source (`queueFound`). When the server has made it, `answerCreate` sends the difference between its row (`op.entry`, which `queuePatch` keeps current, so its own edits are in it) and what the server made (`backToShown`), instead of its `patch`: a quick add's numbers, otherwise the amount in its unit, or the weight in grams when the units differ, even at the same weight, because the server's `ScaleStored` refuses to turn grams back into a count. Its row then reads grams, so an edit made before that edit goes is in grams too, and an edit sheet open on it moves an amount in pieces to grams (`useFoodAmount`'s `watch`; #396, `restored-copy-sheet`). Vitest replays these with a fake server that scales like `ScaleStored`, including a copy edited into pieces and an edit made before the catch-up goes, with the original saved at another weight or at the same weight (#387, `copy-refused`; #385, `copy-undo`). The server's `Copy` takes the caller's deleted rows too, so a copy whose source was deleted on the server before it went out is still made, with the values the source had (#392, the `copy-gone` replays). Only a missing row is refused now.
- **Row marks:** "waiting" and "couldn't send" on a row. `putBack` shows "waiting" only while a change is queued for the entry; Vitest replays Undo of a delete whose sent add a day load answered (#397, `undo-mark`).
- **Refused adds:** `markFailed`, `sendAll` dropping a refused add that has a delete queued behind it, Undo putting that add back from `undo`, `resendAsQuickAdd`, and any 4xx other than a 404. Vitest replays the drop, the Undo and Save on a refused add.
- **Direct online calls:** a direct add that succeeds, the `patchOrQueue` and `dropEntries` paths that call the server directly when nothing is queued, and `putBack`'s `restoreLogEntry`. Only a direct add whose answer is lost is in the model, split at its `await`. A direct delete whose answer is lost is queued as sent (`queueRemoval(entry, true)`), so Undo queues a restore behind it; Vitest replays it (#388).
- **Two tabs:** each tab's own queue in memory, the `storage` event, and `navigator.locks`. `serverIds` lives in one tab's memory, so an Undo in another tab can't follow an add's server id. The tabs share kept day lists but not `dayLists.ts`'s `newest` clock, so a list another tab asked before this tab heard an answer can replace the kept list (#400).
- **Lists taken out of order:** `newest` orders day lists by when they were asked, and the model has one list on its way at a time. Two lists of a day that the server takes in the other order can leave the older one shown and kept (#400). A day load during a send pass asks again for almost every answer (#401).
- **Rows held from before an add was answered:** an open sheet, a selection, the Group sheet's rows, the Copy sheet's rows and keys, kept days, and a Move's Undo. `followServerIds` renames the ones in `ui` and the day cache, and shows the renamed rows with the queue on top again (a copy's set-back is queued under the server id). `updateFoodAmount`, `updateQuickAdd`, `dropEntries` and `copySelected` pass the id through `serverIdOf`, and `copySelected` finds a key the Copy sheet made under the local id. `settle` moves a change an older version left under a `local:<key>` id with no add before it; the model has no such state. Vitest replays each (#389, `stale-local-id`).
- **The app itself:** an app restart in the middle of a send, the day cache (`dayCache`, `showCached`; it doesn't follow answers heard since, #403), entries on other dates, and the retry timers in `state/connection.ts`. The model has one day and one kept list. Vitest checks that a kept list, with what was heard since, carries over a restart, and that each place the phone hears an answer (a direct call or a send) keeps it in step (`dayLists.test.ts`, the `kept-list` replays). `heardRows` files a row under the day it names; the app never edits an entry's date, so no row moves between kept lists.
- **Other queues:** workout logs, rests, and the set, food and exercise pickers.
- **One number per entry:** `val` stands in for every field.
