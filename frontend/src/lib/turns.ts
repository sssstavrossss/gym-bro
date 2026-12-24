// Whose turn it is in a plan (docs/training.md → Where the plan is), worked out from the workouts done and skipped. The
// server's PlanTurns keeps the same rules, and both check shared/plan-turns.cases.json.

/** The workouts of a plan taking turns, and how far it is. */
export interface PlanTurns {
  /** The plan's workouts in the order they take turns, with the ones it has dropped where they were. */
  order: readonly string[];
  /** The last place done or skipped, and whose turn that was: null before the first. */
  lastPosition: number | null;
  last: string | null;
  /** Workouts still to come in another's turn, by that turn: the one a swap left over. */
  instead: Readonly<Record<string, string>>;
}

/** A workout at a place of the plan's sequence. `turnId`: whose turn it takes when that's another's (a swap, a plan day copied in). */
export interface PlanPlace {
  workoutId: string;
  position: number;
  turnId?: string;
}

/** A plan's workouts, the ones it has dropped too. */
export const ownIds = (plan: { workouts: readonly { id: string }[]; turns?: Pick<PlanTurns, "order"> }): Set<string> =>
  new Set([...plan.workouts.map((item) => item.id), ...(plan.turns?.order ?? [])]);

/** The turns of the workouts a plan `has`, with those of `before` it has dropped each kept just before the one that followed it. */
export function mergeOrder(has: readonly string[], before: readonly string[]): string[] {
  const order = [...has];
  const count = before.length;
  const shared = before.findIndex((id) => order.includes(id));
  for (let step = 1; shared >= 0 && step < count; step++) {
    const at = (shared - step + count) % count;
    if (!order.includes(before[at])) order.splice(order.indexOf(before[(at + 1) % count]), 0, before[at]);
  }
  return order;
}

/** Every turn once, from the one after `turn` round to it, or from the first. */
function after(order: readonly string[], turn: string | null): string[] {
  const at = turn === null ? 0 : order.indexOf(turn) + 1;
  return [...order.slice(at), ...order.slice(0, at)];
}

/** The turns once these workouts are done too, those past the last place: of two at one place the later one took it. */
export function takeTurns(turns: PlanTurns, taken: readonly PlanPlace[]): PlanTurns {
  const { order } = turns;
  const from = (turns.lastPosition ?? -1) + 1;
  const places = new Map(taken.filter((item) => item.position >= from && order.includes(item.workoutId)).map((item) => [item.position, item]));
  if (!places.size) return turns;
  const instead: Record<string, string> = { ...turns.instead };
  let { last, lastPosition } = turns;
  for (const item of [...places.values()].sort((a, b) => a.position - b.position)) {
    const takes = item.turnId && order.includes(item.turnId) ? item.turnId : item.workoutId;
    const lap = after(order, last);
    const passed = lap.slice(0, lap.indexOf(takes));
    // It missed the turn it was to come in, and comes in this one: the one passed over isn't owed a turn for it.
    const late = passed.some((turn) => (instead[turn] ?? turn) === item.workoutId);
    for (const turn of passed) delete instead[turn];
    const offered = instead[takes] ?? takes;
    delete instead[takes];
    if (item.workoutId !== offered && !late) {
      // The one passed over comes where this one would have.
      const due = Object.keys(instead).find((turn) => instead[turn] === item.workoutId) ?? item.workoutId;
      delete instead[due];
      if (due !== offered) instead[due] = offered;
    }
    last = takes;
    lastPosition = item.position;
  }
  return { order, lastPosition, last, instead };
}

/** The workout at each place to come, and whose turn it takes: those of `has`, a workout in the order at least. */
export function comingTurns(turns: PlanTurns, has: ReadonlySet<string>): (position: number) => { workoutId: string; turnId: string } {
  const lap = after(turns.order, turns.last);
  // Once round, every workout that was to come in another's turn has.
  const first = lap.map((turnId) => ({ turnId, workoutId: turns.instead[turnId] ?? turnId })).filter((item) => has.has(item.workoutId));
  const round = lap.filter((id) => has.has(id)).map((id) => ({ turnId: id, workoutId: id }));
  const from = (turns.lastPosition ?? -1) + 1;
  return (position) => {
    const at = Math.max(0, position - from);
    return at < first.length ? first[at] : round[(at - first.length) % round.length];
  };
}
