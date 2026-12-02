/**
 * The device side of a rest ending: a short sound and a buzz. The rest of the app only calls these four, so a native
 * shell swaps what's inside and nothing else changes (README *Logging a workout*, issue #243).
 *
 * In the browser:
 * - The sound is two soft rising tones made with Web Audio. iOS plays Web Audio only once a tap has started it, so the
 *   first tap anywhere unlocks it (ticking a set off is one). Where the browser lets it say so, the sound is "ambient":
 *   it plays over the music without stopping it and follows the iPhone's silent switch.
 * - The buzz is `navigator.vibrate`. Android has it; iPhone browsers don't, so there it's the sound only.
 * - Nothing can sound while the app is closed or the phone is asleep: a page's timers stop. The rest still ends on
 *   time (it's a time, not a countdown), it just ends quietly.
 *
 * Native (Capacitor), when it comes:
 * - `restEndCue`: Haptics.notification({ type: NotificationType.Success }) for the buzz, and the same tones (or a
 *   bundled sound) through Web Audio, which a WebView plays without the tap.
 * - `scheduleRestEnd`: LocalNotifications.schedule({ notifications: [{ id: REST_NOTE, title: "Rest's over",
 *   body: "Next set", schedule: { at }, sound: "rest.wav" }] }), so the phone sounds it closed or asleep too.
 *   `cancelRestEnd`: LocalNotifications.cancel({ notifications: [{ id: REST_NOTE }] }). While the app is open the
 *   in-app cue plays instead (cancel on resume, reschedule on pause).
 * - `canVibrate`: true on both.
 */

let audio: AudioContext | null = null;
let listening = false;

/** Whether this device can buzz, so Settings shows that switch only where it does something. */
export function canVibrate(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
}

/** Gets the sound ready: the first tap anywhere starts Web Audio (iOS won't before one). Safe to call more than once. */
export function prepareRestCue(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("pointerdown", unlock, { capture: true, passive: true });
  window.addEventListener("keydown", unlock, { capture: true, passive: true });
}

function unlock() {
  try {
    // Plays over the music instead of pausing it, and stays quiet on silent (Safari 16.4+; elsewhere a no-op).
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) session.type = "ambient";
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
  } catch {
    // No Web Audio: the rest ends with the buzz only, or quietly.
  }
}

/** A rest just ended: the sound and the buzz, each if it's on. */
export function restEndCue(options: { sound: boolean; vibrate: boolean }): void {
  if (options.vibrate && canVibrate()) navigator.vibrate([120, 80, 120]);
  if (options.sound) tones();
}

/** Two short soft tones, rising: distinct from a ringtone, gone in a third of a second. */
function tones() {
  const context = audio;
  if (!context || context.state !== "running") return;
  const start = context.currentTime + 0.02;
  for (const [frequency, at] of [[880, 0], [1175, 0.16]]) {
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = "sine";
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start + at);
    gain.gain.linearRampToValueAtTime(0.25, start + at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, start + at + 0.14);
    osc.connect(gain).connect(context.destination);
    osc.start(start + at);
    osc.stop(start + at + 0.16);
  }
}

/** The phone should sound a rest's end at `at` even if the app is away. The browser can't; native schedules it (above). */
export function scheduleRestEnd(_at: Date): void {
  // Web: nothing to do. Native: LocalNotifications.schedule (see the top of this file).
}

/** The rest was skipped, changed or ended: drop whatever `scheduleRestEnd` set up. */
export function cancelRestEnd(): void {
  // Web: nothing to do. Native: LocalNotifications.cancel (see the top of this file).
}
