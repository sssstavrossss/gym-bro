// Plain-English labels for LogOutbox.tla's states and steps: the view to give /statechart.
const seq = (s) => (Array.isArray(s) ? s : Object.keys(s ?? {}).sort((a, b) => a - b).map((k) => s[k]));
const name = (x) => ({ k1: "new entry A", k2: "new entry B", e1: "the old entry" }[x] ?? x);
const op = (o) => {
  const who = name(o.ent);
  if (o.kind === "add") return `add ${who}${o.changed ? ` (sent, then edited to ${o.val})` : o.sent ? " (sent)" : ""}`;
  if (o.kind === "patch") return `edit ${who} to ${o.val}${o.loc ? " (by local id)" : ""}`;
  if (o.kind === "delete") return `delete ${who}${o.loc ? " (by local id)" : ""}`;
  return `restore ${who}`;
};

export const title = "Log outbox: the path that breaks the promise";

export const state = (v) => {
  const queue = seq(v.ops).map(op);
  const flying = v.fly.st === "idle" ? "" : `; ${op(v.fly.op)} ${v.fly.st === "req" ? "on its way" : "done, answer on its way"}`;
  return `${v.online ? "Online" : "Offline"}; queue: ${queue.length ? queue.join(", ") : "empty"}${flying}`;
};

const changed = (from, to) => Object.keys(to).find((x) => JSON.stringify(from[x]) !== JSON.stringify(to[x]));

export const step = (action, from, to) => {
  const a = action.replace(/\(.*$/, "").replace(/One$/, "");
  const x = changed(from.want, to.want);
  switch (a) {
    case "YouAdd": return `you add ${name(x)}`;
    case "YouAddDirect": return `you add ${name(x)} online; the server saves it, its answer is on its way`;
    case "DirectAnswerLost": return `the answer to that add is lost${JSON.stringify(to.ops) === JSON.stringify(from.ops) ? " (a day load already showed the entry, so nothing is queued)" : "; the phone queues it as sent"}`;
    case "YouEdit": return `you edit ${name(x)} to ${to.want[x].val}`;
    case "YouDelete": return `you delete ${name(x)}`;
    case "YouUndo": return `you tap Undo on ${name(x)}`;
    case "DayLoads": return "the day loads";
    case "DayLoadFails": return "the day load fails (offline)";
    case "DayLoadsKept": return "the day loads from the kept list (offline)";
    case "DayLoadAsked": return "a day list is asked; its answer is slow";
    case "DayListTaken": return "the server takes that day list";
    case "DayLoadLands": return to.slow.st === "req" ? "that day list lands out of date and is asked again" : "that day list lands and is kept";
    case "DayLoadShown": return to.slow.st === "req" ? "that day list is out of date by the time it would show; it is asked again" : "that day list is shown";
    case "DayLoadDropped": return "the load of that day list was dropped since; the list stays kept, not shown";
    case "DayListLost": return "that day list is lost; the day shows the kept list (offline)";
    case "DayLoadReadsKept": return "the open day reads the kept list (offline); its targets are on their way";
    case "DayLoadShowsRead": return "the open day shows that read";
    case "ServerAnswersAgain": return "the server answers again";
    case "ConnectionDrops": return "the connection drops";
    case "SendStarts": return "sending starts";
    case "SendPicks": return `the phone sends: ${op(to.fly.op)}`;
    case "SendEnds": return "sending stops";
    case "ServerTakes": return `the server does it${to.fly.ok ? "" : " (refused)"}`;
    case "AnswerArrives": return "the answer arrives";
    case "AnswerLost": return "the answer is lost";
    default: return a;
  }
};
