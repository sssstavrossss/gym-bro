----------------------------- MODULE LogOutbox -----------------------------
(***************************************************************************)
(* The offline log outbox: food log changes made while the server can't be *)
(* reached wait in a queue on the phone and go out in order later.         *)
(*                                                                         *)
(* Promise: once the queue has drained, the server holds exactly the       *)
(* entries the user expects (none lost, none doubled, nothing deleted      *)
(* coming back), with the values they last saw.                            *)
(*                                                                         *)
(* Every action names the code it stands for. Files:                       *)
(*   F  = frontend/src/lib/outbox.ts      (queue rules, pure)              *)
(*   S  = frontend/src/state/outbox.ts    (sendQueued, sendOne,            *)
(*        finishCreate, settleOps, serverIdOf)                             *)
(*   L  = frontend/src/state/log.ts       (saveQuickAdd, queueAdd,         *)
(*        queueChange, queueRemoval, putBack, withQueue,                   *)
(*        loadToday/fetchDay)                                              *)
(*   D  = frontend/src/state/dayLists.ts  (dayList, heardRows,            *)
(*        heardDeleted)                                                    *)
(*   B  = backend/GymBro.Api/Endpoints/LogEntryEndpoints.cs                *)
(*        (Add, Edit, Delete, Restore)                                     *)
(*                                                                         *)
(* An entry is named by what it is (a key it was added under, or an entry  *)
(* already on the server). An id is that name plus whether the phone       *)
(* still calls it `local:<key>` (loc = TRUE) or by its server id.          *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    Keys,     \* idempotency keys of entries the user adds while queueing
    Olds,     \* entries already on the server when the model starts
    Vals,     \* the values an entry can be edited to (a stand-in for amount/macros)
    MaxActs,  \* bound on user actions (add, edit, delete, undo)
    MaxDrops, \* bound on requests or answers the network loses
    Races     \* timings with a known finding; the baseline config leaves them out

X == Keys \cup Olds
v0 == CHOOSE v \in Vals : TRUE

Id(x, l) == [ent |-> x, loc |-> l]

VARIABLES
    srv,      \* B: the server's rows, one per entry: made, live (not soft-deleted), val
    ops,      \* F/S: outbox.ops, the queue, in order
    online,   \* connection.offline, negated (state/connection.ts)
    sending,  \* S: outbox.sending, a sendQueued pass is running
    fly,      \* S: the op sendOne awaits: "idle", "req" (not at the server yet), "resp" (server done, answer on its way)
    rows,     \* L: the ids the open day shows (log.entries / viewed.entries)
    undos,    \* L: Removal records behind the "Deleted X · Undo" toast
    want,     \* ghost: what the user expects the server to end up with, per entry
    told,     \* ghost: entries a "couldn't send" toast named (S: result.dropped)
    used,     \* ghost: keys already added
    acts,     \* ghost: user actions so far
    drops,    \* ghost: requests or answers lost so far
    renamed,  \* S: serverIds, the keys whose local id now has a server id
    kept,     \* D: the day's kept list, the rows the phone last heard the server hold
    direct,   \* L: the key of an add saveQuickAdd sent itself, done by the server, its answer not back yet
    slow,     \* D: a day list on its way. st: "req" (not taken yet), "resp" (taken, answer on its way),
              \* "landed" (kept; L: loadToday and loadDay not past their last await yet).
              \* stale: a change was answered, or a list asked later taken, since it was asked.
    readKept  \* D: the kept list read without a server ("read"), its rows in live; L: not shown
              \* yet. A change answered, or a list kept, since drops it.

vars == <<srv, ops, online, sending, fly, rows, undos, want, told, used, acts, drops, renamed, kept, direct, slow, readKept>>

(* One queued op (F: OutboxOp). `cur` is object identity: TRUE only on the *)
(* object sendOne is awaiting. A new object, from a spread like            *)
(* `{ ...last, body }`, starts FALSE. A create's id is always local.        *)
(* `sent` (F: CreateOp.sent and a delete's `sent`) is set on a create or *)
(* a delete before it first goes out, so from then on the server may     *)
(* have the entry, or may have deleted it. On a patch or a restore it is *)
(* a ghost: the op has gone out at least once. `changed` (F: the add's   *)
(* `changed`) marks an add edited after it was sent: the server may hold *)
(* older values.                                                         *)
NewOp(k, x, l, v) == [kind |-> k, ent |-> x, loc |-> l, val |-> v, cur |-> FALSE, sent |-> FALSE, changed |-> FALSE]
NoOp == NewOp("none", CHOOSE x \in X : TRUE, FALSE, v0)
IdleFly == [st |-> "idle", op |-> NoOp, gone |-> FALSE, ok |-> FALSE]

IsCreate(o) == o.kind = "add"                              \* F: isCreate
OpId(o) == Id(o.ent, o.loc)                                 \* F: opEntryId
Held(o) == ~IsCreate(o) /\ o.loc                            \* F: isHeld (no add is refused here)
SendableAt(s) == {i \in 1..Len(s) : ~Held(s[i])}
HasSendable(s) == SendableAt(s) # {}                        \* S: hasSendable
NextAt(s) == CHOOSE i \in SendableAt(s) : \A j \in SendableAt(s) : i <= j   \* F: nextToSend
Queueing == ~online \/ HasSendable(ops)                     \* L: queueing()

At(s, id) == {i \in 1..Len(s) : OpId(s[i]) = id}
LastFor(s, id) == IF At(s, id) = {} THEN 0
                  ELSE CHOOSE i \in At(s, id) : \A j \in At(s, id) : j <= i   \* F: lastFor
CreatesOf(s, k) == {i \in 1..Len(s) : IsCreate(s[i]) /\ s[i].ent = k}
Cut(s, i) == SubSeq(s, 1, i - 1) \o SubSeq(s, i + 1, Len(s))
Fresh(s) == [i \in 1..Len(s) |-> [s[i] EXCEPT !.cur = FALSE]]

(* F: queuePatch. On an add or a patch it changes that op (a new object); *)
(* an add that was sent is marked changed.                                *)
QueuePatch(s, id, v) ==
    LET i == LastFor(s, id) IN
    IF i > 0 /\ s[i].kind \in {"add", "patch"}
    THEN [s EXCEPT ![i] = [@ EXCEPT !.val = v, !.cur = FALSE, !.changed = @ \/ (s[i].kind = "add" /\ s[i].sent)]]
    ELSE Append(s, NewOp("patch", id.ent, id.loc, v))

(* F: queueRestore. A queued delete that hasn't gone out is taken back. A *)
(* local entry whose ops left the queue gets them back; a server entry    *)
(* gets a restore, behind a delete that went out.                         *)
QueueRestore(s, id, undo) ==
    LET i == LastFor(s, id) IN
    IF i > 0 /\ s[i].kind = "delete" /\ ~s[i].sent THEN Cut(s, i)
    ELSE IF id.loc THEN s \o undo
    ELSE Append(s, NewOp("restore", id.ent, id.loc, v0))

(* F: rewriteId(ops, local:k, server id). New objects for the ops it changes. *)
RewriteId(s, k) ==
    [i \in 1..Len(s) |->
        IF ~IsCreate(s[i]) /\ s[i].ent = k /\ s[i].loc
        THEN [s[i] EXCEPT !.loc = FALSE, !.cur = FALSE]
        ELSE s[i]]

(* F: dropCreate. *)
DropCreate(s, k) == SelectSeq(s, LAMBDA o : OpId(o) # Id(k, TRUE))

(* F: answerCreate. The server has the entry: its add leaves the queue, or *)
(* becomes an edit of it when changed, and later ops follow the server id.  *)
Answer(s, k) ==
    LET c == CreatesOf(s, k) IN
    IF c = {} THEN RewriteId(s, k)
    ELSE LET i == CHOOSE i \in c : TRUE IN
         RewriteId(IF s[i].changed THEN [s EXCEPT ![i] = NewOp("patch", k, FALSE, s[i].val)] ELSE Cut(s, i), k)

(* F: settle, for the live rows a day load returned (B: List skips deleted rows). *)
RECURSIVE SettleAll(_, _)
SettleAll(s, ks) ==
    IF ks = {} THEN s
    ELSE LET k == CHOOSE k \in ks : TRUE IN SettleAll(Answer(s, k), ks \ {k})

(* F: overlay. Server rows, then each queued op in order. *)
OverlayStep(r, o) ==
    IF IsCreate(o)
    THEN IF \E l \in BOOLEAN : Id(o.ent, l) \in r THEN r ELSE r \cup {Id(o.ent, TRUE)}
    ELSE IF o.kind = "delete" THEN r \ {OpId(o)}
    ELSE IF OpId(o) \in r THEN r ELSE r \cup {OpId(o)}
RECURSIVE OverlayFrom(_, _, _)
OverlayFrom(r, s, i) == IF i > Len(s) THEN r ELSE OverlayFrom(OverlayStep(r, s[i]), s, i + 1)
Overlay(base, s) == OverlayFrom(base, s, 1)

LiveRows == {Id(x, FALSE) : x \in {y \in X : srv[y].live}}

NoList == [st |-> "none", live |-> {}, stale |-> FALSE]
(* D: a change answered, or a list taken: a list still on its way is out of date. *)
Staled == IF slow.st = "none" THEN slow ELSE [slow EXCEPT !.stale = TRUE]
NoRead == [st |-> "none", live |-> {}]

(* The queued add of a local entry went out at least once: the server may have it. *)
SentAdd(r) == r.loc /\ \E i \in CreatesOf(ops, r.ent) : ops[i].sent
(* S: serverIdOf. The id an undo puts back: the server id once the add was answered. *)
UndoId(u) == Id(u.ent, u.loc /\ u.ent \notin renamed)

Init ==
    /\ srv = [x \in X |-> [made |-> x \in Olds, live |-> x \in Olds, val |-> v0]]
    /\ ops = <<>>
    /\ online = FALSE
    /\ sending = FALSE
    /\ fly = IdleFly
    /\ rows = {Id(e, FALSE) : e \in Olds}
    /\ undos = {}
    /\ want = [x \in X |-> [on |-> x \in Olds, val |-> v0]]
    /\ told = {}
    /\ used = {}
    /\ acts = 0
    /\ drops = 0
    /\ renamed = {}
    /\ kept = {Id(e, FALSE) : e \in Olds}
    /\ direct = {}
    /\ slow = NoList
    /\ readKept = NoRead

(***************************************************************************)
(* The user. Every change goes through the queue (L: queueing() is true,   *)
(* or the id is local), except an add whose direct call loses its answer.  *)
(* Other direct online calls are out of scope.                             *)
(***************************************************************************)

(* L: saveQuickAdd -> queueAdd -> F: queueCreate. *)
YouAdd(k) ==
    /\ acts < MaxActs /\ k \in Keys \ used /\ Queueing
    /\ ops' = Append(ops, NewOp("add", k, TRUE, v0))
    /\ rows' = rows \cup {Id(k, TRUE)}
    /\ want' = [want EXCEPT ![k] = [on |-> TRUE, val |-> v0]]
    /\ used' = used \cup {k}
    /\ acts' = acts + 1
    /\ UNCHANGED <<srv, online, sending, fly, undos, told, drops, renamed, kept, direct, slow, readKept>>

(* L: updateFoodAmount/updateQuickAdd -> patchOrQueue -> queueChange -> F: queuePatch. *)
YouEdit(r, v) ==
    /\ acts < MaxActs /\ r \in rows /\ v # want[r.ent].val
    /\ r.loc \/ Queueing
    /\ ops' = QueuePatch(ops, r, v)
    /\ want' = [want EXCEPT ![r.ent] = [on |-> TRUE, val |-> v]]
    /\ acts' = acts + 1
    /\ UNCHANGED <<srv, online, sending, fly, rows, undos, told, used, drops, renamed, kept, direct, slow, readKept>>

(* L: removeEntries -> dropEntries -> queueRemoval -> F: queueDelete.  *)
(* An entry whose add never went out leaves the queue with its ops. Any *)
(* other entry gets a delete queued, held behind a sent add until the   *)
(* add is answered. For a local entry the undo keeps its ops as they    *)
(* were, to put back if they have left the queue by then.               *)
YouDelete(r) ==
    /\ acts < MaxActs /\ r \in rows
    /\ r.loc \/ Queueing
    /\ LET drop == r.loc /\ ~SentAdd(r)
           undo == IF r.loc THEN SelectSeq(ops, LAMBDA o : OpId(o) = r) ELSE <<>> IN
       /\ ops' = IF drop THEN SelectSeq(ops, LAMBDA o : OpId(o) # r)
                 ELSE Append(ops, NewOp("delete", r.ent, r.loc, v0))
       /\ undos' = undos \cup {[ent |-> r.ent, loc |-> r.loc, val |-> want[r.ent].val, undo |-> undo]}
    /\ rows' = rows \ {r}
    /\ want' = [want EXCEPT ![r.ent].on = FALSE]
    /\ acts' = acts + 1
    /\ UNCHANGED <<srv, online, sending, fly, told, used, drops, renamed, kept, direct, slow, readKept>>

(* L: undoDeletes -> putBack, item.queued -> F: queueRestore; place(entry), *)
(* with the entry's id through S: serverIdOf.                               *)
YouUndo(u) ==
    /\ acts < MaxActs /\ u \in undos
    /\ ops' = QueueRestore(ops, UndoId(u), u.undo)
    /\ rows' = rows \cup {UndoId(u)}
    /\ want' = [want EXCEPT ![u.ent] = [on |-> TRUE, val |-> u.val]]
    /\ undos' = undos \ {u}
    /\ acts' = acts + 1
    /\ UNCHANGED <<srv, online, sending, fly, told, used, drops, renamed, kept, direct, slow, readKept>>

(* L: loadToday/fetchDay online, a list asked and taken at once: D: dayList  *)
(* keeps it, then S: settleOps and withQueue (F: settle, overlay). The list   *)
(* can come back while an add is on its way: settle takes the add off the     *)
(* queue, and finishCreate then finds none. A list still on its way was asked *)
(* before this one, so it is out of date.                                     *)
DayLoads ==
    /\ online
    /\ LET ks == {k \in Keys : srv[k].live /\ CreatesOf(ops, k) # {}}
           s == SettleAll(ops, ks) IN
       /\ ops' = s
       /\ rows' = Overlay(LiveRows, s)
       \* S: settleOps keeps the server id of every keyed row the load brought.
       /\ renamed' = renamed \cup {k \in Keys : srv[k].live}
       /\ kept' = LiveRows
       /\ slow' = Staled
       /\ readKept' = NoRead
    /\ UNCHANGED <<srv, online, sending, fly, undos, want, told, used, acts, drops, direct>>

(* L: settleOps, then withQueue, on a list of server rows. *)
ShowFrom(base) ==
    LET ks == {k \in Keys : Id(k, FALSE) \in base /\ CreatesOf(ops, k) # {}}
        s == SettleAll(ops, ks) IN
    /\ ops' = s
    /\ rows' = Overlay(base, s)
    /\ renamed' = renamed \cup {k \in Keys : Id(k, FALSE) \in base}

(* D: dayList without a server gives back the kept list; L: loadToday or loadDay shows it, nothing in between. *)

DayLoadsKept ==
    /\ ~online
    /\ ShowFrom(kept)
    /\ UNCHANGED <<srv, online, sending, fly, undos, want, told, used, acts, drops, kept, direct, slow, readKept>>

(* L: loadToday's catch, with no kept list: withQueue on the rows already shown (local ones dropped first). *)
DayLoadFails ==
    /\ ~online
    /\ rows' = Overlay({r \in rows : ~r.loc}, ops)
    /\ UNCHANGED <<srv, ops, online, sending, fly, undos, want, told, used, acts, drops, renamed, kept, direct, slow, readKept>>

(* D: dayList asks for a day list whose answer reaches the phone after other steps. *)
DayLoadAsked ==
    /\ online /\ slow.st = "none"
    /\ slow' = [st |-> "req", live |-> {}, stale |-> FALSE]
    /\ UNCHANGED <<srv, ops, online, sending, fly, rows, undos, want, told, used, acts, drops, renamed, kept, direct, readKept>>

(* B: the server takes the list: it returns the rows live now. *)
DayListTaken ==
    /\ slow.st = "req"
    /\ slow' = [slow EXCEPT !.st = "resp", !.live = {x \in X : srv[x].live}]
    /\ UNCHANGED <<srv, ops, online, sending, fly, rows, undos, want, told, used, acts, drops, renamed, kept, direct, readKept>>

(* D: the list lands. Up to date, dayList keeps it. Out of date, it asks again. *)
DayLoadLands ==
    /\ slow.st = "resp"
    /\ IF ~slow.stale
       THEN /\ kept' = {Id(x, FALSE) : x \in slow.live}
            /\ slow' = [slow EXCEPT !.st = "landed"]
            /\ readKept' = NoRead
       ELSE /\ slow' = [st |-> "req", live |-> {}, stale |-> FALSE]
            /\ UNCHANGED <<kept, readKept>>
    /\ UNCHANGED <<srv, ops, online, sending, fly, rows, undos, want, told, used, acts, drops, renamed, direct>>

(* L: loadToday, or loadDay once fetchDay's targets and day status are back.  *)
(* Still up to date (outdated), settleOps and withQueue on its rows. Out of    *)
(* date, the load asks again.                                                 *)
DayLoadShown ==
    /\ slow.st = "landed"
    /\ IF ~slow.stale
       THEN LET ks == {k \in Keys : k \in slow.live /\ CreatesOf(ops, k) # {}}
                s == SettleAll(ops, ks) IN
            /\ ops' = s
            /\ rows' = Overlay({Id(x, FALSE) : x \in slow.live}, s)
            /\ renamed' = renamed \cup (slow.live \cap Keys)
            /\ slow' = NoList
       ELSE /\ slow' = [st |-> "req", live |-> {}, stale |-> FALSE]
            /\ UNCHANGED <<ops, rows, renamed>>
    /\ UNCHANGED <<srv, online, sending, fly, undos, want, told, used, acts, drops, kept, direct, readKept>>

(* L: the load was dropped since (the pager swiped past), or was a prefetch:   *)
(* the list stays kept, and nothing shows or settles it.                      *)
DayLoadDropped ==
    /\ slow.st = "landed"
    /\ slow' = NoList
    /\ UNCHANGED <<srv, ops, online, sending, fly, rows, undos, want, told, used, acts, drops, renamed, kept, direct, readKept>>

(* The list's request or answer is lost: dayList gives back the kept list, and *)
(* connection marks the app offline.                                          *)
DayListLost ==
    /\ slow.st \in {"req", "resp"} /\ drops < MaxDrops
    /\ ShowFrom(kept)
    /\ slow' = NoList
    /\ online' = FALSE
    /\ drops' = drops + 1
    /\ UNCHANGED <<srv, sending, fly, undos, want, told, used, acts, kept, direct, readKept>>

(***************************************************************************)
(* The network and the sender.                                             *)
(***************************************************************************)

ServerAnswersAgain == ~online /\ online' = TRUE
    /\ UNCHANGED <<srv, ops, sending, fly, rows, undos, want, told, used, acts, drops, renamed, kept, direct, slow, readKept>>
ConnectionDrops == online /\ online' = FALSE
    /\ UNCHANGED <<srv, ops, sending, fly, rows, undos, want, told, used, acts, drops, renamed, kept, direct, slow, readKept>>

(* S: sendQueued; with the lock, outbox.ops = read() (fresh objects). *)
SendStarts ==
    /\ online /\ ~sending /\ fly.st = "idle" /\ HasSendable(ops)
    /\ sending' = TRUE
    /\ ops' = Fresh(ops)
    /\ UNCHANGED <<srv, online, fly, rows, undos, want, told, used, acts, drops, renamed, kept, direct, slow, readKept>>

(* S: sendAll -> markSent for a create or a delete -> sendOne(nextToSend(outbox.ops)). *)
SendPicks ==
    /\ sending /\ fly.st = "idle" /\ HasSendable(ops)
    /\ LET i == NextAt(ops) IN
       /\ ops' = [ops EXCEPT ![i].cur = TRUE, ![i].sent = TRUE]
       /\ fly' = [st |-> "req", op |-> [ops[i] EXCEPT !.cur = TRUE, !.sent = TRUE], gone |-> FALSE, ok |-> FALSE]
    /\ UNCHANGED <<srv, online, sending, rows, undos, want, told, used, acts, drops, renamed, kept, direct, slow, readKept>>

(* S: sendAll's loop ends: nothing left that can go. *)
SendEnds ==
    /\ sending /\ fly.st = "idle" /\ ~HasSendable(ops)
    /\ sending' = FALSE
    /\ UNCHANGED <<srv, ops, online, fly, rows, undos, want, told, used, acts, drops, renamed, kept, direct, slow, readKept>>

(* B: the server handles the request. *)
ServerTakes ==
    /\ fly.st = "req"
    /\ LET o == fly.op
           x == o.ent
       IN CASE o.kind = "add" /\ srv[x].made ->
                 \* Add: a repeated key returns the existing row, even a deleted one
                 /\ srv' = srv
                 /\ fly' = [fly EXCEPT !.st = "resp", !.gone = ~srv[x].live, !.ok = TRUE]
            [] o.kind = "add" /\ ~srv[x].made ->
                 /\ srv' = [srv EXCEPT ![x] = [made |-> TRUE, live |-> TRUE, val |-> o.val]]
                 /\ fly' = [fly EXCEPT !.st = "resp", !.ok = TRUE]
            [] o.kind = "patch" ->
                 \* Edit: 404 on a deleted row
                 /\ srv' = IF srv[x].live THEN [srv EXCEPT ![x].val = o.val] ELSE srv
                 /\ fly' = [fly EXCEPT !.st = "resp", !.ok = srv[x].live]
            [] o.kind = "delete" ->
                 \* Delete: a deleted row is answered as it is
                 /\ srv' = IF srv[x].live THEN [srv EXCEPT ![x].live = FALSE] ELSE srv
                 /\ fly' = [fly EXCEPT !.st = "resp", !.ok = srv[x].made]
            [] OTHER ->
                 \* Restore: any row of the caller, deleted or not
                 /\ srv' = IF srv[x].made THEN [srv EXCEPT ![x].live = TRUE] ELSE srv
                 /\ fly' = [fly EXCEPT !.st = "resp", !.ok = srv[x].made]
    /\ UNCHANGED <<ops, online, sending, rows, undos, want, told, used, acts, drops, renamed, kept, direct, slow, readKept>>

(* S: the request or its answer is lost: sendAll stops (result.stopped), *)
(* the op stays queued, and connection marks the app offline.            *)
AnswerLost ==
    /\ fly.st \in {"req", "resp"} /\ drops < MaxDrops
    /\ fly' = IdleFly
    /\ ops' = Fresh(ops)
    /\ undos' = {[u EXCEPT !.undo = Fresh(u.undo)] : u \in undos}
    /\ sending' = FALSE
    /\ online' = FALSE
    /\ drops' = drops + 1
    /\ UNCHANGED <<srv, rows, want, told, used, acts, renamed, kept, direct, slow, readKept>>

(* S: the answer arrives: finishCreate for a create; for a change, the op *)
(* object leaves the queue (an op merged into since stays and goes again). *)
(* No add left in the queue means a day load already settled it.          *)
FinishCreate(s, k) ==
    IF fly.gone THEN DropCreate(s, k)   \* "The key was saved before and deleted since"
    ELSE Answer(s, k)

AnswerArrives ==
    /\ fly.st = "resp"
    /\ LET o == fly.op IN
       IF IsCreate(o)
       THEN /\ ops' = Fresh(FinishCreate(ops, o.ent))
            /\ told' = told
            /\ renamed' = IF fly.gone THEN renamed ELSE renamed \cup {o.ent}
            \* L: followServerIds, the created hook. A row shown under the local id takes the server id.
            /\ rows' = IF fly.gone \/ Id(o.ent, TRUE) \notin rows THEN rows
                       ELSE (rows \ {Id(o.ent, TRUE)}) \cup {Id(o.ent, FALSE)}
            \* D: heardRows, for the row made (S: finishCreate).
            /\ kept' = IF fly.gone THEN kept ELSE kept \cup {Id(o.ent, FALSE)}
            /\ slow' = IF fly.gone THEN slow ELSE Staled
            /\ readKept' = IF fly.gone THEN readKept ELSE NoRead
       ELSE /\ ops' = Fresh(SelectSeq(ops, LAMBDA p : ~p.cur))
            \* A refused edit or restore is dropped and named in a toast; a 404 delete counts as done.
            /\ told' = IF fly.ok \/ o.kind = "delete" THEN told ELSE told \cup {o.ent}
            /\ renamed' = renamed
            /\ rows' = rows
            \* D: heardDeleted for a delete, even a 404; heardRows for an edit or a restore the server took.
            /\ kept' = CASE o.kind = "delete" -> kept \ {Id(o.ent, FALSE)}
                         [] o.kind = "restore" /\ fly.ok -> kept \cup {Id(o.ent, FALSE)}
                         [] OTHER -> kept
            /\ slow' = IF fly.ok \/ o.kind = "delete" THEN Staled ELSE slow
            /\ readKept' = IF fly.ok \/ o.kind = "delete" THEN NoRead ELSE readKept
    /\ fly' = IdleFly
    /\ undos' = {[u EXCEPT !.undo = Fresh(u.undo)] : u \in undos}
    /\ UNCHANGED <<srv, online, sending, want, used, acts, drops, direct>>

(* L: saveQuickAdd's direct call (online, nothing queued). The server makes  *)
(* the entry; the phone awaits its answer. A request lost before the server  *)
(* is the queued add's first send failing.                                    *)
YouAddDirect(k) ==
    /\ acts < MaxActs /\ k \in Keys \ used /\ ~Queueing /\ fly.st = "idle" /\ drops < MaxDrops
    /\ direct = {}
    /\ srv' = [srv EXCEPT ![k] = [made |-> TRUE, live |-> TRUE, val |-> v0]]
    /\ want' = [want EXCEPT ![k] = [on |-> TRUE, val |-> v0]]
    /\ used' = used \cup {k}
    /\ acts' = acts + 1
    /\ direct' = {k}
    /\ UNCHANGED <<ops, online, sending, fly, rows, undos, told, drops, renamed, kept, slow, readKept>>

(* L: the answer to that call is lost (ServerUnreachable, a 5xx). The catch  *)
(* calls queueAdd(input, true): queued as sent, as the server may have it,   *)
(* unless a day load during the call brought it (S: serverIdOf knows it),    *)
(* so the screen shows it already and nothing is queued.                     *)
DirectAnswerLost ==
    /\ direct # {}
    /\ LET k == CHOOSE k \in direct : TRUE IN
       IF k \in renamed THEN UNCHANGED <<ops, rows>>
       ELSE /\ ops' = Append(ops, [NewOp("add", k, TRUE, v0) EXCEPT !.sent = TRUE])
            /\ rows' = rows \cup {Id(k, TRUE)}
    /\ drops' = drops + 1
    /\ online' = FALSE
    /\ direct' = {}
    /\ UNCHANGED <<srv, sending, fly, undos, want, told, used, acts, renamed, kept, slow, readKept>>

(* D: dayList's catch, without a server, reads the kept list after the writes *)
(* queued before it. A list kept or a change answered since makes it out of   *)
(* date (outdated), and the load asks again, as any later load: those steps   *)
(* drop it (NoRead).                                                          *)
DayLoadReadsKept ==
    /\ ~online /\ readKept.st = "none"
    /\ readKept' = [st |-> "read", live |-> kept]
    /\ UNCHANGED <<srv, ops, online, sending, fly, rows, undos, want, told, used, acts, drops, renamed, kept, direct, slow>>

(* L: loadToday next, or loadDay once fetchDay's targets and status are back, *)
(* the read still up to date.                                               *)
DayLoadShowsRead ==
    /\ readKept.st = "read"
    /\ ShowFrom(readKept.live)
    /\ readKept' = NoRead
    /\ UNCHANGED <<srv, online, sending, fly, undos, want, told, used, acts, drops, kept, direct, slow>>

(* Named so TLC reports each step by its action, not as "Next". *)
YouAddOne == \E k \in Keys : YouAdd(k)
YouAddDirectOne == \E k \in Keys : YouAddDirect(k)
YouEditOne == \E r \in rows, v \in Vals : YouEdit(r, v)
YouDeleteOne == \E r \in rows : YouDelete(r)
YouUndoOne == \E u \in undos : YouUndo(u)

Next ==
    \/ YouAddOne \/ YouAddDirectOne \/ YouEditOne \/ YouDeleteOne \/ YouUndoOne
    \/ DirectAnswerLost
    \/ DayLoads \/ DayLoadFails \/ DayLoadsKept \/ DayLoadAsked \/ DayListTaken \/ DayLoadLands \/ DayLoadShown \/ DayLoadDropped \/ DayListLost
    \/ DayLoadReadsKept \/ DayLoadShowsRead
    \/ ServerAnswersAgain \/ ConnectionDrops
    \/ SendStarts \/ SendPicks \/ SendEnds
    \/ ServerTakes \/ AnswerArrives \/ AnswerLost

Spec == Init /\ [][Next]_vars

(***************************************************************************)
(* Properties.                                                             *)
(***************************************************************************)

Done == fly.st = "idle" /\ ops = <<>>

(* Once the queue has drained, the server holds what the user expects:    *)
(* every entry they kept, with the value they last saw, and nothing they  *)
(* deleted. An entry a "couldn't send" toast named is excused.            *)
ServerMatches ==
    Done => \A x \in X \ told :
        /\ srv[x].live = want[x].on
        /\ want[x].on => srv[x].val = want[x].val

(* Nothing waits forever: when nothing more can be sent, the queue is empty. *)
NothingStuck == (fly.st = "idle" /\ ~HasSendable(ops)) => ops = <<>>

(* The day on screen shows exactly the entries the user expects. An add    *)
(* whose direct call is still waiting for its answer is excused.            *)
ScreenMatches ==
    \A x \in X \ (told \cup direct) : want[x].on <=> \E l \in BOOLEAN : Id(x, l) \in rows

(* No entry shows twice (once local, once by its server id). *)
OneRowEach == \A x \in X : ~(Id(x, TRUE) \in rows /\ Id(x, FALSE) \in rows)

=============================================================================
