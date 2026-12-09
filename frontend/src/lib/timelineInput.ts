// How the workout timeline is changed (README, *Logging a workout* → *Ghosts*): by taps, the default, or by dragging
// rows and tools as before. Tap: a held row, an exercise's ⋯, a tool or a tray pick shows the ghosts, every change in
// its own place, and a tap does one. Drag stays as it was, behind this one switch.
export type TimelineInput = "tap" | "drag";

export const TIMELINE_INPUT: TimelineInput = "tap";

/** For tests of the dragging: `sessionStorage["gymbro-timeline-input"] = "drag"` turns it back on in that tab. */
const OVERRIDE_KEY = "gymbro-timeline-input";

export function timelineInput(): TimelineInput {
  try {
    const set = sessionStorage.getItem(OVERRIDE_KEY);
    if (set === "tap" || set === "drag") return set;
  } catch { /* no storage: the default */ }
  return TIMELINE_INPUT;
}
