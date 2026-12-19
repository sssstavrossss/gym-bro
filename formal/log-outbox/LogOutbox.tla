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
(*   S  = frontend/src/state/outbox.ts    (sendQueued, sendOne, finishCreate) *)
(*   L  = frontend/src/state/log.ts       (queueAdd, queueChange,          *)
(*        queueRemoval, putBack, settleQueue, withQueue, loadToday/fetchDay) *)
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
    drops     \* ghost: requests or answers lost so far

vars == <<srv, ops, online, sending, fly, rows, undos, want, told, used, acts, drops>>

(* One queued op (F: OutboxOp). `cur` is object identity: TRUE only on the *)
(* object sendOne is awaiting. A new object, from a spread like            *)
(* `{ ...last, body }`, starts FALSE. A create's id is always local.        *)
(* `tried` is a ghost: this op (or the op it was merged from) has gone out *)
(* at least once, so the server may have done it.                          *)
NewOp(k, x, l, v) == [kind |-> k, ent |-> x, loc |-> l, val |-> v, cur |-> FALSE, tried |-> FALSE]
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

(* F: queuePatch. On an unsent add or patch it changes that op (a new object). *)
QueuePatch(s, id, v) ==
    LET i == LastFor(s, id) IN
    IF i > 0 /\ s[i].kind \in {"add", "patch"}
    THEN [s EXCEPT ![i] = [@ EXCEPT !.val = v, !.cur = FALSE]]
    ELSE Append(s, NewOp("patch", id.ent, id.loc, v))

(* F: queueRestore. *)
QueueRestore(s, id, undo) ==
    IF undo # <<>> THEN s \o undo
    ELSE LET i == LastFor(s, id) IN
         IF i > 0 /\ s[i].kind = "delete" THEN Cut(s, i)
         ELSE Append(s, NewOp("restore", id.ent, id.loc, v0))

(* F: rewriteId(ops, local:k, server id). New objects for the ops it changes. *)
RewriteId(s, k) ==
    [i \in 1..Len(s) |->
        IF ~IsCreate(s[i]) /\ s[i].ent = k /\ s[i].loc
        THEN [s[i] EXCEPT !.loc = FALSE, !.cur = FALSE]
        ELSE s[i]]

(* F: dropCreate. *)
DropCreate(s, k) == SelectSeq(s, LAMBDA o : OpId(o) # Id(k, TRUE))

(* F: settle, for the live rows a day load returned (B: List skips deleted rows). *)
SettleOne(s, k) ==
    IF CreatesOf(s, k) = {} THEN s
    ELSE RewriteId(Cut(s, CHOOSE i \in CreatesOf(s, k) : TRUE), k)
RECURSIVE SettleAll(_, _)
SettleAll(s, ks) ==
    IF ks = {} THEN s
    ELSE LET k == CHOOSE k \in ks : TRUE IN SettleAll(SettleOne(s, k), ks \ {k})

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

(* A row the phone still calls local:<key> after its add left the queue. *)
Stale(r) == r.loc /\ CreatesOf(ops, r.ent) = {}
InFlight(kind, x) == fly.st # "idle" /\ fly.op.kind = kind /\ fly.op.ent = x
(* The entry's add went out and its answer never came back: the server may have it.  *)
(* (The add is still queued, so a resend, or a day load's settle, finishes it.)     *)
AddUnanswered(x) == \E i \in CreatesOf(ops, x) : ops[i].tried /\ ~InFlight("add", x)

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

(***************************************************************************)
(* The user. Every change goes through the queue (L: queueing() is true,   *)
(* or the id is local). Direct online calls are out of scope.              *)
(***************************************************************************)

(* L: saveQuickAdd -> queueAdd -> F: queueCreate. *)
YouAdd(k) ==
    /\ acts < MaxActs /\ k \in Keys \ used /\ Queueing
    /\ ops' = Append(ops, NewOp("add", k, TRUE, v0))
    /\ rows' = rows \cup {Id(k, TRUE)}
    /\ want' = [want EXCEPT ![k] = [on |-> TRUE, val |-> v0]]
    /\ used' = used \cup {k}
    /\ acts' = acts + 1
    /\ UNCHANGED <<srv, online, sending, fly, undos, told, drops>>

(* L: updateFoodAmount/updateQuickAdd -> patchOrQueue -> queueChange -> F: queuePatch. *)
YouEdit(r, v) ==
    /\ acts < MaxActs /\ r \in rows /\ v # want[r.ent].val
    /\ r.loc \/ Queueing
    /\ Stale(r) => "stale-local-id" \in Races
    /\ AddUnanswered(r.ent) => "lost-add-answer" \in Races
    /\ ops' = QueuePatch(ops, r, v)
    /\ want' = [want EXCEPT ![r.ent] = [on |-> TRUE, val |-> v]]
    /\ acts' = acts + 1
    /\ UNCHANGED <<srv, online, sending, fly, rows, undos, told, used, drops>>

(* L: removeEntries -> dropEntries -> queueRemoval -> F: queueDelete. *)
YouDelete(r) ==
    /\ acts < MaxActs /\ r \in rows
    /\ r.loc \/ Queueing
    /\ Stale(r) => "stale-local-id" \in Races
    /\ AddUnanswered(r.ent) => "lost-add-answer" \in Races
    /\ LET undo == IF r.loc THEN SelectSeq(ops, LAMBDA o : OpId(o) = r) ELSE <<>> IN
       /\ ops' = IF r.loc THEN SelectSeq(ops, LAMBDA o : OpId(o) # r)
                 ELSE Append(ops, NewOp("delete", r.ent, FALSE, v0))
       /\ undos' = undos \cup {[ent |-> r.ent, loc |-> r.loc, val |-> want[r.ent].val, undo |-> undo,
                                 during |-> InFlight("add", r.ent)]}
    /\ rows' = rows \ {r}
    /\ want' = [want EXCEPT ![r.ent].on = FALSE]
    /\ acts' = acts + 1
    /\ UNCHANGED <<srv, online, sending, fly, told, used, drops>>

(* L: undoDeletes -> putBack, item.queued -> F: queueRestore; place(item.entry). *)
YouUndo(u) ==
    /\ acts < MaxActs /\ u \in undos
    /\ LET i == LastFor(ops, Id(u.ent, u.loc)) IN
       (u.undo = <<>> /\ i > 0 /\ ops[i].kind = "delete" /\ ops[i].tried) => "undo-of-sent-delete" \in Races
    /\ (u.during /\ ~InFlight("add", u.ent)) => "undo-after-delete-during-add" \in Races
    /\ ops' = QueueRestore(ops, Id(u.ent, u.loc), u.undo)
    /\ rows' = rows \cup {Id(u.ent, u.loc)}
    /\ want' = [want EXCEPT ![u.ent] = [on |-> TRUE, val |-> u.val]]
    /\ undos' = undos \ {u}
    /\ acts' = acts + 1
    /\ UNCHANGED <<srv, online, sending, fly, told, used, drops>>

(* L: loadToday/fetchDay online: settleQueue, then withQueue (F: settle, overlay). *)
(* The gate: the list comes back while an add is on its way and the server already *)
(* has that entry (it took this send, or an earlier one whose answer was lost).   *)
DayLoads ==
    /\ online
    /\ (fly.st # "idle" /\ IsCreate(fly.op) /\ srv[fly.op.ent].made) => "load-during-add" \in Races
    /\ LET s == SettleAll(ops, {k \in Keys : srv[k].live}) IN
       /\ ops' = s
       /\ rows' = Overlay(LiveRows, s)
    /\ UNCHANGED <<srv, online, sending, fly, undos, want, told, used, acts, drops>>

(* L: loadToday's catch: withQueue on the rows already shown (local ones dropped first). *)
DayLoadFails ==
    /\ ~online
    /\ (\E r \in rows : Stale(r)) => "stale-local-id" \in Races
    /\ rows' = Overlay({r \in rows : ~r.loc}, ops)
    /\ UNCHANGED <<srv, ops, online, sending, fly, undos, want, told, used, acts, drops>>

(***************************************************************************)
(* The network and the sender.                                             *)
(***************************************************************************)

ServerAnswersAgain == ~online /\ online' = TRUE
    /\ UNCHANGED <<srv, ops, sending, fly, rows, undos, want, told, used, acts, drops>>
ConnectionDrops == online /\ online' = FALSE
    /\ UNCHANGED <<srv, ops, sending, fly, rows, undos, want, told, used, acts, drops>>

(* S: sendQueued; with the lock, outbox.ops = read() (fresh objects). *)
SendStarts ==
    /\ online /\ ~sending /\ fly.st = "idle" /\ HasSendable(ops)
    /\ sending' = TRUE
    /\ ops' = Fresh(ops)
    /\ UNCHANGED <<srv, online, fly, rows, undos, want, told, used, acts, drops>>

(* S: sendAll -> sendOne(nextToSend(outbox.ops)). *)
SendPicks ==
    /\ sending /\ fly.st = "idle" /\ HasSendable(ops)
    /\ LET i == NextAt(ops) IN
       /\ ops' = [ops EXCEPT ![i].cur = TRUE, ![i].tried = TRUE]
       /\ fly' = [st |-> "req", op |-> [ops[i] EXCEPT !.cur = TRUE, !.tried = TRUE], gone |-> FALSE, ok |-> FALSE]
    /\ UNCHANGED <<srv, online, sending, rows, undos, want, told, used, acts, drops>>

(* S: sendAll's loop ends: nothing left that can go. *)
SendEnds ==
    /\ sending /\ fly.st = "idle" /\ ~HasSendable(ops)
    /\ sending' = FALSE
    /\ UNCHANGED <<srv, ops, online, fly, rows, undos, want, told, used, acts, drops>>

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
                 \* Delete: 404 on a deleted row
                 /\ srv' = IF srv[x].live THEN [srv EXCEPT ![x].live = FALSE] ELSE srv
                 /\ fly' = [fly EXCEPT !.st = "resp", !.ok = srv[x].live]
            [] OTHER ->
                 \* Restore: any row of the caller, deleted or not
                 /\ srv' = IF srv[x].made THEN [srv EXCEPT ![x].live = TRUE] ELSE srv
                 /\ fly' = [fly EXCEPT !.st = "resp", !.ok = srv[x].made]
    /\ UNCHANGED <<ops, online, sending, rows, undos, want, told, used, acts, drops>>

(* S: the request or its answer is lost: sendAll stops (result.stopped), *)
(* the op stays queued, and connection marks the app offline.            *)
AnswerLost ==
    /\ fly.st \in {"req", "resp"} /\ drops < MaxDrops
    \* An add's answer is lost after the server made the entry (on this send or an
    \* earlier one), and the user edited or deleted it while the add was on its way.
    /\ (IsCreate(fly.op) /\ srv[fly.op.ent].made /\ ~\E i \in CreatesOf(ops, fly.op.ent) : ops[i].cur)
         => "lost-add-answer" \in Races
    /\ fly' = IdleFly
    /\ ops' = Fresh(ops)
    /\ undos' = {[u EXCEPT !.undo = Fresh(u.undo)] : u \in undos}
    /\ sending' = FALSE
    /\ online' = FALSE
    /\ drops' = drops + 1
    /\ UNCHANGED <<srv, rows, want, told, used, acts>>

(* S: the answer arrives: finishCreate for a create; for a change, the op *)
(* object leaves the queue (an op merged into since stays and goes again). *)
FinishCreate(s, k) ==
    IF fly.gone THEN DropCreate(s, k)   \* "The key was saved before and deleted since"
    ELSE LET c == CreatesOf(s, k) IN
         LET t == IF c = {} THEN Append(s, NewOp("delete", k, FALSE, v0))  \* deleted on the phone while on its way
                  ELSE LET i == CHOOSE i \in c : TRUE IN
                       IF ~s[i].cur THEN [s EXCEPT ![i] = NewOp("patch", k, FALSE, s[i].val)]  \* edited while on its way
                       ELSE Cut(s, i)
         IN RewriteId(t, k)

AnswerArrives ==
    /\ fly.st = "resp"
    /\ LET o == fly.op IN
       IF IsCreate(o)
       THEN /\ ops' = Fresh(FinishCreate(ops, o.ent))
            /\ told' = told
       ELSE /\ ops' = Fresh(SelectSeq(ops, LAMBDA p : ~p.cur))
            \* A refused edit or restore is dropped and named in a toast; a 404 delete counts as done.
            /\ told' = IF fly.ok \/ o.kind = "delete" THEN told ELSE told \cup {o.ent}
    /\ fly' = IdleFly
    /\ undos' = {[u EXCEPT !.undo = Fresh(u.undo)] : u \in undos}
    /\ UNCHANGED <<srv, online, sending, rows, want, used, acts, drops>>

(* Named so TLC reports each step by its action, not as "Next". *)
YouAddOne == \E k \in Keys : YouAdd(k)
YouEditOne == \E r \in rows, v \in Vals : YouEdit(r, v)
YouDeleteOne == \E r \in rows : YouDelete(r)
YouUndoOne == \E u \in undos : YouUndo(u)

Next ==
    \/ YouAddOne \/ YouEditOne \/ YouDeleteOne \/ YouUndoOne
    \/ DayLoads \/ DayLoadFails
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

(* The day on screen shows exactly the entries the user expects. *)
ScreenMatches ==
    \A x \in X \ told : want[x].on <=> \E l \in BOOLEAN : Id(x, l) \in rows

(* No entry shows twice (once local, once by its server id). *)
OneRowEach == \A x \in X : ~(Id(x, TRUE) \in rows /\ Id(x, FALSE) \in rows)

=============================================================================
