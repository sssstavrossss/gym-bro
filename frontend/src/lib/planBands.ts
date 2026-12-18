// Plans on the charts (docs/training.md → Plans on the charts, #340): a strip under a chart with a segment per block,
// in the diet ribbon's look, and a plan's blocks 1, 3, 5… as faint columns behind the line. Pure: where each block
// sits on the plot's days, which plan wins a day two plans share, and the strip's words and icons.
import type { PlanBlocks } from "../api";
import { addDays } from "./dates";
import { blockTitle, isPeriodKind, periodWeeks, verdictIcon, verdictLabel } from "./blockReview";
import { planName, type Split } from "./plan";
import { textWidth } from "./textWidth";

/** A block as the charts draw it: its plan, and the days it covers. */
export interface Band {
  key: string;
  planId: string;
  /** The plan's name. */
  name: string;
  kind: string;
  main: boolean;
  block: number;
  /** "Block 2"; a Cardio or Mobility plan's "Weeks 7–12". */
  part: string;
  /** "2"; "7–12". */
  short: string;
  from: string;
  to: string;
  done: number;
  /** Its review's verdict once it's over. */
  verdict: string | null;
  /** The block a running plan is in. */
  current: boolean;
}

/** The plans whose blocks a chart shows: on Home's card, Gym and Hybrid ones. */
export const liftingPlans = (plans: readonly PlanBlocks[]) => plans.filter((plan) => plan.kind === "gym" || plan.kind === "hybrid");

/** On an exercise's page, the plans its workouts were done from. */
export function plansOf(plans: readonly PlanBlocks[], days: readonly { planId?: string | null }[]): PlanBlocks[] {
  const ids = new Set(days.flatMap((day) => (day.planId ? [day.planId] : [])));
  return plans.filter((plan) => ids.has(plan.id));
}

/**
 * Each plan's blocks as bands. A block runs from its first workout to the day before the next one's first, so a plan's
 * blocks meet; a running plan's last block runs on to today. A Cardio or Mobility plan's 6 weeks are by the calendar,
 * so they stop at today.
 */
export function planBands(plans: readonly PlanBlocks[], today: string): Band[] {
  return plans.flatMap((plan) => {
    const name = planName({ name: plan.name, kind: plan.kind, split: plan.split as Split });
    const running = plan.status === "active";
    const blocks = [...plan.blocks].sort((a, b) => a.block - b.block);
    return blocks.flatMap((block, index) => {
      const next = blocks[index + 1];
      const last = !next;
      let to = next ? addDays(next.from, -1) : running ? (today > block.to ? today : block.to) : block.to;
      if (to < block.to) to = block.to;
      if (to > today) to = today;
      if (block.from > to) return [];
      return [{
        key: `${plan.id}:${block.block}`,
        planId: plan.id,
        name,
        kind: plan.kind,
        main: plan.main,
        block: block.block,
        part: blockTitle(block.block, plan.kind),
        short: isPeriodKind(plan.kind) ? periodWeeks(block.block) : String(block.block),
        from: block.from,
        to,
        done: block.done,
        verdict: block.verdict ?? null,
        current: running && last && !block.verdict,
      }];
    });
  });
}

/** Where two bands cover a day: the one with more workouts done in its block, then Main, then the later one. */
function wins(a: Band, b: Band): boolean {
  if (a.done !== b.done) return a.done > b.done;
  if (a.main !== b.main) return a.main;
  return a.from > b.from;
}

/** The band each of the plot's days is in, or null; `cut` days (a folded gap's) have none, so nothing is drawn on a band. */
export function dayBands(dates: readonly string[], bands: readonly Band[], cut: (date: string) => boolean = () => false): (Band | null)[] {
  return dates.map((date) => {
    if (cut(date)) return null;
    let best: Band | null = null;
    for (const band of bands) if (date >= band.from && date <= band.to && (!best || wins(band, best))) best = band;
    return best;
  });
}

/** A run of the plot's days in one band: from `from` up to `to` (not included), in days. */
export interface Piece { band: Band; from: number; to: number }

export function piecesOf(days: readonly (Band | null)[]): Piece[] {
  const out: Piece[] = [];
  days.forEach((band, index) => {
    if (!band) return;
    const prev = out.at(-1);
    if (prev && prev.band === band && prev.to === index) prev.to = index + 1;
    else out.push({ band, from: index, to: index + 1 });
  });
  return out;
}

/**
 * The folded gaps' days, as `cut` wants them: `folds` in the window's days (`dates`), with each gap's first and last day
 * too, so the strip and the tint stop where the band does.
 */
export function foldCut(folds: readonly { from: number; to: number }[], dates: readonly string[]): (date: string) => boolean {
  const out = new Set<string>();
  for (const fold of folds) for (let index = Math.max(0, fold.from - 1); index <= Math.min(dates.length - 1, fold.to); index++) out.add(dates[index]);
  return (date) => out.has(date);
}

/** The strip's layout, in px: room for a label's padding, an icon, the gap between segments. */
export const STRIP = { pad: 8, icon: 14, gap: 2, size: 10 } as const;

/** A segment in a strip under a chart (components/StripRow.vue): the diet ribbon's phases, the plan strip's blocks. */
export interface StripSeg {
  key: string;
  left: number;
  width: number;
  label: string;
  icon?: string | null;
  /** A class for its colour (the diet's cut, bulk). */
  tone?: string;
  /** Lit: the held day's. */
  on?: boolean;
  /** What a tappable one says to a screen reader. */
  name?: string;
  attrs?: Record<string, string>;
}
/** Words over segments and on over the next ones (a plan's name); taps go through them to the segments. */
export interface StripName { key: string; left: number; width: number; text: string; on?: boolean }

/** A block's segment in the strip. */
export interface Seg { key: string; band: Band; left: number; width: number; label: string; icon: string | null }
/** A plan's name, over its first segment and on over its next ones when it needs the room. */
export interface PlanLabel { key: string; planId: string; left: number; width: number; text: string }

/**
 * The strip: a segment per piece, the plan's name from its first segment on ("Upper / Lower · Block 2" when the
 * window starts partway through it); then each block's own "Block 2", "2" or nothing where the name has ended, and its
 * verdict's icon at its end where there's room. A block a folded gap splits has its words on its first piece and its
 * icon on its last. A name never runs over a gap.
 */
export function stripRow(pieces: readonly Piece[], perDay: number, measure: (text: string) => number = (text) => textWidth(text, STRIP.size)): { segs: Seg[]; names: PlanLabel[] } {
  const segs: Seg[] = [];
  const names: PlanLabel[] = [];
  const lastPiece = new Map(pieces.map((piece, index) => [piece.band, index]));
  const labelled = new Set<Band>();
  const fits = (text: string, room: number) => measure(text) <= room;
  for (let i = 0; i < pieces.length;) {
    let j = i;
    while (j + 1 < pieces.length && pieces[j + 1].band.planId === pieces[i].band.planId && pieces[j + 1].from === pieces[j].to) j++;
    const first = pieces[i].band;
    const left = pieces[i].from * perDay;
    const right = pieces[j].to * perDay - STRIP.gap;
    const options = first.block === 1 ? [first.name] : [`${first.name} · ${first.part}`, first.name];
    const text = options.find((option) => fits(option, right - left - STRIP.pad)) ?? "";
    const nameEnd = text ? left + 4 + measure(text) + 6 : left;
    names.push({ key: `${first.key}:${pieces[i].from}`, planId: first.planId, left, width: Math.max(0, right - left), text });
    for (let k = i; k <= j; k++) {
      const piece = pieces[k];
      const segLeft = piece.from * perDay;
      const end = piece.to * perDay - STRIP.gap;
      const band = piece.band;
      const icon = band.verdict && lastPiece.get(band) === k && end - STRIP.icon - 2 >= Math.max(nameEnd, segLeft + 2) ? verdictIcon(band.verdict) : null;
      const room = end - segLeft - STRIP.pad - (icon ? STRIP.icon : 0);
      const firstPiece = !labelled.has(band);
      labelled.add(band);
      const label = firstPiece && segLeft >= nameEnd ? [band.part, band.short].find((option) => fits(option, room)) ?? "" : "";
      segs.push({ key: `${band.key}:${piece.from}`, band, left: segLeft, width: piece.to * perDay - segLeft, label, icon });
    }
    i = j + 1;
  }
  return { segs, names };
}

/** What a segment says to a screen reader: "Upper / Lower, Block 2: It worked", "…, Block 3, now". */
export function segName(band: Band): string {
  const head = `${band.name}, ${band.part}`;
  if (band.verdict) return `${head}: ${verdictLabel(band.verdict)}. Open its review`;
  return band.current ? `${head}, now. Open the plan` : `${head}. Open the plan`;
}

/** The held day's band, if it's in one. */
export function heldBand(dates: readonly string[], days: readonly (Band | null)[], date: string | null | undefined): Band | null {
  if (!date) return null;
  const index = dates.indexOf(date);
  return index >= 0 ? days[index] ?? null : null;
}

/** A column behind the line, as fractions of the plot's width. */
export interface Tint { key: string; left: number; width: number; held: boolean }

/** Behind the line: a plan's blocks 1, 3, 5… faint, and the held block in the accent. */
export function tintsOf(pieces: readonly Piece[], length: number, held: Band | null): Tint[] {
  if (!length) return [];
  return pieces
    .filter((piece) => piece.band === held || piece.band.block % 2 === 1)
    .map((piece) => ({ key: `${piece.band.key}:${piece.from}`, left: piece.from / length, width: (piece.to - piece.from) / length, held: piece.band === held }));
}

/** The ⓘ's words on a chart with the strip. */
export const STRIP_INFO = "The row under the chart is your plans, a block at a time, with how each went. Hold the chart to light up a day's block; tap a block for its review.";
