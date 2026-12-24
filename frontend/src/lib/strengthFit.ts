// How strong you are on each day you trained, read from all your lifts at once (docs/training.md → How the Strength line
// is worked out). Pure sums: the caller (lib/trainingPages.ts) picks the lifts, what each weighs, and the settings.
//
// On a log scale, a lift's est. max on a day is that lift's own level plus how strong you are that day. Both are worked
// out over the whole history, so a lift is only ever compared with itself, and one starting or stopping moves nothing.
import { diffDays } from "./dates";

export interface FitSettings {
  /** A lift counts from this time on it: before that, gains are mostly practice and finding the weight. */
  fromTime: number;
  /** How far the pace of gaining may change from one week to the next, as a share of strength. */
  paceChange: number;
  /** How far strength may move in a week. A loose hold, so a stretch with few workouts doesn't run away. */
  perWeek: number;
  /** How far off a day's est. max is by chance. */
  dayNoise: number;
  /** A day more than this many `dayNoise` off the line counts less, the further off the less. */
  farOff: number;
  /** How many times the line is worked out, each time weighing the far-off days again. */
  rounds: number;
  /** This many days or more in a row with none of the lifts done is a break. */
  breakDays: number;
  /** The pace may change this many times faster over a break, so what it cost isn't spread over the weeks before it. */
  breakPace: number;
}

export interface FitDay {
  date: string;
  /** `light`: done light on purpose, so it says nothing of how strong you are. */
  lifts: Readonly<Record<string, { value: number; light?: boolean }>>;
}

/** A lift's est. max on a day that counts, as a log (`y`): `part` of the way from the start of `week` to the next. */
interface Reading { index: number; week: number; part: number; lift: number; y: number; hold: number }

/**
 * The equations the line comes from: a row a week (how strong you are at its start) and a row a lift (its own level).
 * A week only meets the two weeks after it and the lifts, so its row is short: itself, those two, each lift, the right
 * side. A lift's is each lift and the right side. Only the upper half is kept, as the lower mirrors it.
 */
interface Equations { weeks: Float64Array; lifts: Float64Array }
const NEAR = 3;

/**
 * How strong you are on each of `days` (oldest first), from the lifts in `weights`, each counting as much as it weighs.
 * The scale is the fit's own: only one day against another means anything. Null on a day none of the lifts counted. A
 * light day doesn't count, but it's still a time each of its lifts was done, and not a day off.
 */
export function fitStrength(days: readonly FitDay[], weights: Readonly<Record<string, number>>, cfg: FitSettings): (number | null)[] {
  const ids = Object.keys(weights);
  const place = new Map(ids.map((id, index) => [id, index]));
  const times = ids.map(() => 0);
  /** Every day one of the lifts was done, counted yet or not, in days from the first of `days`. */
  const done: number[] = [];
  const counted: { index: number; day: number; lift: number; value: number }[] = [];
  days.forEach(({ date, lifts }, index) => {
    const today = Object.keys(lifts).filter((id) => place.has(id));
    if (!today.length) return;
    const day = diffDays(date, days[0].date);
    done.push(day);
    for (const id of today) {
      const lift = place.get(id)!;
      if (++times[lift] >= cfg.fromTime && !lifts[id].light) counted.push({ index, day, lift, value: lifts[id].value });
    }
  });
  const line = days.map((): number | null => null);
  if (!counted.length) return line;

  const first = counted[0].day;
  const readings = counted.map(({ index, day, lift, value }): Reading => {
    const week = Math.floor((day - first) / 7);
    return { index, week, part: (day - first) / 7 - week, lift, y: Math.log(value), hold: weights[ids[lift]] / cfg.dayNoise ** 2 };
  });
  const weeks = readings.at(-1)!.week + 2;
  const smooth = smoothLine(weeks, ids.length, done.map((day) => day - first), cfg);
  const trust = readings.map(() => 1);
  let answer: Float64Array = new Float64Array(0);
  const strengthAt = ({ week, part }: Reading) => answer[week] * (1 - part) + answer[week + 1] * part;
  for (let round = 0; round < cfg.rounds; round++) {
    const equations = { weeks: smooth.weeks.slice(), lifts: smooth.lifts.slice() };
    readings.forEach((reading, i) => addReading(equations, ids.length, reading, reading.hold * trust[i]));
    answer = solve(equations, weeks, ids.length);
    readings.forEach((reading, i) => {
      const off = Math.abs(reading.y - strengthAt(reading) - answer[weeks + reading.lift]) / cfg.dayNoise;
      trust[i] = off > cfg.farOff ? cfg.farOff / off : 1;
    });
  }
  for (const reading of readings) line[reading.index] = Math.exp(strengthAt(reading));
  return line;
}

/** What's asked of the line before any day is read: it moves little in a week, and its pace changes slowly. */
function smoothLine(weeks: number, lifts: number, done: readonly number[], cfg: FitSettings): Equations {
  const wide = NEAR + lifts + 1;
  const equations = { weeks: new Float64Array(weeks * wide), lifts: new Float64Array(lifts * (lifts + 1)) };
  /** These parts of the weeks from `week` on should add up to nothing, held to it by `hold`. */
  const ask = (week: number, parts: readonly number[], hold: number) => {
    for (let i = 0; i < parts.length; i++) {
      for (let j = i; j < parts.length; j++) equations.weeks[(week + i) * wide + j - i] += hold * parts[i] * parts[j];
    }
  };
  // The line and the lifts' levels could slide against each other, so the line starts at 0. Everything else is held to
  // 0 by a hair, so a lift that's never done has an answer too.
  ask(0, [1], 1e6);
  for (let week = 0; week < weeks; week++) ask(week, [1], 1e-6);
  for (let lift = 0; lift < lifts; lift++) equations.lifts[lift * (lifts + 1) + lift] = 1e-6;

  const inBreak = new Array<boolean>(weeks).fill(false);
  for (let i = 1; i < done.length; i++) {
    if (done[i] - done[i - 1] > cfg.breakDays) inBreak.fill(true, Math.max(0, Math.ceil(done[i - 1] / 7)), Math.max(0, Math.floor(done[i] / 7) + 1));
  }
  for (let week = 0; week + 1 < weeks; week++) ask(week, [-1, 1], 1 / cfg.perWeek ** 2);
  for (let week = 0; week + 2 < weeks; week++) {
    const pace = cfg.paceChange * (inBreak[week] || inBreak[week + 1] || inBreak[week + 2] ? cfg.breakPace : 1);
    ask(week, [1, -2, 1], 1 / pace ** 2);
  }
  return equations;
}

/** Asks that the strength on the reading's day and its lift's level add up to it. */
function addReading(equations: Equations, lifts: number, { week, part, lift, y }: Reading, hold: number) {
  const wide = NEAR + lifts + 1;
  const now = week * wide;
  const next = now + wide;
  equations.weeks[now] += hold * (1 - part) ** 2;
  equations.weeks[now + 1] += hold * (1 - part) * part;
  equations.weeks[now + NEAR + lift] += hold * (1 - part);
  equations.weeks[now + wide - 1] += hold * (1 - part) * y;
  equations.weeks[next] += hold * part ** 2;
  equations.weeks[next + NEAR + lift] += hold * part;
  equations.weeks[next + wide - 1] += hold * part * y;
  equations.lifts[lift * (lifts + 1) + lift] += hold;
  equations.lifts[lift * (lifts + 1) + lifts] += hold * y;
}

/** Solves the equations in place: each week, then each lift's level. */
function solve({ weeks: near, lifts: own }: Equations, weeks: number, lifts: number): Float64Array {
  const wide = NEAR + lifts + 1;
  const row = lifts + 1;
  // Take each week out of the two after it and out of the lifts, then each lift out of the ones after it.
  for (let week = 0; week < weeks; week++) {
    const at = week * wide;
    for (let step = 1; step < NEAR && week + step < weeks; step++) {
      const share = near[at + step] / near[at];
      const to = at + step * wide;
      for (let i = step; i < NEAR; i++) near[to + i - step] -= share * near[at + i];
      for (let i = NEAR; i < wide; i++) near[to + i] -= share * near[at + i];
    }
    for (let lift = 0; lift < lifts; lift++) {
      const share = near[at + NEAR + lift] / near[at];
      if (share) for (let i = lift; i < row; i++) own[lift * row + i] -= share * near[at + NEAR + i];
    }
  }
  for (let lift = 0; lift < lifts; lift++) {
    for (let other = lift + 1; other < lifts; other++) {
      const share = own[lift * row + other] / own[lift * row + lift];
      if (share) for (let i = other; i < row; i++) own[other * row + i] -= share * own[lift * row + i];
    }
  }
  // Then back up, each from the ones after it.
  const answer = new Float64Array(weeks + lifts);
  for (let lift = lifts - 1; lift >= 0; lift--) {
    let left = own[lift * row + lifts];
    for (let i = lift + 1; i < lifts; i++) left -= own[lift * row + i] * answer[weeks + i];
    answer[weeks + lift] = left / own[lift * row + lift];
  }
  for (let week = weeks - 1; week >= 0; week--) {
    const at = week * wide;
    let left = near[at + wide - 1];
    for (let step = 1; step < NEAR && week + step < weeks; step++) left -= near[at + step] * answer[week + step];
    for (let lift = 0; lift < lifts; lift++) left -= near[at + NEAR + lift] * answer[weeks + lift];
    answer[week] = left / near[at];
  }
  return answer;
}
